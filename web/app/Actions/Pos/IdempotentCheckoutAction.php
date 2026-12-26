<?php

namespace App\Actions\Pos;

use App\Actions\Auth\VerifyManagerPinAction;
use App\Models\AuditLog;
use App\Models\CashierShift;
use App\Models\Customer;
use App\Models\CustomerDebt;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\StockMovement;
use App\Models\Store;
use App\Models\StoreSetting;
use App\Models\Transaction;
use App\Models\TransactionItem;
use App\Models\User;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class IdempotentCheckoutAction
{
    private const MAX_ABS_ROUNDING = '500.00';

    public function __construct(
        private readonly VerifyManagerPinAction $verifyManagerPin,
    ) {}

    /**
     * @param  array<string, mixed>  $payload
     * @return array{transaction: Transaction, idempotent_replay: bool}
     */
    public function execute(User $cashier, array $payload, ?string $ipAddress = null): array
    {
        $storeId = $cashier->store_id;
        $clientUuid = strtolower(trim((string) $payload['client_uuid']));

        // Fast-path idempotency check before entering heavy write lock
        $existingFast = Transaction::query()
            ->where('store_id', $storeId)
            ->where('client_uuid', $clientUuid)
            ->with(['items', 'cashier', 'customer', 'shift', 'returns', 'debt'])
            ->first();

        if ($existingFast !== null) {
            return [
                'transaction' => $existingFast,
                'idempotent_replay' => true,
            ];
        }

        try {
            return DB::transaction(function () use ($cashier, $storeId, $clientUuid, $payload, $ipAddress): array {
                // Re-check inside DB transaction to eliminate double-click race condition
                $existing = Transaction::query()
                    ->where('store_id', $storeId)
                    ->where('client_uuid', $clientUuid)
                    ->lockForUpdate()
                    ->first();

                if ($existing !== null) {
                    return [
                        'transaction' => $existing->load(['items', 'cashier', 'customer', 'shift', 'returns', 'debt']),
                        'idempotent_replay' => true,
                    ];
                }

                // 1. Verify active open shift for this cashier
                $shift = CashierShift::query()
                    ->where('store_id', $storeId)
                    ->where('user_id', $cashier->id)
                    ->where('status', 'open')
                    ->lockForUpdate()
                    ->latest('opened_at')
                    ->first();

                if ($shift === null) {
                    throw ValidationException::withMessages([
                        'shift' => 'Anda belum membuka shift kasir. Silakan buka shift dan masukkan modal laci terlebih dahulu.',
                    ]);
                }

                // 2. Inventory & tax rules (Zero-Cost Guard default true; server-side tax_rate_percent default 0)
                $inventoryRules = StoreSetting::query()
                    ->where('store_id', $storeId)
                    ->where('namespace', 'inventory_rules')
                    ->value('payload') ?? [];
                $blockZeroCostSale = (bool) ($inventoryRules['block_zero_cost_sale'] ?? true);
                $taxRatePercent = BigDecimal::of((string) ($inventoryRules['tax_rate_percent'] ?? '0'))
                    ->toScale(4, RoundingMode::HALF_UP);
                if ($taxRatePercent->isNegative()) {
                    $taxRatePercent = BigDecimal::zero()->toScale(4);
                }

                $canManualDiscount = $cashier->hasPermission('finance.view_dashboard')
                    || $cashier->hasPermission('pos.void_approve');

                // 3. Optional Customer (required if debt_amount > 0)
                $customer = null;
                if (! empty($payload['customer_id'])) {
                    $customer = Customer::query()
                        ->where('store_id', $storeId)
                        ->where('id', (int) $payload['customer_id'])
                        ->lockForUpdate()
                        ->first();

                    if ($customer === null) {
                        throw ValidationException::withMessages([
                            'customer_id' => 'Pelanggan tidak ditemukan pada toko ini.',
                        ]);
                    }
                }

                // 4. Lock products in deterministic ID order to avoid deadlocks
                $rawItems = $payload['items'] ?? [];
                if (! is_array($rawItems) || count($rawItems) === 0) {
                    throw ValidationException::withMessages([
                        'items' => 'Keranjang belanja masih kosong.',
                    ]);
                }

                $productIds = collect($rawItems)
                    ->pluck('product_id')
                    ->map(fn ($id): int => (int) $id)
                    ->unique()
                    ->sort()
                    ->values()
                    ->all();

                $lockedProducts = Product::query()
                    ->where('store_id', $storeId)
                    ->whereIn('id', $productIds)
                    ->orderBy('id')
                    ->lockForUpdate()
                    ->get()
                    ->keyBy('id');

                $productUnitIds = collect($rawItems)
                    ->pluck('product_unit_id')
                    ->map(fn ($id): int => (int) $id)
                    ->unique()
                    ->values()
                    ->all();

                $productUnits = ProductUnit::query()
                    ->where('store_id', $storeId)
                    ->whereIn('id', $productUnitIds)
                    ->with('unit')
                    ->get()
                    ->keyBy('id');

                // Track running stock per product in case the same product appears in 2 different units in one cart
                /** @var array<int, BigDecimal> $runningStock */
                $runningStock = [];
                foreach ($lockedProducts as $pid => $prod) {
                    $runningStock[$pid] = BigDecimal::of((string) $prod->stock_qty)->toScale(4, RoundingMode::HALF_UP);
                }

                $preparedLines = [];
                $subtotal = BigDecimal::zero()->toScale(2);
                $totalCogs = BigDecimal::zero()->toScale(2);
                $hasUnverifiedCost = false;

                foreach ($rawItems as $idx => $line) {
                    $productId = (int) ($line['product_id'] ?? 0);
                    $productUnitId = (int) ($line['product_unit_id'] ?? 0);

                    /** @var Product|null $product */
                    $product = $lockedProducts->get($productId);
                    if ($product === null || ! $product->is_active) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.product_id" => 'Produk tidak ditemukan atau sudah dinonaktifkan.',
                        ]);
                    }

                    /** @var ProductUnit|null $productUnit */
                    $productUnit = $productUnits->get($productUnitId);
                    if ($productUnit === null || $productUnit->product_id !== $product->id) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.product_unit_id" => "Satuan tidak valid untuk produk {$product->name}.",
                        ]);
                    }

                    $qty = BigDecimal::of((string) ($line['qty'] ?? '0'))->toScale(4, RoundingMode::HALF_UP);
                    if (! $qty->isPositive()) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.qty" => "Jumlah beli {$product->name} harus lebih dari 0.",
                        ]);
                    }

                    $allowDecimal = (bool) ($productUnit->unit?->allow_decimal ?? false);
                    if (! $allowDecimal && $qty->stripTrailingZeros()->getScale() > 0) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.qty" => "Satuan {$productUnit->unit?->code} untuk {$product->name} tidak mendukung angka desimal.",
                        ]);
                    }

                    $conversionFactor = BigDecimal::of((string) $productUnit->conversion_factor)->toScale(4, RoundingMode::HALF_UP);
                    $baseQtyDeducted = $qty->multipliedBy($conversionFactor)->toScale(4, RoundingMode::HALF_UP);

                    $currentStock = $runningStock[$product->id];
                    $newStock = $currentStock->minus($baseQtyDeducted)->toScale(4, RoundingMode::HALF_UP);

                    if (! $product->allow_negative_stock && $newStock->isNegative()) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.qty" => sprintf(
                                'Stok %s tidak mencukupi (tersedia %s, dibutuhkan %s).',
                                $product->name,
                                $currentStock->stripTrailingZeros(),
                                $baseQtyDeducted->stripTrailingZeros(),
                            ),
                        ]);
                    }

                    // Zero-Cost Guard (rules.md §2.1 & schema.md §4)
                    $avgCost = BigDecimal::of((string) $product->avg_cost)->toScale(4, RoundingMode::HALF_UP);
                    $lastBuyCost = BigDecimal::of((string) $product->last_buy_cost)->toScale(4, RoundingMode::HALF_UP);

                    if ($avgCost->isPositive()) {
                        $baseUnitCost = $avgCost;
                        $costStatus = 'verified';
                    } elseif ($lastBuyCost->isPositive()) {
                        $baseUnitCost = $lastBuyCost;
                        $costStatus = 'fallback_last_buy';
                    } else {
                        if ($blockZeroCostSale) {
                            throw ValidationException::withMessages([
                                "items.{$idx}.product_id" => "HPP produk '{$product->name}' masih Rp 0. Lakukan Stok Masuk terlebih dahulu agar laba tercatat akurat.",
                            ]);
                        }
                        $baseUnitCost = BigDecimal::zero()->toScale(4);
                        $costStatus = 'unverified_zero';
                        $hasUnverifiedCost = true;
                    }

                    // Pricing (Member price if customer is member and member_price exists)
                    $isMemberPrice = $customer !== null && $customer->is_member && $productUnit->member_price !== null;
                    $unitSellPrice = BigDecimal::of(
                        (string) ($isMemberPrice ? $productUnit->member_price : $productUnit->sell_price)
                    )->toScale(2, RoundingMode::HALF_UP);

                    $lineGross = $qty->multipliedBy($unitSellPrice)->toScale(2, RoundingMode::HALF_UP);
                    $lineDiscount = BigDecimal::of((string) ($line['discount_amount'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);

                    if ($lineDiscount->isPositive() && ! $canManualDiscount) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.discount_amount" => 'Pegawai kasir tidak memiliki izin memberikan diskon manual.',
                        ]);
                    }

                    if ($lineDiscount->isNegative() || $lineDiscount->isGreaterThan($lineGross)) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.discount_amount" => "Diskon baris {$product->name} tidak valid.",
                        ]);
                    }

                    $lineTotal = $lineGross->minus($lineDiscount)->toScale(2, RoundingMode::HALF_UP);
                    $lineCogs = $baseQtyDeducted->multipliedBy($baseUnitCost)->toScale(2, RoundingMode::HALF_UP);

                    $subtotal = $subtotal->plus($lineTotal)->toScale(2, RoundingMode::HALF_UP);
                    $totalCogs = $totalCogs->plus($lineCogs)->toScale(2, RoundingMode::HALF_UP);

                    $preparedLines[] = [
                        'product' => $product,
                        'product_unit' => $productUnit,
                        'qty' => $qty,
                        'conversion_factor' => $conversionFactor,
                        'base_qty_deducted' => $baseQtyDeducted,
                        'balance_before' => $currentStock,
                        'balance_after' => $newStock,
                        'unit_sell_price' => $unitSellPrice,
                        'is_member_price' => $isMemberPrice,
                        'discount_amount' => $lineDiscount,
                        'line_total' => $lineTotal,
                        'base_unit_cost_snapshot' => $baseUnitCost,
                        'line_cogs_snapshot' => $lineCogs,
                        'cost_status' => $costStatus,
                    ];

                    $runningStock[$product->id] = $newStock;
                }

                // 5. Header totals & payment method
                $paymentMethod = (string) ($payload['payment_method'] ?? 'cash');
                if (! in_array($paymentMethod, ['cash', 'qris_static', 'debt', 'split'], true)) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Metode pembayaran tidak didukung.',
                    ]);
                }

                $discountAmount = BigDecimal::of((string) ($payload['discount_amount'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);
                if ($discountAmount->isPositive() && ! $canManualDiscount) {
                    throw ValidationException::withMessages([
                        'discount_amount' => 'Pegawai kasir tidak memiliki izin memberikan diskon nota manual. Hanya Manajer atau Super Admin yang diizinkan.',
                    ]);
                }

                if ($discountAmount->isNegative() || $discountAmount->isGreaterThan($subtotal)) {
                    throw ValidationException::withMessages([
                        'discount_amount' => 'Diskon nota tidak boleh negatif atau melebihi subtotal.',
                    ]);
                }

                // 100% server-calculated tax (never trust client tax_amount!)
                $netTaxable = $subtotal->minus($discountAmount)->toScale(2, RoundingMode::HALF_UP);
                $taxAmount = $taxRatePercent->isPositive() && $netTaxable->isPositive()
                    ? $netTaxable->multipliedBy($taxRatePercent)->dividedBy(100, 2, RoundingMode::HALF_UP)
                    : BigDecimal::zero()->toScale(2);

                // Rounding ±Rp 500 ONLY permitted on pure cash payments (payment_method === 'cash')
                $roundingAmount = BigDecimal::of((string) ($payload['rounding_amount'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);
                if ($paymentMethod !== 'cash' && ! $roundingAmount->isZero()) {
                    throw ValidationException::withMessages([
                        'rounding_amount' => 'Pembulatan hanya diizinkan pada pembayaran Tunai murni (cash). Untuk QRIS, Kasbon, dan Split wajib Rp 0.',
                    ]);
                }

                $maxRounding = BigDecimal::of(self::MAX_ABS_ROUNDING);
                if ($roundingAmount->abs()->isGreaterThan($maxRounding)) {
                    throw ValidationException::withMessages([
                        'rounding_amount' => 'Pembulatan hanya diizinkan maksimal ±Rp 500.',
                    ]);
                }

                $preRoundingTotal = $netTaxable
                    ->plus($taxAmount)
                    ->toScale(2, RoundingMode::HALF_UP);

                $grandTotal = $preRoundingTotal
                    ->plus($roundingAmount)
                    ->toScale(2, RoundingMode::HALF_UP);

                if ($grandTotal->isNegative()) {
                    throw ValidationException::withMessages([
                        'grand_total' => 'Total akhir transaksi tidak boleh negatif.',
                    ]);
                }

                if ($preRoundingTotal->isPositive() && ! $grandTotal->isPositive()) {
                    throw ValidationException::withMessages([
                        'rounding_amount' => 'Pembulatan tidak boleh membuat total transaksi menjadi Rp 0.',
                    ]);
                }

                // 6. Payment composition validation

                $paidCash = BigDecimal::of((string) ($payload['paid_cash'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);
                $cashReceived = BigDecimal::of((string) ($payload['cash_received'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);
                $paidQris = BigDecimal::of((string) ($payload['paid_qris'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);
                $debtAmount = BigDecimal::of((string) ($payload['debt_amount'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);

                if ($paidCash->isNegative() || $cashReceived->isNegative() || $paidQris->isNegative() || $debtAmount->isNegative()) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Nominal pembayaran tidak boleh bernilai negatif.',
                    ]);
                }

                $paymentSum = $paidCash->plus($paidQris)->plus($debtAmount)->toScale(2, RoundingMode::HALF_UP);
                if (! $paymentSum->isEqualTo($grandTotal)) {
                    throw ValidationException::withMessages([
                        'payment_method' => sprintf(
                            'Total komposisi pembayaran (Rp %s) harus sama dengan Grand Total (Rp %s).',
                            (string) $paymentSum,
                            (string) $grandTotal,
                        ),
                    ]);
                }

                if ($paymentMethod === 'cash' && ($paidQris->isPositive() || $debtAmount->isPositive())) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Metode tunai tidak boleh memiliki nominal QRIS atau Kasbon.',
                    ]);
                }
                if ($paymentMethod === 'qris_static' && ($paidCash->isPositive() || $debtAmount->isPositive())) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Metode QRIS tidak boleh memiliki nominal Tunai atau Kasbon.',
                    ]);
                }
                if ($paymentMethod === 'debt' && ($paidCash->isPositive() || $paidQris->isPositive())) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Metode Kasbon penuh tidak boleh memiliki nominal Tunai atau QRIS.',
                    ]);
                }
                if ($paymentMethod === 'split') {
                    $activeChannels = ($paidCash->isPositive() ? 1 : 0)
                        + ($paidQris->isPositive() ? 1 : 0)
                        + ($debtAmount->isPositive() ? 1 : 0);
                    if ($activeChannels < 2) {
                        throw ValidationException::withMessages([
                            'payment_method' => 'Pembayaran Split minimal menggunakan 2 kanal pembayaran.',
                        ]);
                    }
                }

                if ($paidCash->isPositive()) {
                    if ($cashReceived->isLessThan($paidCash)) {
                        throw ValidationException::withMessages([
                            'cash_received' => 'Uang tunai yang diterima kurang dari nominal bayar tunai.',
                        ]);
                    }
                    $changeAmount = $cashReceived->minus($paidCash)->toScale(2, RoundingMode::HALF_UP);
                } else {
                    $cashReceived = BigDecimal::zero()->toScale(2);
                    $changeAmount = BigDecimal::zero()->toScale(2);
                }

                // 7. Kasbon Credit Limit Guard + Manager PIN Override
                $debtLimitApprovedBy = null;
                if ($debtAmount->isPositive()) {
                    if ($customer === null) {
                        throw ValidationException::withMessages([
                            'customer_id' => 'Pelanggan wajib dipilih untuk transaksi Kasbon.',
                        ]);
                    }

                    if (! $customer->allow_debt) {
                        throw ValidationException::withMessages([
                            'customer_id' => "Pelanggan {$customer->name} tidak diizinkan bertransaksi Kasbon.",
                        ]);
                    }

                    $currentDebt = BigDecimal::of((string) $customer->current_debt_balance)->toScale(2, RoundingMode::HALF_UP);
                    $creditLimit = BigDecimal::of((string) $customer->credit_limit)->toScale(2, RoundingMode::HALF_UP);
                    $projectedDebt = $currentDebt->plus($debtAmount)->toScale(2, RoundingMode::HALF_UP);

                    if ($projectedDebt->isGreaterThan($creditLimit)) {
                        $managerPin = trim((string) ($payload['manager_pin'] ?? ''));
                        if ($managerPin === '') {
                            throw ValidationException::withMessages([
                                'manager_pin' => sprintf(
                                    'Kasbon melebihi plafon %s (saldo akan menjadi Rp %s dari plafon Rp %s). Diperlukan PIN Manajer.',
                                    $customer->name,
                                    (string) $projectedDebt,
                                    (string) $creditLimit,
                                ),
                            ]);
                        }

                        $approver = $this->verifyManagerPin->execute(
                            actor: $cashier,
                            pin: $managerPin,
                            requiredPermission: 'pos.override_debt_limit',
                            ipAddress: $ipAddress,
                        );
                        $debtLimitApprovedBy = $approver->id;
                    }
                }

                // 8. Generate Store-Scoped Invoice Number
                $timezone = $cashier->store?->timezone ?? 'Asia/Jakarta';
                $datePrefix = now($timezone)->format('Ymd');
                $invoiceNumber = $this->generateInvoiceNumber($storeId, $datePrefix);

                // 9. Persist Transaction
                $transaction = Transaction::query()->create([
                    'store_id' => $storeId,
                    'client_uuid' => $clientUuid,
                    'cashier_shift_id' => $shift->id,
                    'cashier_id' => $cashier->id,
                    'customer_id' => $customer?->id,
                    'invoice_number' => $invoiceNumber,
                    'status' => 'completed',
                    'has_unverified_cost' => $hasUnverifiedCost,
                    'subtotal' => (string) $subtotal,
                    'discount_amount' => (string) $discountAmount,
                    'tax_amount' => (string) $taxAmount,
                    'rounding_amount' => (string) $roundingAmount,
                    'grand_total' => (string) $grandTotal,
                    'total_cogs_snapshot' => (string) $totalCogs,
                    'payment_method' => $paymentMethod,
                    'paid_cash' => (string) $paidCash,
                    'cash_received' => (string) $cashReceived,
                    'change_amount' => (string) $changeAmount,
                    'paid_qris' => (string) $paidQris,
                    'qris_buyer_note' => isset($payload['qris_buyer_note']) && trim((string) $payload['qris_buyer_note']) !== ''
                        ? trim((string) $payload['qris_buyer_note'])
                        : null,
                    'debt_amount' => (string) $debtAmount,
                    'transacted_at' => now(),
                ]);

                // 10. Persist Items, Deduct Stock, and Append Stock Movements
                foreach ($preparedLines as $line) {
                    /** @var Product $product */
                    $product = $line['product'];
                    /** @var ProductUnit $productUnit */
                    $productUnit = $line['product_unit'];

                    TransactionItem::query()->create([
                        'transaction_id' => $transaction->id,
                        'product_id' => $product->id,
                        'product_unit_id' => $productUnit->id,
                        'product_name_snapshot' => $product->name,
                        'unit_code_snapshot' => (string) ($productUnit->unit?->code ?? 'pcs'),
                        'qty' => (string) $line['qty'],
                        'qty_returned' => '0.0000',
                        'conversion_factor_snapshot' => (string) $line['conversion_factor'],
                        'base_qty_deducted' => (string) $line['base_qty_deducted'],
                        'unit_sell_price' => (string) $line['unit_sell_price'],
                        'is_member_price' => $line['is_member_price'],
                        'discount_amount' => (string) $line['discount_amount'],
                        'line_total' => (string) $line['line_total'],
                        'base_unit_cost_snapshot' => (string) $line['base_unit_cost_snapshot'],
                        'line_cogs_snapshot' => (string) $line['line_cogs_snapshot'],
                        'cost_status' => $line['cost_status'],
                    ]);

                    StockMovement::query()->create([
                        'store_id' => $storeId,
                        'product_id' => $product->id,
                        'movement_type' => 'sale_out',
                        'reference_type' => 'transaction',
                        'reference_id' => $transaction->id,
                        'qty_change' => (string) $line['base_qty_deducted']->negated()->toScale(4, RoundingMode::HALF_UP),
                        'balance_before' => (string) $line['balance_before'],
                        'balance_after' => (string) $line['balance_after'],
                        'unit_cost' => (string) $line['base_unit_cost_snapshot'],
                        'notes' => "Penjualan POS {$invoiceNumber}",
                        'created_by' => $cashier->id,
                        'created_at' => now(),
                    ]);
                }

                foreach ($runningStock as $productId => $finalStock) {
                    $lockedProducts->get($productId)?->update([
                        'stock_qty' => (string) $finalStock,
                    ]);
                }

                // 11. Persist Kasbon Record if debt_amount > 0
                if ($debtAmount->isPositive() && $customer !== null) {
                    $newBalance = BigDecimal::of((string) $customer->current_debt_balance)
                        ->plus($debtAmount)
                        ->toScale(2, RoundingMode::HALF_UP);

                    CustomerDebt::query()->create([
                        'store_id' => $storeId,
                        'customer_id' => $customer->id,
                        'transaction_id' => $transaction->id,
                        'principal_amount' => (string) $debtAmount,
                        'paid_amount' => '0.00',
                        'remaining_amount' => (string) $debtAmount,
                        'due_date' => ! empty($payload['debt_due_date']) ? $payload['debt_due_date'] : null,
                        'status' => 'unpaid',
                        'debt_limit_approved_by' => $debtLimitApprovedBy,
                    ]);

                    $customer->update([
                        'current_debt_balance' => (string) $newBalance,
                    ]);
                }

                AuditLog::record(
                    storeId: $storeId,
                    eventType: 'pos.checkout',
                    actorId: $cashier->id,
                    approverId: $debtLimitApprovedBy,
                    auditableType: 'transaction',
                    auditableId: $transaction->id,
                    newValues: [
                        'invoice_number' => $invoiceNumber,
                        'payment_method' => $paymentMethod,
                        'grand_total' => (string) $grandTotal,
                        'paid_cash' => (string) $paidCash,
                        'paid_qris' => (string) $paidQris,
                        'debt_amount' => (string) $debtAmount,
                        'has_unverified_cost' => $hasUnverifiedCost,
                    ],
                    ipAddress: $ipAddress,
                );

                return [
                    'transaction' => $transaction->load(['items', 'cashier', 'customer', 'shift', 'returns', 'debt']),
                    'idempotent_replay' => false,
                ];
            });
        } catch (UniqueConstraintViolationException $e) {
            $replayed = Transaction::query()
                ->where('store_id', $storeId)
                ->where('client_uuid', $clientUuid)
                ->with(['items', 'cashier', 'customer', 'shift', 'returns', 'debt'])
                ->first();

            if ($replayed !== null) {
                return [
                    'transaction' => $replayed,
                    'idempotent_replay' => true,
                ];
            }

            throw $e;
        }
    }

    private function generateInvoiceNumber(int $storeId, string $datePrefix): string
    {
        // Serialize invoice sequence issuance per store inside the active DB transaction
        Store::query()->where('id', $storeId)->lockForUpdate()->first();

        $prefix = "INV-{$datePrefix}-";
        $latest = Transaction::query()
            ->where('store_id', $storeId)
            ->where('invoice_number', 'like', "{$prefix}%")
            ->orderByDesc('invoice_number')
            ->value('invoice_number');

        $nextSeq = 1;
        if (is_string($latest) && preg_match('/-(\d+)$/', $latest, $m) === 1) {
            $nextSeq = ((int) $m[1]) + 1;
        }

        return sprintf('%s%04d', $prefix, $nextSeq);
    }
}
