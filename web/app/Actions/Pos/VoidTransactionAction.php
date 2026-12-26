<?php

namespace App\Actions\Pos;

use App\Actions\Auth\VerifyManagerPinAction;
use App\Models\AuditLog;
use App\Models\CashierShift;
use App\Models\Customer;
use App\Models\CustomerDebt;
use App\Models\Product;
use App\Models\StockMovement;
use App\Models\Transaction;
use App\Models\TransactionReturn;
use App\Models\User;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class VoidTransactionAction
{
    public function __construct(
        private readonly VerifyManagerPinAction $verifyManagerPin,
    ) {}

    /**
     * Voids a completed transaction ONLY while its originating shift is still 'open'
     * (safe across midnight shifts using stores.timezone), requires Manager PIN (pos.void_approve),
     * restores stock, and recalculates Moving Average HPP (avg_cost) using base_unit_cost_snapshot.
     */
    public function execute(
        User $actor,
        Transaction $transaction,
        string $managerPin,
        string $reason,
        ?string $ipAddress = null,
    ): Transaction {
        $reason = trim($reason);
        if ($reason === '') {
            throw ValidationException::withMessages([
                'reason' => 'Alasan pembatalan (Void) wajib diisi.',
            ]);
        }

        // Verify Manager PIN before opening heavy write locks
        $approver = $this->verifyManagerPin->execute(
            actor: $actor,
            pin: $managerPin,
            requiredPermission: 'pos.void_approve',
            ipAddress: $ipAddress,
        );

        return DB::transaction(function () use ($actor, $approver, $transaction, $reason, $ipAddress): Transaction {
            $storeId = $actor->store_id;

            $lockedTx = Transaction::query()
                ->where('store_id', $storeId)
                ->where('id', $transaction->id)
                ->with('items')
                ->lockForUpdate()
                ->firstOrFail();

            if ($lockedTx->status !== 'completed') {
                throw ValidationException::withMessages([
                    'transaction' => 'Transaksi ini sudah dibatalkan atau tidak berstatus selesai.',
                ]);
            }

            $originShift = CashierShift::query()
                ->where('store_id', $storeId)
                ->where('id', $lockedTx->cashier_shift_id)
                ->lockForUpdate()
                ->firstOrFail();

            if ($originShift->status !== 'open') {
                throw ValidationException::withMessages([
                    'transaction' => 'Void hanya diizinkan selama shift asal masih terbuka. Karena shift sudah ditutup, gunakan fitur Retur Penjualan.',
                ]);
            }

            $hasReturns = TransactionReturn::query()
                ->where('store_id', $storeId)
                ->where('transaction_id', $lockedTx->id)
                ->exists();

            if ($hasReturns) {
                throw ValidationException::withMessages([
                    'transaction' => 'Transaksi ini sudah memiliki catatan retur sebagian. Gunakan fitur Retur Penjualan untuk sisa barang.',
                ]);
            }

            // If transaction created Kasbon, ensure no payment has been made yet and reverse it
            $debtAmount = BigDecimal::of((string) $lockedTx->debt_amount)->toScale(2, RoundingMode::HALF_UP);
            if ($debtAmount->isPositive()) {
                $debt = CustomerDebt::query()
                    ->where('store_id', $storeId)
                    ->where('transaction_id', $lockedTx->id)
                    ->lockForUpdate()
                    ->first();

                if ($debt !== null) {
                    $paid = BigDecimal::of((string) $debt->paid_amount)->toScale(2, RoundingMode::HALF_UP);
                    if ($paid->isPositive()) {
                        throw ValidationException::withMessages([
                            'transaction' => 'Kasbon transaksi ini sudah menerima cicilan pembayaran sehingga tidak bisa di-Void. Gunakan Retur Penjualan.',
                        ]);
                    }

                    $customer = Customer::query()
                        ->where('store_id', $storeId)
                        ->where('id', $debt->customer_id)
                        ->lockForUpdate()
                        ->firstOrFail();

                    $debt->update([
                        'remaining_amount' => '0.00',
                        'status' => 'voided',
                    ]);

                    $newBalance = BigDecimal::of((string) $customer->current_debt_balance)
                        ->minus($debtAmount)
                        ->toScale(2, RoundingMode::HALF_UP);
                    if ($newBalance->isNegative()) {
                        $newBalance = BigDecimal::zero()->toScale(2);
                    }
                    $customer->update(['current_debt_balance' => (string) $newBalance]);
                }
            }

            // Lock products in deterministic ID order and restore stock + recalculate avg_cost
            $productIds = $lockedTx->items->pluck('product_id')->unique()->sort()->values()->all();
            $lockedProducts = Product::query()
                ->where('store_id', $storeId)
                ->whereIn('id', $productIds)
                ->orderBy('id')
                ->lockForUpdate()
                ->get()
                ->keyBy('id');

            foreach ($lockedTx->items as $item) {
                /** @var Product $product */
                $product = $lockedProducts->get($item->product_id);
                $oldStock = BigDecimal::of((string) $product->stock_qty)->toScale(4, RoundingMode::HALF_UP);
                $oldAvg = BigDecimal::of((string) $product->avg_cost)->toScale(4, RoundingMode::HALF_UP);
                $qtyRestored = BigDecimal::of((string) $item->base_qty_deducted)->toScale(4, RoundingMode::HALF_UP);
                $origUnitCost = BigDecimal::of((string) $item->base_unit_cost_snapshot)->toScale(4, RoundingMode::HALF_UP);

                $newStock = $oldStock->plus($qtyRestored)->toScale(4, RoundingMode::HALF_UP);
                $newAvg = $this->recalculateMovingAvgOnRestock($oldStock, $oldAvg, $qtyRestored, $origUnitCost, $newStock);

                $product->update([
                    'stock_qty' => (string) $newStock,
                    'avg_cost' => (string) $newAvg,
                ]);

                StockMovement::query()->create([
                    'store_id' => $storeId,
                    'product_id' => $product->id,
                    'movement_type' => 'void_restock',
                    'reference_type' => 'transaction',
                    'reference_id' => $lockedTx->id,
                    'qty_change' => (string) $qtyRestored,
                    'balance_before' => (string) $oldStock,
                    'balance_after' => (string) $newStock,
                    'unit_cost' => (string) $origUnitCost,
                    'notes' => "Void transaksi {$lockedTx->invoice_number}: {$reason}",
                    'created_by' => $actor->id,
                    'created_at' => now(),
                ]);
            }

            $lockedTx->update([
                'status' => 'voided',
                'void_reason' => $reason,
                'void_approved_by' => $approver->id,
                'voided_at' => now(),
            ]);

            AuditLog::record(
                storeId: $storeId,
                eventType: 'transaction.voided',
                actorId: $actor->id,
                approverId: $approver->id,
                auditableType: 'transaction',
                auditableId: $lockedTx->id,
                newValues: [
                    'invoice_number' => $lockedTx->invoice_number,
                    'grand_total' => (string) $lockedTx->grand_total,
                    'reason' => $reason,
                ],
                ipAddress: $ipAddress,
            );

            return $lockedTx->fresh(['items', 'cashier', 'customer', 'shift', 'returns']);
        });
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

        $oldVal = $oldStock->multipliedBy($oldAvg);
        $restoredVal = $qtyRestored->multipliedBy($restoredUnitCost);

        return $oldVal->plus($restoredVal)->dividedBy($newStock, 4, RoundingMode::HALF_UP);
    }
}
