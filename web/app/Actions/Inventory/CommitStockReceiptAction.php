<?php

namespace App\Actions\Inventory;

use App\Models\AuditLog;
use App\Models\Product;
use App\Models\ProductAlias;
use App\Models\ProductUnit;
use App\Models\StockMovement;
use App\Models\StockReceipt;
use App\Models\StockReceiptItem;
use App\Models\Store;
use App\Models\User;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CommitStockReceiptAction
{
    /**
     * Atomically commit a manual / excel / ai_receipt stock-in document.
     *
     * Rules enforced (rules.md v1.4.1):
     * - Arbitrary-precision decimal arithmetic (Brick\Math\BigDecimal), zero float drift.
     * - HPP Moving Average stored at NUMERIC(15,4).
     * - save_conversion_as_default defaults to FALSE; if TRUE and conversion_factor changed
     *   for a packaging unit, explicit re-confirmation of that unit's sell_price is MANDATORY.
     * - Direct selling price confirmation allowed for staff/manager/super_admin without PIN block,
     *   while recording complete price/cost change alerts and audit_logs for Manager visibility.
     *
     * @param  array<string, mixed>  $payload
     */
    public function execute(User $actor, array $payload, ?string $ipAddress = null): StockReceipt
    {
        return DB::transaction(function () use ($actor, $payload, $ipAddress): StockReceipt {
            $storeId = $actor->store_id;
            $timezone = $actor->store?->timezone ?? 'Asia/Jakarta';
            $receiptNumber = $this->generateReceiptNumber($storeId, $timezone);

            $invoiceDate = (string) ($payload['invoice_date'] ?? now($timezone)->toDateString());
            $arrivedDate = ! empty($payload['arrived_date']) ? (string) $payload['arrived_date'] : $invoiceDate;
            $paymentMethod = ($payload['payment_method'] ?? 'cash') === 'credit' ? 'credit' : 'cash';
            $dueDate = $paymentMethod === 'credit' && ! empty($payload['due_date'])
                ? (string) $payload['due_date']
                : null;

            if ($paymentMethod === 'credit' && $dueDate === null) {
                throw ValidationException::withMessages([
                    'due_date' => 'Tanggal jatuh tempo wajib diisi untuk pembelian dengan metode Kredit.',
                ]);
            }

            $committedAt = now();

            $receipt = StockReceipt::query()->create([
                'store_id' => $storeId,
                'receipt_number' => $receiptNumber,
                'source_type' => $payload['source_type'] ?? 'manual',
                'supplier_id' => $payload['supplier_id'] ?? null,
                'supplier_invoice_no' => $payload['supplier_invoice_no'] ?? null,
                'invoice_date' => $invoiceDate,
                'arrived_date' => $arrivedDate,
                'payment_method' => $paymentMethod,
                'due_date' => $dueDate,
                'payment_status' => $paymentMethod === 'credit' ? 'unpaid' : 'paid',
                'status' => 'committed',
                'has_price_or_cost_alert' => false,
                'source_file_path' => $payload['source_file_path'] ?? null,
                'ai_raw_extraction' => $payload['ai_raw_extraction'] ?? null,
                'total_amount' => '0.00',
                'paid_amount' => '0.00',
                'notes' => $payload['notes'] ?? null,
                'created_by' => $actor->id,
                'committed_at' => $committedAt,
                'paid_at' => $paymentMethod === 'cash' ? $committedAt : null,
            ]);

            $grandTotal = BigDecimal::zero()->toScale(2);
            $hasAlert = false;

            // Pre-lock all affected products in deterministic ascending ID order to prevent deadlocks
            $orderedProductIds = collect($payload['items'])
                ->pluck('product_id')
                ->map(fn ($id): int => (int) $id)
                ->unique()
                ->sort()
                ->values()
                ->all();

            $lockedProducts = Product::query()
                ->where('store_id', $storeId)
                ->whereIn('id', $orderedProductIds)
                ->orderBy('id')
                ->lockForUpdate()
                ->get()
                ->keyBy('id');

            foreach ($payload['items'] as $idx => $itemInput) {
                /** @var Product $product */
                $product = $lockedProducts->get((int) $itemInput['product_id'])
                    ?? Product::query()
                        ->where('store_id', $storeId)
                        ->where('id', $itemInput['product_id'])
                        ->lockForUpdate()
                        ->firstOrFail();

                /** @var ProductUnit $buyUnit */
                $buyUnit = ProductUnit::query()
                    ->where('store_id', $storeId)
                    ->where('product_id', $product->id)
                    ->where('id', $itemInput['product_unit_id'])
                    ->lockForUpdate()
                    ->firstOrFail();

                /** @var ProductUnit $baseProductUnit */
                $baseProductUnit = ProductUnit::query()
                    ->where('store_id', $storeId)
                    ->where('product_id', $product->id)
                    ->where('is_base', true)
                    ->lockForUpdate()
                    ->firstOrFail();

                $qtyInput = BigDecimal::of((string) $itemInput['qty_input'])->toScale(4, RoundingMode::HALF_UP);
                $conversionFactor = $buyUnit->is_base
                    ? BigDecimal::one()->toScale(4)
                    : BigDecimal::of((string) $itemInput['conversion_factor'])->toScale(4, RoundingMode::HALF_UP);

                if ($qtyInput->compareTo(BigDecimal::zero()) <= 0) {
                    throw ValidationException::withMessages([
                        "items.{$idx}.qty_input" => 'Kuantitas masuk harus lebih dari 0.',
                    ]);
                }

                if ($conversionFactor->compareTo(BigDecimal::zero()) <= 0) {
                    throw ValidationException::withMessages([
                        "items.{$idx}.conversion_factor" => 'Isi per kemasan harus lebih dari 0.',
                    ]);
                }

                $unitBuyPrice = BigDecimal::of((string) $itemInput['unit_buy_price'])->toScale(2, RoundingMode::HALF_UP);
                $lineDiscount = BigDecimal::of((string) ($itemInput['line_discount'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);

                $subtotal = $qtyInput->multipliedBy($unitBuyPrice)
                    ->minus($lineDiscount)
                    ->toScale(2, RoundingMode::HALF_UP);

                if ($subtotal->compareTo(BigDecimal::zero()) < 0) {
                    throw ValidationException::withMessages([
                        "items.{$idx}.line_discount" => 'Diskon baris tidak boleh melebihi total harga beli baris.',
                    ]);
                }

                $baseQtyAdded = $qtyInput->multipliedBy($conversionFactor)->toScale(4, RoundingMode::HALF_UP);
                $netBaseBuyCost = $subtotal->dividedBy($baseQtyAdded, 4, RoundingMode::HALF_UP);

                // Check packaging conversion change guardrail (rules.md §1.7)
                $saveConversionAsDefault = (bool) ($itemInput['save_conversion_as_default'] ?? false);
                $existingConversion = BigDecimal::of((string) $buyUnit->conversion_factor)->toScale(4, RoundingMode::HALF_UP);
                $conversionChanged = ! $buyUnit->is_base && ! $conversionFactor->isEqualTo($existingConversion);

                $unitSellPriceUpdates = is_array($itemInput['unit_sell_price_updates'] ?? null)
                    ? $itemInput['unit_sell_price_updates']
                    : [];

                if ($saveConversionAsDefault && $conversionChanged) {
                    $confirmedPackagingPrice = null;
                    foreach ($unitSellPriceUpdates as $upd) {
                        if ((int) ($upd['product_unit_id'] ?? 0) === $buyUnit->id && isset($upd['new']) && $upd['new'] !== '' && $upd['new'] !== null) {
                            $confirmedPackagingPrice = BigDecimal::of((string) $upd['new'])->toScale(2, RoundingMode::HALF_UP);
                            break;
                        }
                    }

                    if ($confirmedPackagingPrice === null || $confirmedPackagingPrice->compareTo(BigDecimal::zero()) < 0) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.unit_sell_price_updates" => "Isi kemasan berubah ({$existingConversion} -> {$conversionFactor}) dan disimpan sebagai default. Wajib konfirmasi ulang harga jual kemasan tersebut.",
                        ]);
                    }

                    $oldConvStr = (string) $existingConversion;
                    $buyUnit->update([
                        'conversion_factor' => (string) $conversionFactor,
                        'sell_price' => (string) $confirmedPackagingPrice,
                    ]);

                    $hasAlert = true;

                    AuditLog::record(
                        storeId: $storeId,
                        eventType: 'product.conversion_changed',
                        actorId: $actor->id,
                        auditableType: ProductUnit::class,
                        auditableId: $buyUnit->id,
                        oldValues: ['conversion_factor' => $oldConvStr, 'sell_price' => (string) $buyUnit->getOriginal('sell_price')],
                        newValues: ['conversion_factor' => (string) $conversionFactor, 'sell_price' => (string) $confirmedPackagingPrice],
                        ipAddress: $ipAddress,
                    );
                }

                // Moving Average HPP calculation at 4 decimals (rules.md §1.3)
                $oldStockQty = BigDecimal::of((string) $product->stock_qty)->toScale(4, RoundingMode::HALF_UP);
                $oldAvgCost = BigDecimal::of((string) $product->avg_cost)->toScale(4, RoundingMode::HALF_UP);
                $oldLastBuyCost = BigDecimal::of((string) $product->last_buy_cost)->toScale(4, RoundingMode::HALF_UP);
                $newStockQty = $oldStockQty->plus($baseQtyAdded)->toScale(4, RoundingMode::HALF_UP);

                if ($oldStockQty->compareTo(BigDecimal::zero()) <= 0) {
                    $newAvgCost = $netBaseBuyCost;
                } else {
                    $totalInventoryValue = $oldStockQty->multipliedBy($oldAvgCost)
                        ->plus($baseQtyAdded->multipliedBy($netBaseBuyCost));
                    $newAvgCost = $totalInventoryValue->dividedBy($newStockQty, 4, RoundingMode::HALF_UP);
                }

                // Selling Price Confirmation (base unit + optional other packaging units)
                $prevBaseSellPrice = BigDecimal::of((string) $baseProductUnit->sell_price)->toScale(2, RoundingMode::HALF_UP);
                $confirmedBaseSellPrice = BigDecimal::of((string) $itemInput['confirmed_base_sell_price'])->toScale(2, RoundingMode::HALF_UP);
                $sellPriceChanged = ! $confirmedBaseSellPrice->isEqualTo($prevBaseSellPrice);

                if ($sellPriceChanged) {
                    $baseProductUnit->update(['sell_price' => (string) $confirmedBaseSellPrice]);
                    $hasAlert = true;

                    AuditLog::record(
                        storeId: $storeId,
                        eventType: 'product.sell_price_changed',
                        actorId: $actor->id,
                        auditableType: Product::class,
                        auditableId: $product->id,
                        oldValues: ['base_sell_price' => (string) $prevBaseSellPrice],
                        newValues: ['base_sell_price' => (string) $confirmedBaseSellPrice, 'receipt_number' => $receiptNumber],
                        ipAddress: $ipAddress,
                    );
                }

                // Apply any additional packaging unit sell_price updates
                $recordedUnitUpdates = [];
                foreach ($unitSellPriceUpdates as $upd) {
                    $targetUnitId = (int) ($upd['product_unit_id'] ?? 0);
                    if ($targetUnitId <= 0 || $targetUnitId === $baseProductUnit->id) {
                        continue;
                    }

                    $targetUnit = ProductUnit::query()
                        ->where('store_id', $storeId)
                        ->where('product_id', $product->id)
                        ->where('id', $targetUnitId)
                        ->first();

                    if ($targetUnit && isset($upd['new']) && $upd['new'] !== '' && $upd['new'] !== null) {
                        $oldUnitPrice = BigDecimal::of((string) $targetUnit->sell_price)->toScale(2, RoundingMode::HALF_UP);
                        $newUnitPrice = BigDecimal::of((string) $upd['new'])->toScale(2, RoundingMode::HALF_UP);
                        if (! $newUnitPrice->isEqualTo($oldUnitPrice)) {
                            $targetUnit->update(['sell_price' => (string) $newUnitPrice]);
                            $sellPriceChanged = true;
                            $hasAlert = true;
                        }
                        $recordedUnitUpdates[] = [
                            'product_unit_id' => $targetUnit->id,
                            'old' => (string) $oldUnitPrice,
                            'new' => (string) $newUnitPrice,
                        ];
                    }
                }

                // Flag alert if selling below cost OR cost deviates > 20% from previous last_buy_cost
                if ($confirmedBaseSellPrice->compareTo($netBaseBuyCost) < 0) {
                    $hasAlert = true;
                }
                if ($oldLastBuyCost->compareTo(BigDecimal::zero()) > 0) {
                    $diffRatio = $netBaseBuyCost->minus($oldLastBuyCost)->abs()->dividedBy($oldLastBuyCost, 4, RoundingMode::HALF_UP);
                    if ($diffRatio->compareTo(BigDecimal::of('0.2000')) > 0) {
                        $hasAlert = true;
                    }
                }

                // Update product stock & Moving Average cost
                $product->update([
                    'stock_qty' => (string) $newStockQty,
                    'avg_cost' => (string) $newAvgCost,
                    'last_buy_cost' => (string) $netBaseBuyCost,
                ]);

                StockReceiptItem::query()->create([
                    'stock_receipt_id' => $receipt->id,
                    'product_id' => $product->id,
                    'product_unit_id' => $buyUnit->id,
                    'raw_ocr_text' => $itemInput['raw_ocr_text'] ?? null,
                    'ai_confidence' => $itemInput['ai_confidence'] ?? null,
                    'qty_input' => (string) $qtyInput,
                    'conversion_factor' => (string) $conversionFactor,
                    'save_conversion_as_default' => $saveConversionAsDefault,
                    'base_qty_added' => (string) $baseQtyAdded,
                    'unit_buy_price' => (string) $unitBuyPrice,
                    'line_discount' => (string) $lineDiscount,
                    'subtotal' => (string) $subtotal,
                    'net_base_buy_cost' => (string) $netBaseBuyCost,
                    'prev_avg_cost' => (string) $oldAvgCost,
                    'new_avg_cost' => (string) $newAvgCost,
                    'prev_base_sell_price' => (string) $prevBaseSellPrice,
                    'confirmed_base_sell_price' => (string) $confirmedBaseSellPrice,
                    'sell_price_changed' => $sellPriceChanged,
                    'unit_sell_price_updates' => $recordedUnitUpdates !== [] ? $recordedUnitUpdates : null,
                ]);

                // Automatic Product Alias Learning for AI Receipt items (rules.md §3.2)
                $rawOcrText = isset($itemInput['raw_ocr_text']) ? trim((string) $itemInput['raw_ocr_text']) : '';
                if ($rawOcrText !== '') {
                    $normalizedAlias = ProductAlias::normalize($rawOcrText);
                    if ($normalizedAlias !== '') {
                        $existingAlias = ProductAlias::query()
                            ->where('store_id', $storeId)
                            ->where('supplier_id', $receipt->supplier_id)
                            ->where('alias_normalized', $normalizedAlias)
                            ->first();

                        if ($existingAlias) {
                            $existingAlias->update([
                                'product_id' => $product->id,
                                'product_unit_id' => $buyUnit->id,
                                'raw_unit_hint' => $itemInput['raw_unit_hint'] ?? $existingAlias->raw_unit_hint,
                                'usage_count' => $existingAlias->usage_count + 1,
                            ]);
                        } else {
                            ProductAlias::query()->create([
                                'store_id' => $storeId,
                                'supplier_id' => $receipt->supplier_id,
                                'alias_normalized' => $normalizedAlias,
                                'raw_unit_hint' => $itemInput['raw_unit_hint'] ?? null,
                                'product_id' => $product->id,
                                'product_unit_id' => $buyUnit->id,
                                'usage_count' => 1,
                            ]);
                        }
                    }
                }

                // Immutable stock movement ledger row
                StockMovement::query()->create([
                    'store_id' => $storeId,
                    'product_id' => $product->id,
                    'movement_type' => 'purchase_in',
                    'reference_type' => 'stock_receipt',
                    'reference_id' => $receipt->id,
                    'qty_change' => (string) $baseQtyAdded,
                    'balance_before' => (string) $oldStockQty,
                    'balance_after' => (string) $newStockQty,
                    'unit_cost' => (string) $netBaseBuyCost,
                    'notes' => "Stok masuk {$receiptNumber}",
                    'created_by' => $actor->id,
                    'created_at' => now(),
                ]);

                $grandTotal = $grandTotal->plus($subtotal)->toScale(2, RoundingMode::HALF_UP);
            }

            $isCashOrZero = $paymentMethod === 'cash' || $grandTotal->isZero();

            $receipt->update([
                'total_amount' => (string) $grandTotal,
                'paid_amount' => $isCashOrZero ? (string) $grandTotal : '0.00',
                'payment_status' => $isCashOrZero ? 'paid' : 'unpaid',
                'paid_at' => $isCashOrZero ? $committedAt : null,
                'has_price_or_cost_alert' => $hasAlert,
            ]);

            AuditLog::record(
                storeId: $storeId,
                eventType: 'stock.committed',
                actorId: $actor->id,
                auditableType: StockReceipt::class,
                auditableId: $receipt->id,
                newValues: [
                    'receipt_number' => $receipt->receipt_number,
                    'source_type' => $receipt->source_type,
                    'payment_method' => $paymentMethod,
                    'due_date' => $dueDate,
                    'arrived_date' => $arrivedDate,
                    'items_count' => count($payload['items']),
                    'total_amount' => (string) $grandTotal,
                    'has_price_or_cost_alert' => $hasAlert,
                ],
                ipAddress: $ipAddress,
            );

            return $receipt->load(['supplier', 'creator', 'items.product', 'items.productUnit.unit']);
        });
    }

    private function generateReceiptNumber(int $storeId, string $timezone = 'Asia/Jakarta'): string
    {
        // Serialize receipt sequence generation per store inside the active DB transaction
        Store::query()->where('id', $storeId)->lockForUpdate()->first();

        $dateCode = now($timezone)->format('Ymd');
        $prefix = "IN-{$dateCode}-";

        $latest = StockReceipt::query()
            ->withoutGlobalScope('store')
            ->where('store_id', $storeId)
            ->where('receipt_number', 'like', "{$prefix}%")
            ->orderByDesc('receipt_number')
            ->value('receipt_number');

        $nextSeq = 1;
        if (is_string($latest) && preg_match('/-(\d+)$/', $latest, $m) === 1) {
            $nextSeq = ((int) $m[1]) + 1;
        }

        return sprintf('%s%04d', $prefix, $nextSeq);
    }
}
