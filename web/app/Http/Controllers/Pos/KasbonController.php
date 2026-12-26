<?php

namespace App\Http\Controllers\Pos;

use App\Actions\Pos\RecordDebtPaymentAction;
use App\Actions\Pos\ShiftService;
use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\CustomerDebt;
use App\Models\DebtPayment;
use App\Models\User;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class KasbonController extends Controller
{
    public function __construct(
        private readonly RecordDebtPaymentAction $recordDebtPayment,
        private readonly ShiftService $shiftService,
    ) {}

    public function index(Request $request): Response
    {
        /** @var User $user */
        $user = $request->user();

        $customers = Customer::query()
            ->orderByDesc('current_debt_balance')
            ->orderBy('name')
            ->get();

        $debts = CustomerDebt::query()
            ->with(['customer', 'transaction', 'payments.receiver', 'limitApprover'])
            ->orderByRaw("CASE WHEN status IN ('unpaid', 'partial') THEN 0 ELSE 1 END")
            ->orderByDesc('created_at')
            ->limit(80)
            ->get();

        $recentPayments = DebtPayment::query()
            ->with(['debt.customer', 'debt.transaction', 'receiver'])
            ->orderByDesc('paid_at')
            ->limit(30)
            ->get();

        $totalReceivables = BigDecimal::zero()->toScale(2);
        $overLimitCount = 0;
        $debtorsCount = 0;

        foreach ($customers as $c) {
            $bal = BigDecimal::of((string) $c->current_debt_balance)->toScale(2, RoundingMode::HALF_UP);
            $lim = BigDecimal::of((string) $c->credit_limit)->toScale(2, RoundingMode::HALF_UP);
            if ($bal->isPositive()) {
                $totalReceivables = $totalReceivables->plus($bal);
                $debtorsCount++;
            }
            if ($bal->isGreaterThan($lim)) {
                $overLimitCount++;
            }
        }

        $activeShift = $this->shiftService->getActiveShift($user);

        return Inertia::render('Kasbon/Index', [
            'summary' => [
                'total_receivables' => (string) $totalReceivables->toScale(2, RoundingMode::HALF_UP),
                'debtors_count' => $debtorsCount,
                'over_limit_count' => $overLimitCount,
                'customers_count' => $customers->count(),
                'has_open_shift' => $activeShift !== null,
            ],
            'customers' => $customers->map(fn (Customer $c): array => [
                'id' => $c->id,
                'code' => $c->code,
                'name' => $c->name,
                'phone' => $c->phone,
                'address' => $c->address,
                'is_member' => $c->is_member,
                'member_tier' => $c->member_tier,
                'allow_debt' => $c->allow_debt,
                'credit_limit' => (string) $c->credit_limit,
                'current_debt_balance' => (string) $c->current_debt_balance,
            ])->values()->all(),
            'debts' => $debts->map(fn (CustomerDebt $d): array => [
                'id' => $d->id,
                'customer_id' => $d->customer_id,
                'customer_name' => $d->customer?->name ?? 'Pelanggan',
                'customer_phone' => $d->customer?->phone,
                'invoice_number' => $d->transaction?->invoice_number ?? 'Saldo Awal',
                'principal_amount' => (string) $d->principal_amount,
                'paid_amount' => (string) $d->paid_amount,
                'remaining_amount' => (string) $d->remaining_amount,
                'due_date' => $d->due_date?->format('Y-m-d'),
                'status' => $d->status,
                'approved_over_limit_by' => $d->limitApprover?->name,
                'created_at' => $d->created_at?->toIso8601String(),
                'payments' => $d->payments->map(fn (DebtPayment $p): array => [
                    'id' => $p->id,
                    'amount' => (string) $p->amount,
                    'payment_method' => $p->payment_method,
                    'notes' => $p->notes,
                    'receiver_name' => $p->receiver?->name ?? 'Kasir',
                    'paid_at' => $p->paid_at?->toIso8601String(),
                ])->values()->all(),
            ])->values()->all(),
            'recentPayments' => $recentPayments->map(fn (DebtPayment $p): array => [
                'id' => $p->id,
                'customer_name' => $p->debt?->customer?->name ?? 'Pelanggan',
                'invoice_number' => $p->debt?->transaction?->invoice_number ?? 'Saldo Awal',
                'amount' => (string) $p->amount,
                'payment_method' => $p->payment_method,
                'notes' => $p->notes,
                'receiver_name' => $p->receiver?->name ?? 'Kasir',
                'paid_at' => $p->paid_at?->toIso8601String(),
            ])->values()->all(),
        ]);
    }

    public function storeCustomer(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:150'],
            'phone' => ['nullable', 'string', 'max:30'],
            'address' => ['nullable', 'string', 'max:255'],
            'is_member' => ['boolean'],
            'member_tier' => ['nullable', 'string', 'max:30'],
            'allow_debt' => ['boolean'],
            'credit_limit' => ['required', 'numeric', 'min:0'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $count = Customer::query()->where('store_id', $user->store_id)->count();
        $code = sprintf('CUST-%03d', $count + 1);
        while (Customer::query()->where('store_id', $user->store_id)->where('code', $code)->exists()) {
            $count++;
            $code = sprintf('CUST-%03d', $count + 1);
        }

        Customer::query()->create([
            'store_id' => $user->store_id,
            'code' => $code,
            'name' => trim($validated['name']),
            'phone' => $validated['phone'] ?? null,
            'address' => $validated['address'] ?? null,
            'is_member' => (bool) ($validated['is_member'] ?? false),
            'member_tier' => ! empty($validated['is_member']) ? ($validated['member_tier'] ?: 'Member') : null,
            'allow_debt' => (bool) ($validated['allow_debt'] ?? true),
            'credit_limit' => $validated['credit_limit'],
            'current_debt_balance' => '0.00',
        ]);

        return back()->with('success', "Pelanggan {$validated['name']} berhasil ditambahkan.");
    }

    public function updateCustomer(Request $request, Customer $customer): RedirectResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:150'],
            'phone' => ['nullable', 'string', 'max:30'],
            'address' => ['nullable', 'string', 'max:255'],
            'is_member' => ['boolean'],
            'member_tier' => ['nullable', 'string', 'max:30'],
            'allow_debt' => ['boolean'],
            'credit_limit' => ['required', 'numeric', 'min:0'],
        ]);

        $customer->update([
            'name' => trim($validated['name']),
            'phone' => $validated['phone'] ?? null,
            'address' => $validated['address'] ?? null,
            'is_member' => (bool) ($validated['is_member'] ?? false),
            'member_tier' => ! empty($validated['is_member']) ? ($validated['member_tier'] ?: 'Member') : null,
            'allow_debt' => (bool) ($validated['allow_debt'] ?? true),
            'credit_limit' => $validated['credit_limit'],
        ]);

        return back()->with('success', "Data pelanggan {$customer->name} diperbarui.");
    }

    public function recordPayment(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'client_uuid' => ['required', 'uuid'],
            'customer_debt_id' => ['required', 'integer'],
            'amount' => ['required', 'numeric', 'gt:0'],
            'payment_method' => ['required', 'in:cash,qris_static,transfer'],
            'notes' => ['nullable', 'string', 'max:255'],
        ]);

        /** @var User $user */
        $user = $request->user();

        $result = $this->recordDebtPayment->execute(
            receiver: $user,
            payload: $validated,
            ipAddress: $request->ip(),
        );

        return response()->json([
            'message' => $result['idempotent_replay']
                ? 'Pembayaran kasbon sudah tercatat sebelumnya (idempoten).'
                : 'Pembayaran kasbon berhasil dicatat.',
            'idempotent_replay' => $result['idempotent_replay'],
            'payment' => [
                'id' => $result['payment']->id,
                'amount' => (string) $result['payment']->amount,
                'payment_method' => $result['payment']->payment_method,
                'paid_at' => $result['payment']->paid_at?->toIso8601String(),
            ],
            'debt' => [
                'id' => $result['debt']->id,
                'paid_amount' => (string) $result['debt']->paid_amount,
                'remaining_amount' => (string) $result['debt']->remaining_amount,
                'status' => $result['debt']->status,
            ],
            'customer' => [
                'id' => $result['customer']->id,
                'current_debt_balance' => (string) $result['customer']->current_debt_balance,
            ],
        ], $result['idempotent_replay'] ? 200 : 201);
    }
}
