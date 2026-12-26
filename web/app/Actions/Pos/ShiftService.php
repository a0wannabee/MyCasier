<?php

namespace App\Actions\Pos;

use App\Models\AuditLog;
use App\Models\CashDrawerLog;
use App\Models\CashierShift;
use App\Models\User;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ShiftService
{
    public function getActiveShift(User $user): ?CashierShift
    {
        return CashierShift::query()
            ->where('store_id', $user->store_id)
            ->where('user_id', $user->id)
            ->where('status', 'open')
            ->with(['user', 'drawerLogs'])
            ->latest('opened_at')
            ->first();
    }

    public function openShift(User $user, string $openingCash, ?string $ipAddress = null): CashierShift
    {
        $openingDecimal = BigDecimal::of($openingCash)->toScale(2, RoundingMode::HALF_UP);
        if ($openingDecimal->isNegative()) {
            throw ValidationException::withMessages([
                'opening_cash' => 'Modal awal laci tidak boleh bernilai negatif.',
            ]);
        }

        return DB::transaction(function () use ($user, $openingDecimal, $ipAddress): CashierShift {
            $existing = CashierShift::query()
                ->where('store_id', $user->store_id)
                ->where('user_id', $user->id)
                ->where('status', 'open')
                ->lockForUpdate()
                ->first();

            if ($existing !== null) {
                throw ValidationException::withMessages([
                    'opening_cash' => 'Anda masih memiliki shift kasir yang sedang aktif. Tutup shift aktif terlebih dahulu.',
                ]);
            }

            $shift = CashierShift::query()->create([
                'store_id' => $user->store_id,
                'user_id' => $user->id,
                'opened_at' => now(),
                'status' => 'open',
                'opening_cash' => (string) $openingDecimal,
            ]);

            AuditLog::record(
                storeId: $user->store_id,
                eventType: 'shift.opened',
                actorId: $user->id,
                auditableType: 'cashier_shift',
                auditableId: $shift->id,
                newValues: ['opening_cash' => (string) $openingDecimal],
                ipAddress: $ipAddress,
            );

            return $shift->load(['user', 'drawerLogs']);
        });
    }

    public function addDrawerLog(
        User $user,
        CashierShift $shift,
        string $type,
        string $amount,
        string $reason,
        ?string $ipAddress = null,
    ): CashDrawerLog {
        if ($shift->store_id !== $user->store_id || $shift->status !== 'open') {
            throw ValidationException::withMessages([
                'shift' => 'Shift kasir tidak aktif atau tidak valid.',
            ]);
        }

        if (! in_array($type, ['cash_in', 'cash_out'], true)) {
            throw ValidationException::withMessages([
                'type' => 'Tipe mutasi laci harus cash_in atau cash_out.',
            ]);
        }

        $amountDecimal = BigDecimal::of($amount)->toScale(2, RoundingMode::HALF_UP);
        if (! $amountDecimal->isPositive()) {
            throw ValidationException::withMessages([
                'amount' => 'Nominal mutasi kas laci harus lebih dari 0.',
            ]);
        }

        return DB::transaction(function () use ($user, $shift, $type, $amountDecimal, $reason, $ipAddress): CashDrawerLog {
            // cash_in increases drawer accountability immediately;
            // cash_out only reduces expected_closing_cash once approved by Manager/Super Admin!
            $autoApprovedBy = ($type === 'cash_in' || $user->hasPermission('finance.manage_expenses'))
                ? $user->id
                : null;

            $log = CashDrawerLog::query()->create([
                'store_id' => $user->store_id,
                'cashier_shift_id' => $shift->id,
                'type' => $type,
                'amount' => (string) $amountDecimal,
                'reason' => trim($reason),
                'approved_by' => $autoApprovedBy,
                'created_at' => now(),
            ]);

            AuditLog::record(
                storeId: $user->store_id,
                eventType: "shift.{$type}",
                actorId: $user->id,
                approverId: $autoApprovedBy,
                auditableType: 'cash_drawer_log',
                auditableId: $log->id,
                newValues: [
                    'cashier_shift_id' => $shift->id,
                    'type' => $type,
                    'amount' => (string) $amountDecimal,
                    'reason' => $log->reason,
                    'status' => $autoApprovedBy !== null ? 'approved' : 'pending_approval',
                ],
                ipAddress: $ipAddress,
            );

            return $log;
        });
    }

    public function approveDrawerLog(User $approver, CashDrawerLog $log, ?string $ipAddress = null): CashDrawerLog
    {
        if (! $approver->hasPermission('finance.manage_expenses')) {
            abort(403, 'Hanya Manajer atau Super Admin yang dapat menyetujui kas keluar laci.');
        }

        return DB::transaction(function () use ($approver, $log, $ipAddress): CashDrawerLog {
            $lockedLog = CashDrawerLog::query()
                ->where('store_id', $approver->store_id)
                ->where('id', $log->id)
                ->lockForUpdate()
                ->firstOrFail();

            if ($lockedLog->approved_by !== null) {
                return $lockedLog;
            }

            $lockedLog->update([
                'approved_by' => $approver->id,
            ]);

            // If shift was already closed before approval, recalculate expected_closing_cash & cash_difference
            $shift = CashierShift::query()
                ->where('store_id', $approver->store_id)
                ->where('id', $lockedLog->cashier_shift_id)
                ->lockForUpdate()
                ->first();

            if ($shift !== null && $shift->status === 'closed' && $shift->actual_closing_cash !== null) {
                $breakdown = $this->calculateDrawerBreakdown($shift);
                $expected = BigDecimal::of((string) $breakdown['expected_closing_cash'])->toScale(2, RoundingMode::HALF_UP);
                $actual = BigDecimal::of((string) $shift->actual_closing_cash)->toScale(2, RoundingMode::HALF_UP);
                $diff = $actual->minus($expected)->toScale(2, RoundingMode::HALF_UP);

                $shift->update([
                    'expected_closing_cash' => (string) $expected,
                    'cash_difference' => (string) $diff,
                ]);
            }

            AuditLog::record(
                storeId: $approver->store_id,
                eventType: 'shift.cash_out_approved',
                actorId: $approver->id,
                approverId: $approver->id,
                auditableType: 'cash_drawer_log',
                auditableId: $lockedLog->id,
                newValues: [
                    'cashier_shift_id' => $lockedLog->cashier_shift_id,
                    'amount' => (string) $lockedLog->amount,
                    'reason' => $lockedLog->reason,
                ],
                ipAddress: $ipAddress,
            );

            return $lockedLog->fresh();
        });
    }

    /**
     * Official Shift Cash Drawer Formula (schema.md §5.6):
     * expected_closing_cash = opening_cash
     *   + SUM(transactions.paid_cash WHERE status='completed' AND cashier_shift_id)
     *   + SUM(debt_payments.amount WHERE payment_method='cash' AND cashier_shift_id)
     *   - SUM(transaction_returns.refund_cash WHERE cashier_shift_id)
     *   + SUM(cash_drawer_logs.amount WHERE type='cash_in')
     *   - SUM(cash_drawer_logs.amount WHERE type='cash_out')
     *
     * @return array<string, mixed>
     */
    public function calculateDrawerBreakdown(CashierShift $shift): array
    {
        $openingCash = BigDecimal::of((string) $shift->opening_cash)->toScale(2, RoundingMode::HALF_UP);

        $completedTx = DB::table('transactions')
            ->where('store_id', $shift->store_id)
            ->where('cashier_shift_id', $shift->id)
            ->where('status', 'completed')
            ->select(['paid_cash', 'paid_qris', 'debt_amount', 'grand_total'])
            ->get();

        $voidedCount = (int) DB::table('transactions')
            ->where('store_id', $shift->store_id)
            ->where('cashier_shift_id', $shift->id)
            ->where('status', 'voided')
            ->count();

        $cashSales = BigDecimal::zero()->toScale(2);
        $qrisSales = BigDecimal::zero()->toScale(2);
        $debtSales = BigDecimal::zero()->toScale(2);
        $grossSales = BigDecimal::zero()->toScale(2);

        foreach ($completedTx as $tx) {
            $cashSales = $cashSales->plus(BigDecimal::of((string) $tx->paid_cash));
            $qrisSales = $qrisSales->plus(BigDecimal::of((string) $tx->paid_qris));
            $debtSales = $debtSales->plus(BigDecimal::of((string) $tx->debt_amount));
            $grossSales = $grossSales->plus(BigDecimal::of((string) $tx->grand_total));
        }

        $cashDebtPaymentsRows = DB::table('debt_payments')
            ->where('store_id', $shift->store_id)
            ->where('cashier_shift_id', $shift->id)
            ->where('payment_method', 'cash')
            ->pluck('amount');

        $cashDebtPayments = BigDecimal::zero()->toScale(2);
        foreach ($cashDebtPaymentsRows as $amt) {
            $cashDebtPayments = $cashDebtPayments->plus(BigDecimal::of((string) $amt));
        }

        $cashRefundRows = DB::table('transaction_returns')
            ->where('store_id', $shift->store_id)
            ->where('cashier_shift_id', $shift->id)
            ->pluck('refund_cash');

        $cashRefunds = BigDecimal::zero()->toScale(2);
        foreach ($cashRefundRows as $amt) {
            $cashRefunds = $cashRefunds->plus(BigDecimal::of((string) $amt));
        }

        $drawerLogs = DB::table('cash_drawer_logs')
            ->where('store_id', $shift->store_id)
            ->where('cashier_shift_id', $shift->id)
            ->select(['type', 'amount', 'approved_by'])
            ->get();

        $cashIn = BigDecimal::zero()->toScale(2);
        $cashOut = BigDecimal::zero()->toScale(2);
        $pendingCashOut = BigDecimal::zero()->toScale(2);

        foreach ($drawerLogs as $log) {
            $amt = BigDecimal::of((string) $log->amount);
            if ($log->type === 'cash_in') {
                $cashIn = $cashIn->plus($amt);
            } elseif ($log->type === 'cash_out') {
                if ($log->approved_by !== null) {
                    $cashOut = $cashOut->plus($amt);
                } else {
                    $pendingCashOut = $pendingCashOut->plus($amt);
                }
            }
        }

        $expectedClosing = $openingCash
            ->plus($cashSales)
            ->plus($cashDebtPayments)
            ->minus($cashRefunds)
            ->plus($cashIn)
            ->minus($cashOut)
            ->toScale(2, RoundingMode::HALF_UP);

        return [
            'opening_cash' => (string) $openingCash,
            'cash_sales' => (string) $cashSales->toScale(2, RoundingMode::HALF_UP),
            'qris_sales' => (string) $qrisSales->toScale(2, RoundingMode::HALF_UP),
            'debt_sales' => (string) $debtSales->toScale(2, RoundingMode::HALF_UP),
            'gross_sales' => (string) $grossSales->toScale(2, RoundingMode::HALF_UP),
            'cash_debt_payments' => (string) $cashDebtPayments->toScale(2, RoundingMode::HALF_UP),
            'cash_refunds' => (string) $cashRefunds->toScale(2, RoundingMode::HALF_UP),
            'cash_in' => (string) $cashIn->toScale(2, RoundingMode::HALF_UP),
            'cash_out' => (string) $cashOut->toScale(2, RoundingMode::HALF_UP),
            'pending_cash_out' => (string) $pendingCashOut->toScale(2, RoundingMode::HALF_UP),
            'expected_closing_cash' => (string) $expectedClosing,
            'completed_count' => $completedTx->count(),
            'voided_count' => $voidedCount,
        ];
    }

    public function closeShift(
        User $user,
        CashierShift $shift,
        string $actualClosingCash,
        ?string $closingNotes = null,
        ?string $ipAddress = null,
    ): CashierShift {
        $actualDecimal = BigDecimal::of($actualClosingCash)->toScale(2, RoundingMode::HALF_UP);
        if ($actualDecimal->isNegative()) {
            throw ValidationException::withMessages([
                'actual_closing_cash' => 'Uang fisik laci tidak boleh bernilai negatif.',
            ]);
        }

        return DB::transaction(function () use ($user, $shift, $actualDecimal, $closingNotes, $ipAddress): CashierShift {
            $lockedShift = CashierShift::query()
                ->where('store_id', $user->store_id)
                ->where('id', $shift->id)
                ->lockForUpdate()
                ->firstOrFail();

            if ($lockedShift->status !== 'open') {
                throw ValidationException::withMessages([
                    'shift' => 'Shift ini sudah ditutup sebelumnya.',
                ]);
            }

            $breakdown = $this->calculateDrawerBreakdown($lockedShift);
            $expectedDecimal = BigDecimal::of((string) $breakdown['expected_closing_cash'])->toScale(2, RoundingMode::HALF_UP);
            $difference = $actualDecimal->minus($expectedDecimal)->toScale(2, RoundingMode::HALF_UP);

            $lockedShift->update([
                'status' => 'closed',
                'closed_at' => now(),
                'expected_closing_cash' => (string) $expectedDecimal,
                'actual_closing_cash' => (string) $actualDecimal,
                'cash_difference' => (string) $difference,
                'closing_notes' => $closingNotes !== null ? trim($closingNotes) : null,
            ]);

            AuditLog::record(
                storeId: $user->store_id,
                eventType: 'shift.closed',
                actorId: $user->id,
                auditableType: 'cashier_shift',
                auditableId: $lockedShift->id,
                newValues: [
                    'opening_cash' => $breakdown['opening_cash'],
                    'expected_closing_cash' => (string) $expectedDecimal,
                    'actual_closing_cash' => (string) $actualDecimal,
                    'cash_difference' => (string) $difference,
                    'completed_count' => $breakdown['completed_count'],
                ],
                ipAddress: $ipAddress,
            );

            return $lockedShift->fresh(['user', 'drawerLogs']);
        });
    }
}
