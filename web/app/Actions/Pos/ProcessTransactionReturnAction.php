<?php

namespace App\Actions\Pos;

use App\Actions\Auth\VerifyManagerPinAction;
use App\Models\AuditLog;
use App\Models\CashierShift;
use App\Models\Customer;
use App\Models\CustomerDebt;
use App\Models\Product;
use App\Models\StockMovement;
use App\Models\Store;
use App\Models\Transaction;
use App\Models\TransactionItem;
use App\Models\TransactionReturn;
use App\Models\TransactionReturnItem;
use App\Models\User;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ProcessTransactionReturnAction
{
    public function __construct(
        private readonly VerifyManagerPinAction $verifyManagerPin,
    ) {}

    /**
     * Partial or full prorated return with:
     * - Idempotency via (store_id, client_uuid)
     * - Manager PIN authorization (pos.return_approve)
     * - Nullable cashier_shift_id when refund_cash == 0
     * - Exact prorated header discount & tax separation (tax_refunded) capped at transaction grand_total
     * - Anti double-count COGS & damaged_writeoff accounting:
     *   ALL returned items reverse COGS in total_cogs_reversed;
     *   good_restock restores stock + recalculates avg_cost (preserving avg_cost when snapshot cost == 0);
     *   damaged_writeoff records balanced return_damaged_in (+qty) + damage_out (-qty) in stock_movements.
     *
     * @param  array<string, mixed>  $payload
     * @return array{return: TransactionReturn, idempotent_replay: bool}
     */
    public function execute(User $actor, Transaction $transaction, array $payload, ?string $ipAddress = null): array
    {
        $storeId = $actor->store_id;
        $clientUuid = strtolower(trim((string) $payload['client_uuid']));

        $existingFast = TransactionReturn::query()
            ->where('store_id', $storeId)
            ->where('client_uuid', $clientUuid)
            ->with(['items.transactionItem', 'processor', 'approver'])
            ->first();

        if ($existingFast !== null) {
            return [
                'return' => $existingFast,
                'idempotent_replay' => true,
            ];
        }

        $reason = trim((string) ($payload['reason'] ?? ''));
        if ($reason === '') {
            throw ValidationException::withMessages([
                'reason' => 'Alasan retur penjualan wajib diisi.',
            ]);
        }

        $approver = $this->verifyManagerPin->execute(
            actor: $actor,
            pin: (string) ($payload['manager_pin'] ?? ''),
            requiredPermission: 'pos.return_approve',
            ipAddress: $ipAddress,
        );

        try {
            return DB::transaction(function () use ($actor, $approver, $storeId, $clientUuid, $transaction, $payload, $reason, $ipAddress): array {
                $existing = TransactionReturn::query()
                    ->where('store_id', $storeId)
                    ->where('client_uuid', $clientUuid)
                    ->lockForUpdate()
                    ->first();

                if ($existing !== null) {
                    return [
                        'return' => $existing->load(['items.transactionItem', 'processor', 'approver']),
                        'idempotent_replay' => true,
                    ];
                }

                $lockedTx = Transaction::query()
                    ->where('store_id', $storeId)
                    ->where('id', $transaction->id)
                    ->with(['items.productUnit.unit'])
                    ->lockForUpdate()
                    ->firstOrFail();

                if ($lockedTx->status !== 'completed') {
                    throw ValidationException::withMessages([
                        'transaction' => 'Hanya transaksi berstatus selesai yang dapat diretur.',
                    ]);
                }

                $rawItems = $payload['items'] ?? [];
                if (! is_array($rawItems) || count($rawItems) === 0) {
                    throw ValidationException::withMessages([
                        'items' => 'Pilih minimal 1 item yang akan diretur.',
                    ]);
                }

                $txItemsById = $lockedTx->items->keyBy('id');

                // Existing cumulative refunds on this transaction to enforce <= grand_total cap
                $existingRefunds = TransactionReturn::query()
                    ->where('store_id', $storeId)
                    ->where('transaction_id', $lockedTx->id)
                    ->pluck('total_refund_amount');

                $alreadyRefunded = BigDecimal::zero()->toScale(2);
                foreach ($existingRefunds as $amt) {
                    $alreadyRefunded = $alreadyRefunded->plus(BigDecimal::of((string) $amt));
                }

                $txGrandTotal = BigDecimal::of((string) $lockedTx->grand_total)->toScale(2, RoundingMode::HALF_UP);
                $txSubtotal = BigDecimal::of((string) $lockedTx->subtotal)->toScale(2, RoundingMode::HALF_UP);
                $txDiscount = BigDecimal::of((string) $lockedTx->discount_amount)->toScale(2, RoundingMode::HALF_UP);
                $txTax = BigDecimal::of((string) $lockedTx->tax_amount)->toScale(2, RoundingMode::HALF_UP);
                $maxRemainingRefund = $txGrandTotal->minus($alreadyRefunded)->toScale(2, RoundingMode::HALF_UP);

                if (! $maxRemainingRefund->isPositive()) {
                    throw ValidationException::withMessages([
                        'transaction' => 'Seluruh nilai transaksi ini sudah diretur sebelumnya.',
                    ]);
                }

                // Lock products in deterministic ID order
                $productIds = collect($rawItems)
                    ->map(fn ($line): int => (int) ($txItemsById->get((int) ($line['transaction_item_id'] ?? 0))?->product_id ?? 0))
                    ->filter(fn (int $id): bool => $id > 0)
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

                $preparedLines = [];
                $seenTxItemIds = [];
                $totalRefund = BigDecimal::zero()->toScale(2);
                $totalTaxRefunded = BigDecimal::zero()->toScale(2);
                $totalCogsReversed = BigDecimal::zero()->toScale(2);

                foreach ($rawItems as $idx => $line) {
                    $txItemId = (int) ($line['transaction_item_id'] ?? 0);
                    if (isset($seenTxItemIds[$txItemId])) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.transaction_item_id" => 'Baris item yang sama tidak boleh dikirim lebih dari sekali dalam satu permintaan retur.',
                        ]);
                    }
                    $seenTxItemIds[$txItemId] = true;

                    /** @var TransactionItem|null $txItem */
                    $txItem = $txItemsById->get($txItemId);

                    if ($txItem === null) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.transaction_item_id" => 'Baris item transaksi tidak ditemukan.',
                        ]);
                    }

                    $condition = (string) ($line['restock_condition'] ?? 'good_restock');
                    if (! in_array($condition, ['good_restock', 'damaged_writeoff'], true)) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.restock_condition" => 'Kondisi barang retur harus good_restock atau damaged_writeoff.',
                        ]);
                    }

                    $qtyRet = BigDecimal::of((string) ($line['qty_returned'] ?? '0'))->toScale(4, RoundingMode::HALF_UP);
                    $origQty = BigDecimal::of((string) $txItem->qty)->toScale(4, RoundingMode::HALF_UP);
                    $alreadyRetQty = BigDecimal::of((string) $txItem->qty_returned)->toScale(4, RoundingMode::HALF_UP);
                    $remainingQty = $origQty->minus($alreadyRetQty)->toScale(4, RoundingMode::HALF_UP);

                    if (! $qtyRet->isPositive() || $qtyRet->isGreaterThan($remainingQty)) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.qty_returned" => sprintf(
                                'Qty retur %s harus antara 0 dan sisa %s %s.',
                                $txItem->product_name_snapshot,
                                $remainingQty->stripTrailingZeros(),
                                $txItem->unit_code_snapshot,
                            ),
                        ]);
                    }

                    // Prorated refund calculation (header discount + tax separated)
                    $lineTotal = BigDecimal::of((string) $txItem->line_total)->toScale(2, RoundingMode::HALF_UP);
                    $lineSubtotalReturn = $lineTotal->multipliedBy($qtyRet)->dividedBy($origQty, 2, RoundingMode::HALF_UP);

                    if ($txSubtotal->isPositive()) {
                        $headerDiscountShare = $lineSubtotalReturn
                            ->multipliedBy($txDiscount)
                            ->dividedBy($txSubtotal, 2, RoundingMode::HALF_UP);
                        $taxShare = $lineSubtotalReturn
                            ->multipliedBy($txTax)
                            ->dividedBy($txSubtotal, 2, RoundingMode::HALF_UP);
                    } else {
                        $headerDiscountShare = BigDecimal::zero()->toScale(2);
                        $taxShare = BigDecimal::zero()->toScale(2);
                    }

                    $refundLineTotal = $lineSubtotalReturn
                        ->minus($headerDiscountShare)
                        ->plus($taxShare)
                        ->toScale(2, RoundingMode::HALF_UP);

                    if ($refundLineTotal->isNegative()) {
                        $refundLineTotal = BigDecimal::zero()->toScale(2);
                    }

                    $convFactor = BigDecimal::of((string) $txItem->conversion_factor_snapshot)->toScale(4, RoundingMode::HALF_UP);
                    $baseQtyReturned = $qtyRet->multipliedBy($convFactor)->toScale(4, RoundingMode::HALF_UP);
                    $origUnitCost = BigDecimal::of((string) $txItem->base_unit_cost_snapshot)->toScale(4, RoundingMode::HALF_UP);
                    $cogsReversedLine = $baseQtyReturned->multipliedBy($origUnitCost)->toScale(2, RoundingMode::HALF_UP);

                    $totalRefund = $totalRefund->plus($refundLineTotal)->toScale(2, RoundingMode::HALF_UP);
                    $totalTaxRefunded = $totalTaxRefunded->plus($taxShare)->toScale(2, RoundingMode::HALF_UP);
                    $totalCogsReversed = $totalCogsReversed->plus($cogsReversedLine)->toScale(2, RoundingMode::HALF_UP);

                    $preparedLines[] = [
                        'tx_item' => $txItem,
                        'qty_returned' => $qtyRet,
                        'base_qty_returned' => $baseQtyReturned,
                        'restock_condition' => $condition,
                        'tax_refunded_line' => $taxShare,
                        'refund_line_total' => $refundLineTotal,
                        'cogs_reversed_line' => $cogsReversedLine,
                        'orig_unit_cost' => $origUnitCost,
                    ];
                }

                // Cap total refund strictly at transaction's remaining refundable amount (handles rounding delta).
                // Distribute any excess backwards across lines with a strict 0.00 floor so no line ever goes negative.
                if ($totalRefund->isGreaterThan($maxRemainingRefund)) {
                    $remainingExcess = $totalRefund->minus($maxRemainingRefund)->toScale(2, RoundingMode::HALF_UP);

                    for ($i = count($preparedLines) - 1; $i >= 0 && $remainingExcess->isPositive(); $i--) {
                        $lineRef = $preparedLines[$i]['refund_line_total'];
                        if (! $lineRef->isPositive()) {
                            continue;
                        }

                        $deduct = $remainingExcess->isLessThan($lineRef) ? $remainingExcess : $lineRef;
                        $newLineRef = $lineRef->minus($deduct)->toScale(2, RoundingMode::HALF_UP);
                        $preparedLines[$i]['refund_line_total'] = $newLineRef;

                        if ($preparedLines[$i]['tax_refunded_line']->isGreaterThan($newLineRef)) {
                            $preparedLines[$i]['tax_refunded_line'] = $newLineRef;
                        }

                        $remainingExcess = $remainingExcess->minus($deduct)->toScale(2, RoundingMode::HALF_UP);
                    }

                    $recomputedRefund = BigDecimal::zero()->toScale(2);
                    $recomputedTax = BigDecimal::zero()->toScale(2);
                    foreach ($preparedLines as $pl) {
                        $recomputedRefund = $recomputedRefund->plus($pl['refund_line_total'])->toScale(2, RoundingMode::HALF_UP);
                        $recomputedTax = $recomputedTax->plus($pl['tax_refunded_line'])->toScale(2, RoundingMode::HALF_UP);
                    }
                    $totalRefund = $recomputedRefund;
                    $totalTaxRefunded = $recomputedTax;
                }

                if ($totalTaxRefunded->isGreaterThan($totalRefund)) {
                    $totalTaxRefunded = $totalRefund;
                }

                // Validate refund channel split
                $refundCash = BigDecimal::of((string) ($payload['refund_cash'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);
                $refundQris = BigDecimal::of((string) ($payload['refund_qris'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);
                $debtReduction = BigDecimal::of((string) ($payload['debt_reduction_amount'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);

                if ($refundCash->isNegative() || $refundQris->isNegative() || $debtReduction->isNegative()) {
                    throw ValidationException::withMessages([
                        'refund_cash' => 'Nominal pengembalian tidak boleh bernilai negatif.',
                    ]);
                }

                $splitSum = $refundCash->plus($refundQris)->plus($debtReduction)->toScale(2, RoundingMode::HALF_UP);
                if (! $splitSum->isEqualTo($totalRefund)) {
                    throw ValidationException::withMessages([
                        'refund_cash' => sprintf(
                            'Total komposisi refund (Rp %s) harus sama persis dengan nilai retur prorata (Rp %s).',
                            (string) $splitSum,
                            (string) $totalRefund,
                        ),
                    ]);
                }

                // Mandatory Debt-First & Monetary Refund Cap (prevents cashing out unpaid Kasbon!)
                $originTxDebt = CustomerDebt::query()
                    ->where('store_id', $storeId)
                    ->where('transaction_id', $lockedTx->id)
                    ->lockForUpdate()
                    ->first();

                $originDebtRemaining = $originTxDebt !== null && in_array($originTxDebt->status, ['unpaid', 'partial'], true)
                    ? BigDecimal::of((string) $originTxDebt->remaining_amount)->toScale(2, RoundingMode::HALF_UP)
                    : BigDecimal::zero()->toScale(2);
                $originDebtPaid = $originTxDebt !== null
                    ? BigDecimal::of((string) $originTxDebt->paid_amount)->toScale(2, RoundingMode::HALF_UP)
                    : BigDecimal::zero()->toScale(2);

                $requiredDebtReduction = $totalRefund->isLessThan($originDebtRemaining)
                    ? $totalRefund
                    : $originDebtRemaining;

                if ($debtReduction->isLessThan($requiredDebtReduction)) {
                    throw ValidationException::withMessages([
                        'debt_reduction_amount' => sprintf(
                            'Nota ini masih memiliki sisa Kasbon Rp %s. Retur wajib memotong kasbon nota asal minimal Rp %s terlebih dahulu sebelum pengembalian Tunai/QRIS.',
                            (string) $originDebtRemaining,
                            (string) $requiredDebtReduction,
                        ),
                    ]);
                }

                $priorMonetaryRows = TransactionReturn::query()
                    ->where('store_id', $storeId)
                    ->where('transaction_id', $lockedTx->id)
                    ->select(['refund_cash', 'refund_qris'])
                    ->get();

                $alreadyMonetaryRefunded = BigDecimal::zero()->toScale(2);
                foreach ($priorMonetaryRows as $pm) {
                    $alreadyMonetaryRefunded = $alreadyMonetaryRefunded
                        ->plus(BigDecimal::of((string) $pm->refund_cash))
                        ->plus(BigDecimal::of((string) $pm->refund_qris));
                }

                // Total real money ever paid on this invoice = paid_cash + paid_qris + debt payments already collected on this debt
                $totalRealMoneyPaid = BigDecimal::of((string) $lockedTx->paid_cash)
                    ->plus(BigDecimal::of((string) $lockedTx->paid_qris))
                    ->plus($originDebtPaid)
                    ->toScale(2, RoundingMode::HALF_UP);

                $maxMonetaryRefund = $totalRealMoneyPaid->minus($alreadyMonetaryRefunded)->toScale(2, RoundingMode::HALF_UP);
                if ($maxMonetaryRefund->isNegative()) {
                    $maxMonetaryRefund = BigDecimal::zero()->toScale(2);
                }

                $requestedMonetaryRefund = $refundCash->plus($refundQris)->toScale(2, RoundingMode::HALF_UP);
                if ($requestedMonetaryRefund->isGreaterThan($maxMonetaryRefund)) {
                    throw ValidationException::withMessages([
                        'refund_cash' => sprintf(
                            'Pengembalian Tunai/QRIS (Rp %s) melebihi dana riil yang pernah dibayarkan pada nota ini (maks Rp %s).',
                            (string) $requestedMonetaryRefund,
                            (string) $maxMonetaryRefund,
                        ),
                    ]);
                }

                // Active shift required ONLY when refund_cash > 0; nullable when refund_cash == 0
                $activeShift = CashierShift::query()
                    ->where('store_id', $storeId)
                    ->where('user_id', $actor->id)
                    ->where('status', 'open')
                    ->latest('opened_at')
                    ->first();

                if ($refundCash->isPositive() && $activeShift === null) {
                    throw ValidationException::withMessages([
                        'refund_cash' => 'Pengembalian uang tunai dari laci wajib dilakukan saat shift kasir aktif. Gunakan potong kasbon atau buka shift terlebih dahulu.',
                    ]);
                }

                // Apply Kasbon debt reduction if requested
                if ($debtReduction->isPositive()) {
                    if ($lockedTx->customer_id === null) {
                        throw ValidationException::withMessages([
                            'debt_reduction_amount' => 'Transaksi ini tidak terhubung dengan pelanggan Kasbon.',
                        ]);
                    }

                    $customer = Customer::query()
                        ->where('store_id', $storeId)
                        ->where('id', $lockedTx->customer_id)
                        ->lockForUpdate()
                        ->firstOrFail();

                    $currentCustomerDebt = BigDecimal::of((string) $customer->current_debt_balance)->toScale(2, RoundingMode::HALF_UP);
                    if ($debtReduction->isGreaterThan($currentCustomerDebt)) {
                        throw ValidationException::withMessages([
                            'debt_reduction_amount' => sprintf(
                                'Potong kasbon (Rp %s) melebihi saldo hutang aktif pelanggan (Rp %s).',
                                (string) $debtReduction,
                                (string) $currentCustomerDebt,
                            ),
                        ]);
                    }

                    // Reduce transaction's own debt first, then oldest unpaid debts FIFO if needed
                    $remainingToReduce = $debtReduction;
                    $debts = CustomerDebt::query()
                        ->where('store_id', $storeId)
                        ->where('customer_id', $customer->id)
                        ->whereIn('status', ['unpaid', 'partial'])
                        ->orderByRaw('CASE WHEN transaction_id = ? THEN 0 ELSE 1 END', [$lockedTx->id])
                        ->orderBy('created_at')
                        ->lockForUpdate()
                        ->get();

                    foreach ($debts as $debt) {
                        if (! $remainingToReduce->isPositive()) {
                            break;
                        }
                        $debtRem = BigDecimal::of((string) $debt->remaining_amount)->toScale(2, RoundingMode::HALF_UP);
                        $apply = $remainingToReduce->isLessThan($debtRem) ? $remainingToReduce : $debtRem;

                        $newPaid = BigDecimal::of((string) $debt->paid_amount)->plus($apply)->toScale(2, RoundingMode::HALF_UP);
                        $newRem = $debtRem->minus($apply)->toScale(2, RoundingMode::HALF_UP);

                        $debt->update([
                            'paid_amount' => (string) $newPaid,
                            'remaining_amount' => (string) $newRem,
                            'status' => $newRem->isZero() ? 'paid' : 'partial',
                        ]);

                        $remainingToReduce = $remainingToReduce->minus($apply)->toScale(2, RoundingMode::HALF_UP);
                    }

                    $customer->update([
                        'current_debt_balance' => (string) $currentCustomerDebt->minus($debtReduction)->toScale(2, RoundingMode::HALF_UP),
                    ]);
                }

                // Generate Return Number
                $timezone = $actor->store?->timezone ?? 'Asia/Jakarta';
                $datePrefix = now($timezone)->format('Ymd');
                $returnNumber = $this->generateReturnNumber($storeId, $datePrefix);

                $returnRecord = TransactionReturn::query()->create([
                    'store_id' => $storeId,
                    'client_uuid' => $clientUuid,
                    'return_number' => $returnNumber,
                    'transaction_id' => $lockedTx->id,
                    'cashier_shift_id' => $refundCash->isPositive() ? $activeShift?->id : null,
                    'processed_by' => $actor->id,
                    'approved_by' => $approver->id,
                    'total_refund_amount' => (string) $totalRefund,
                    'tax_refunded' => (string) $totalTaxRefunded,
                    'refund_cash' => (string) $refundCash,
                    'refund_qris' => (string) $refundQris,
                    'debt_reduction_amount' => (string) $debtReduction,
                    'total_cogs_reversed' => (string) $totalCogsReversed,
                    'reason' => $reason,
                    'returned_at' => now(),
                ]);

                foreach ($preparedLines as $line) {
                    /** @var TransactionItem $txItem */
                    $txItem = $line['tx_item'];
                    /** @var Product $product */
                    $product = $lockedProducts->get($txItem->product_id);

                    TransactionReturnItem::query()->create([
                        'transaction_return_id' => $returnRecord->id,
                        'transaction_item_id' => $txItem->id,
                        'product_id' => $product->id,
                        'qty_returned' => (string) $line['qty_returned'],
                        'base_qty_returned' => (string) $line['base_qty_returned'],
                        'restock_condition' => $line['restock_condition'],
                        'tax_refunded_line' => (string) $line['tax_refunded_line'],
                        'refund_line_total' => (string) $line['refund_line_total'],
                        'cogs_reversed_line' => (string) $line['cogs_reversed_line'],
                    ]);

                    $newQtyReturned = BigDecimal::of((string) $txItem->qty_returned)
                        ->plus($line['qty_returned'])
                        ->toScale(4, RoundingMode::HALF_UP);
                    $txItem->update(['qty_returned' => (string) $newQtyReturned]);

                    $oldStock = BigDecimal::of((string) $product->stock_qty)->toScale(4, RoundingMode::HALF_UP);
                    $oldAvg = BigDecimal::of((string) $product->avg_cost)->toScale(4, RoundingMode::HALF_UP);

                    if ($line['restock_condition'] === 'good_restock') {
                        // Restore sellable stock & recalculate Moving Average HPP using original snapshot cost
                        $newStock = $oldStock->plus($line['base_qty_returned'])->toScale(4, RoundingMode::HALF_UP);
                        $newAvg = $this->recalculateMovingAvgOnRestock(
                            $oldStock,
                            $oldAvg,
                            $line['base_qty_returned'],
                            $line['orig_unit_cost'],
                            $newStock,
                        );

                        $product->update([
                            'stock_qty' => (string) $newStock,
                            'avg_cost' => (string) $newAvg,
                        ]);

                        StockMovement::query()->create([
                            'store_id' => $storeId,
                            'product_id' => $product->id,
                            'movement_type' => 'return_restock',
                            'reference_type' => 'transaction_return',
                            'reference_id' => $returnRecord->id,
                            'qty_change' => (string) $line['base_qty_returned'],
                            'balance_before' => (string) $oldStock,
                            'balance_after' => (string) $newStock,
                            'unit_cost' => (string) $line['orig_unit_cost'],
                            'notes' => "Retur layak jual {$returnNumber} ({$lockedTx->invoice_number})",
                            'created_by' => $actor->id,
                            'created_at' => now(),
                        ]);
                    } else {
                        // damaged_writeoff: record balanced 2-step ledger per schema.md & rules.md:
                        // 1) return_damaged_in (+qty: oldStock -> tempStock)
                        // 2) damage_out (-qty: tempStock -> oldStock)
                        // Every row satisfies balance_before + qty_change == balance_after, sellable stock_qty
                        // stays at oldStock, and Finance Dashboard §5.5 counts damage_out loss EXACTLY ONCE.
                        $tempStock = $oldStock->plus($line['base_qty_returned'])->toScale(4, RoundingMode::HALF_UP);

                        StockMovement::query()->create([
                            'store_id' => $storeId,
                            'product_id' => $product->id,
                            'movement_type' => 'return_damaged_in',
                            'reference_type' => 'transaction_return',
                            'reference_id' => $returnRecord->id,
                            'qty_change' => (string) $line['base_qty_returned'],
                            'balance_before' => (string) $oldStock,
                            'balance_after' => (string) $tempStock,
                            'unit_cost' => (string) $line['orig_unit_cost'],
                            'notes' => "Terima fisik retur barang rusak {$returnNumber} ({$lockedTx->invoice_number})",
                            'created_by' => $actor->id,
                            'created_at' => now(),
                        ]);

                        StockMovement::query()->create([
                            'store_id' => $storeId,
                            'product_id' => $product->id,
                            'movement_type' => 'damage_out',
                            'reference_type' => 'transaction_return',
                            'reference_id' => $returnRecord->id,
                            'qty_change' => (string) $line['base_qty_returned']->negated()->toScale(4, RoundingMode::HALF_UP),
                            'balance_before' => (string) $tempStock,
                            'balance_after' => (string) $oldStock,
                            'unit_cost' => (string) $line['orig_unit_cost'],
                            'notes' => "Write-off retur barang rusak {$returnNumber} ({$lockedTx->invoice_number})",
                            'created_by' => $actor->id,
                            'created_at' => now(),
                        ]);
                    }
                }

                AuditLog::record(
                    storeId: $storeId,
                    eventType: 'transaction.returned',
                    actorId: $actor->id,
                    approverId: $approver->id,
                    auditableType: 'transaction_return',
                    auditableId: $returnRecord->id,
                    newValues: [
                        'return_number' => $returnNumber,
                        'invoice_number' => $lockedTx->invoice_number,
                        'total_refund_amount' => (string) $totalRefund,
                        'tax_refunded' => (string) $totalTaxRefunded,
                        'refund_cash' => (string) $refundCash,
                        'refund_qris' => (string) $refundQris,
                        'debt_reduction_amount' => (string) $debtReduction,
                        'reason' => $reason,
                    ],
                    ipAddress: $ipAddress,
                );

                return [
                    'return' => $returnRecord->load(['items.transactionItem', 'processor', 'approver']),
                    'idempotent_replay' => false,
                ];
            });
        } catch (UniqueConstraintViolationException $e) {
            $replayed = TransactionReturn::query()
                ->where('store_id', $storeId)
                ->where('client_uuid', $clientUuid)
                ->with(['items.transactionItem', 'processor', 'approver'])
                ->first();

            if ($replayed !== null) {
                return [
                    'return' => $replayed,
                    'idempotent_replay' => true,
                ];
            }

            throw $e;
        }
    }

    private function recalculateMovingAvgOnRestock(
        BigDecimal $oldStock,
        BigDecimal $oldAvg,
        BigDecimal $qtyRestored,
        BigDecimal $restoredUnitCost,
        BigDecimal $newStock,
    ): BigDecimal {
        if (! $restoredUnitCost->isPositive()) {
            return $oldAvg;
        }

        if (! $newStock->isPositive()) {
            return $oldAvg->isPositive() ? $oldAvg : $restoredUnitCost;
        }

        if ($oldStock->isNegative() || $oldStock->isZero()) {
            return $restoredUnitCost;
        }

        return $oldStock
            ->multipliedBy($oldAvg)
            ->plus($qtyRestored->multipliedBy($restoredUnitCost))
            ->dividedBy($newStock, 4, RoundingMode::HALF_UP);
    }

    private function generateReturnNumber(int $storeId, string $datePrefix): string
    {
        // Serialize return sequence issuance per store inside the active DB transaction
        Store::query()->where('id', $storeId)->lockForUpdate()->first();

        $prefix = "RET-{$datePrefix}-";
        $latest = TransactionReturn::query()
            ->where('store_id', $storeId)
            ->where('return_number', 'like', "{$prefix}%")
            ->orderByDesc('return_number')
            ->value('return_number');

        $nextSeq = 1;
        if (is_string($latest) && preg_match('/-(\d+)$/', $latest, $m) === 1) {
            $nextSeq = ((int) $m[1]) + 1;
        }

        return sprintf('%s%04d', $prefix, $nextSeq);
    }
}
