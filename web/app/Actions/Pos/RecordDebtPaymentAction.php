<?php

namespace App\Actions\Pos;

use App\Models\AuditLog;
use App\Models\CashierShift;
use App\Models\Customer;
use App\Models\CustomerDebt;
use App\Models\DebtPayment;
use App\Models\User;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class RecordDebtPaymentAction
{
    /**
     * Records an idempotent Kasbon payment (partial or full).
     * Cash payments MUST attach to an active open cashier_shift so drawer cash remains exact.
     *
     * @param  array<string, mixed>  $payload
     * @return array{payment: DebtPayment, debt: CustomerDebt, customer: Customer, idempotent_replay: bool}
     */
    public function execute(User $receiver, array $payload, ?string $ipAddress = null): array
    {
        $storeId = $receiver->store_id;
        $clientUuid = strtolower(trim((string) $payload['client_uuid']));

        $existingFast = DebtPayment::query()
            ->where('store_id', $storeId)
            ->where('client_uuid', $clientUuid)
            ->with(['debt.customer', 'receiver'])
            ->first();

        if ($existingFast !== null) {
            return [
                'payment' => $existingFast,
                'debt' => $existingFast->debt,
                'customer' => $existingFast->debt->customer,
                'idempotent_replay' => true,
            ];
        }

        try {
            return DB::transaction(function () use ($receiver, $storeId, $clientUuid, $payload, $ipAddress): array {
                $existing = DebtPayment::query()
                    ->where('store_id', $storeId)
                    ->where('client_uuid', $clientUuid)
                    ->lockForUpdate()
                    ->first();

                if ($existing !== null) {
                    $existing->load(['debt.customer', 'receiver']);

                    return [
                        'payment' => $existing,
                        'debt' => $existing->debt,
                        'customer' => $existing->debt->customer,
                        'idempotent_replay' => true,
                    ];
                }

                $debt = CustomerDebt::query()
                    ->where('store_id', $storeId)
                    ->where('id', (int) $payload['customer_debt_id'])
                    ->lockForUpdate()
                    ->first();

                if ($debt === null) {
                    throw ValidationException::withMessages([
                        'customer_debt_id' => 'Data piutang kasbon tidak ditemukan.',
                    ]);
                }

                if (! in_array($debt->status, ['unpaid', 'partial'], true)) {
                    throw ValidationException::withMessages([
                        'customer_debt_id' => 'Kasbon ini sudah lunas atau dibatalkan.',
                    ]);
                }

                $customer = Customer::query()
                    ->where('store_id', $storeId)
                    ->where('id', $debt->customer_id)
                    ->lockForUpdate()
                    ->firstOrFail();

                $amount = BigDecimal::of((string) ($payload['amount'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);
                $remaining = BigDecimal::of((string) $debt->remaining_amount)->toScale(2, RoundingMode::HALF_UP);

                if (! $amount->isPositive()) {
                    throw ValidationException::withMessages([
                        'amount' => 'Nominal pembayaran kasbon harus lebih dari Rp 0.',
                    ]);
                }

                if ($amount->isGreaterThan($remaining)) {
                    throw ValidationException::withMessages([
                        'amount' => sprintf(
                            'Nominal bayar (Rp %s) melebihi sisa kasbon nota ini (Rp %s).',
                            (string) $amount,
                            (string) $remaining,
                        ),
                    ]);
                }

                $paymentMethod = (string) ($payload['payment_method'] ?? 'cash');
                if (! in_array($paymentMethod, ['cash', 'qris_static', 'transfer'], true)) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Metode pembayaran kasbon tidak valid.',
                    ]);
                }

                $activeShift = CashierShift::query()
                    ->where('store_id', $storeId)
                    ->where('user_id', $receiver->id)
                    ->where('status', 'open')
                    ->latest('opened_at')
                    ->first();

                if ($paymentMethod === 'cash' && $activeShift === null) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Pembayaran kasbon Tunai wajib dilakukan saat shift kasir aktif agar laci tunai tetap akurat.',
                    ]);
                }

                $payment = DebtPayment::query()->create([
                    'store_id' => $storeId,
                    'client_uuid' => $clientUuid,
                    'customer_debt_id' => $debt->id,
                    'cashier_shift_id' => $activeShift?->id,
                    'received_by' => $receiver->id,
                    'amount' => (string) $amount,
                    'payment_method' => $paymentMethod,
                    'notes' => isset($payload['notes']) && trim((string) $payload['notes']) !== ''
                        ? trim((string) $payload['notes'])
                        : null,
                    'paid_at' => now(),
                ]);

                $newPaid = BigDecimal::of((string) $debt->paid_amount)->plus($amount)->toScale(2, RoundingMode::HALF_UP);
                $newRemaining = $remaining->minus($amount)->toScale(2, RoundingMode::HALF_UP);
                $newStatus = $newRemaining->isZero() ? 'paid' : 'partial';

                $debt->update([
                    'paid_amount' => (string) $newPaid,
                    'remaining_amount' => (string) $newRemaining,
                    'status' => $newStatus,
                ]);

                $newCustomerBalance = BigDecimal::of((string) $customer->current_debt_balance)
                    ->minus($amount)
                    ->toScale(2, RoundingMode::HALF_UP);
                if ($newCustomerBalance->isNegative()) {
                    $newCustomerBalance = BigDecimal::zero()->toScale(2);
                }

                $customer->update([
                    'current_debt_balance' => (string) $newCustomerBalance,
                ]);

                AuditLog::record(
                    storeId: $storeId,
                    eventType: 'kasbon.payment',
                    actorId: $receiver->id,
                    auditableType: 'debt_payment',
                    auditableId: $payment->id,
                    newValues: [
                        'customer_id' => $customer->id,
                        'customer_debt_id' => $debt->id,
                        'amount' => (string) $amount,
                        'payment_method' => $paymentMethod,
                        'new_remaining' => (string) $newRemaining,
                        'new_customer_balance' => (string) $newCustomerBalance,
                    ],
                    ipAddress: $ipAddress,
                );

                return [
                    'payment' => $payment->load('receiver'),
                    'debt' => $debt->fresh(),
                    'customer' => $customer->fresh(),
                    'idempotent_replay' => false,
                ];
            });
        } catch (UniqueConstraintViolationException $e) {
            $replayed = DebtPayment::query()
                ->where('store_id', $storeId)
                ->where('client_uuid', $clientUuid)
                ->with(['debt.customer', 'receiver'])
                ->first();

            if ($replayed !== null) {
                return [
                    'payment' => $replayed,
                    'debt' => $replayed->debt,
                    'customer' => $replayed->debt->customer,
                    'idempotent_replay' => true,
                ];
            }

            throw $e;
        }
    }
}
