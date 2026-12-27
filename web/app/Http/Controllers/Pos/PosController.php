<?php

namespace App\Http\Controllers\Pos;

use App\Actions\Pos\IdempotentCheckoutAction;
use App\Actions\Pos\ShiftService;
use App\Http\Controllers\Controller;
use App\Http\Resources\ProductResource;
use App\Http\Resources\TransactionReceiptResource;
use App\Models\CashierShift;
use App\Models\Category;
use App\Models\Customer;
use App\Models\Product;
use App\Models\StoreSetting;
use App\Models\Transaction;
use App\Models\User;
use App\Support\Barcode;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class PosController extends Controller
{
    public function __construct(
        private readonly ShiftService $shiftService,
        private readonly IdempotentCheckoutAction $checkoutAction,
    ) {}

    public function index(Request $request): Response
    {
        /** @var User $user */
        $user = $request->user();
        $store = $user->store;

        $products = Product::query()
            ->with(['category', 'baseUnit', 'productUnits.unit'])
            ->where('is_active', true)
            ->orderByDesc('is_pinned_pos')
            ->orderBy('name')
            ->get();

        $categories = Category::query()
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['id', 'name', 'color_hex', 'sort_order', 'is_active']);

        $customers = Customer::query()
            ->orderBy('name')
            ->get([
                'id',
                'code',
                'name',
                'phone',
                'address',
                'is_member',
                'member_tier',
                'allow_debt',
                'credit_limit',
                'current_debt_balance',
            ]);

        $activeShift = $this->shiftService->getActiveShift($user);
        $shiftPayload = $activeShift !== null ? $this->serializeActiveShift($activeShift) : null;

        $recentTransactions = Transaction::query()
            ->with(['items', 'cashier', 'customer', 'shift', 'returns', 'debt'])
            ->orderByDesc('transacted_at')
            ->limit(25)
            ->get();

        $receiptSetting = StoreSetting::query()
            ->where('store_id', $user->store_id)
            ->where('namespace', 'receipt')
            ->value('payload') ?? [];

        $qrisSetting = StoreSetting::query()
            ->where('store_id', $user->store_id)
            ->where('namespace', 'qris')
            ->value('payload') ?? [];

        $inventoryRules = StoreSetting::query()
            ->where('store_id', $user->store_id)
            ->where('namespace', 'inventory_rules')
            ->value('payload') ?? [];

        return Inertia::render('Pos/Index', [
            'products' => ProductResource::collection($products)->resolve($request),
            'inactiveBarcodes' => Barcode::inactiveBarcodesForStore($user->store_id),
            'categories' => $categories,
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
            'activeShift' => $shiftPayload,
            'recentTransactions' => TransactionReceiptResource::collection($recentTransactions)->resolve($request),
            'posRules' => [
                'tax_rate_percent' => (float) ($inventoryRules['tax_rate_percent'] ?? 0),
                'can_manual_discount' => $user->hasPermission('finance.view_dashboard') || $user->hasPermission('pos.void_approve'),
            ],
            'receiptConfig' => [
                'store_name' => $store?->name ?? 'MyCasier Store',
                'store_address' => $store?->address ?? '',
                'store_phone' => $store?->phone ?? '',
                'paper_width_mm' => (int) ($receiptSetting['paper_width_mm'] ?? 58),
                'header_lines' => $receiptSetting['header_lines'] ?? [$store?->name ?? 'MYCASIER STORE'],
                'footer_lines' => $receiptSetting['footer_lines'] ?? ['Terima kasih telah berbelanja!'],
                'show_cashier_name' => (bool) ($receiptSetting['show_cashier_name'] ?? true),
                'show_customer_total_debt' => (bool) ($receiptSetting['show_customer_total_debt'] ?? true),
                'auto_kick_drawer_on_cash' => (bool) ($receiptSetting['auto_kick_drawer_on_cash'] ?? true),
            ],
            'qrisConfig' => [
                'merchant_name' => (string) ($qrisSetting['merchant_name'] ?? ($store?->name ?? 'MyCasier Store')),
                'nmid' => (string) ($qrisSetting['nmid'] ?? 'ID1020260000001'),
                'image_url' => $qrisSetting['image_url'] ?? null,
            ],
        ]);
    }

    public function openShift(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'opening_cash' => ['required', 'numeric', 'min:0'],
        ]);

        /** @var User $user */
        $user = $request->user();

        $shift = $this->shiftService->openShift(
            user: $user,
            openingCash: (string) $validated['opening_cash'],
            ipAddress: $request->ip(),
        );

        return response()->json([
            'message' => 'Shift kasir berhasil dibuka.',
            'shift' => $this->serializeActiveShift($shift),
        ], 201);
    }

    public function addDrawerLog(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'type' => ['required', 'in:cash_in,cash_out'],
            'amount' => ['required', 'numeric', 'gt:0'],
            'reason' => ['required', 'string', 'max:255'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $shift = $this->shiftService->getActiveShift($user);

        if ($shift === null) {
            return response()->json([
                'message' => 'Tidak ada shift kasir yang sedang aktif.',
            ], 422);
        }

        $log = $this->shiftService->addDrawerLog(
            user: $user,
            shift: $shift,
            type: $validated['type'],
            amount: (string) $validated['amount'],
            reason: $validated['reason'],
            ipAddress: $request->ip(),
        );

        $shift->load(['user', 'drawerLogs']);

        return response()->json([
            'message' => $validated['type'] === 'cash_in'
                ? 'Kas masuk laci berhasil dicatat.'
                : 'Kas keluar laci berhasil dicatat.',
            'log' => [
                'id' => $log->id,
                'type' => $log->type,
                'amount' => (string) $log->amount,
                'reason' => $log->reason,
                'created_at' => $log->created_at?->toIso8601String(),
            ],
            'shift' => $this->serializeActiveShift($shift),
        ], 201);
    }

    public function closeShift(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'actual_closing_cash' => ['required', 'numeric', 'min:0'],
            'closing_notes' => ['nullable', 'string', 'max:500'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $shift = $this->shiftService->getActiveShift($user);

        if ($shift === null) {
            return response()->json([
                'message' => 'Tidak ada shift kasir yang sedang aktif untuk ditutup.',
            ], 422);
        }

        $closedShift = $this->shiftService->closeShift(
            user: $user,
            shift: $shift,
            actualClosingCash: (string) $validated['actual_closing_cash'],
            closingNotes: $validated['closing_notes'] ?? null,
            ipAddress: $request->ip(),
        );

        $breakdown = $this->shiftService->calculateDrawerBreakdown($closedShift);

        return response()->json([
            'message' => 'Shift kasir berhasil ditutup.',
            'closed_shift' => [
                'id' => $closedShift->id,
                'opened_at' => $closedShift->opened_at?->toIso8601String(),
                'closed_at' => $closedShift->closed_at?->toIso8601String(),
                'opening_cash' => (string) $closedShift->opening_cash,
                'expected_closing_cash' => (string) $closedShift->expected_closing_cash,
                'actual_closing_cash' => (string) $closedShift->actual_closing_cash,
                'cash_difference' => (string) $closedShift->cash_difference,
                'closing_notes' => $closedShift->closing_notes,
                'breakdown' => $breakdown,
            ],
        ]);
    }

    public function checkout(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'client_uuid' => ['required', 'uuid'],
            'customer_id' => ['nullable', 'integer'],
            'discount_amount' => ['nullable', 'numeric', 'min:0'],
            'rounding_amount' => ['nullable', 'numeric'],
            'payment_method' => ['required', 'in:cash,qris_static,debt,split'],
            'paid_cash' => ['required', 'numeric', 'min:0'],
            'cash_received' => ['required', 'numeric', 'min:0'],
            'paid_qris' => ['required', 'numeric', 'min:0'],
            'qris_buyer_note' => ['nullable', 'string', 'max:120'],
            'debt_amount' => ['required', 'numeric', 'min:0'],
            'debt_due_date' => ['nullable', 'date'],
            'manager_pin' => ['nullable', 'string', 'size:6'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.product_id' => ['required', 'integer'],
            'items.*.product_unit_id' => ['required', 'integer'],
            'items.*.qty' => ['required', 'numeric', 'gt:0'],
            'items.*.discount_amount' => ['nullable', 'numeric', 'min:0'],
        ]);

        /** @var User $user */
        $user = $request->user();

        $result = $this->checkoutAction->execute(
            cashier: $user,
            payload: $validated,
            ipAddress: $request->ip(),
        );

        $activeShift = $this->shiftService->getActiveShift($user);

        // Return updated product stock quantities for affected products so POS refreshes instantly
        $affectedProductIds = $result['transaction']->items->pluck('product_id')->unique()->all();
        $updatedStocks = Product::query()
            ->whereIn('id', $affectedProductIds)
            ->pluck('stock_qty', 'id')
            ->map(fn ($qty): string => (string) $qty)
            ->all();

        $updatedCustomer = $result['transaction']->customer ? [
            'id' => $result['transaction']->customer->id,
            'current_debt_balance' => (string) $result['transaction']->customer->current_debt_balance,
        ] : null;

        return response()->json([
            'message' => $result['idempotent_replay']
                ? 'Transaksi sudah tersimpan sebelumnya (idempoten).'
                : 'Transaksi berhasil diselesaikan.',
            'idempotent_replay' => $result['idempotent_replay'],
            'transaction' => (new TransactionReceiptResource($result['transaction']->load(['shift', 'returns'])))->resolve($request),
            'updated_stocks' => $updatedStocks,
            'updated_customer' => $updatedCustomer,
            'shift' => $activeShift !== null ? $this->serializeActiveShift($activeShift) : null,
        ], $result['idempotent_replay'] ? 200 : 201);
    }

    public function quickCreateCustomer(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $canManageLimit = $user->hasPermission('pos.override_debt_limit');

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:150'],
            'phone' => ['nullable', 'string', 'max:30'],
            'address' => ['nullable', 'string', 'max:255'],
            'is_member' => ['boolean'],
            'credit_limit' => ['nullable', 'numeric', 'min:0'],
        ]);

        $inventoryRules = StoreSetting::query()
            ->where('store_id', $user->store_id)
            ->where('namespace', 'inventory_rules')
            ->value('payload') ?? [];

        $defaultLimit = number_format((float) ($inventoryRules['default_customer_credit_limit'] ?? 0), 2, '.', '');
        $creditLimit = $canManageLimit && isset($validated['credit_limit'])
            ? number_format((float) $validated['credit_limit'], 2, '.', '')
            : $defaultLimit;
        $isMember = $canManageLimit && (bool) ($validated['is_member'] ?? false);

        $count = Customer::query()->where('store_id', $user->store_id)->count();
        $code = sprintf('CUST-%03d', $count + 1);
        while (Customer::query()->where('store_id', $user->store_id)->where('code', $code)->exists()) {
            $count++;
            $code = sprintf('CUST-%03d', $count + 1);
        }

        $customer = Customer::query()->create([
            'store_id' => $user->store_id,
            'code' => $code,
            'name' => trim($validated['name']),
            'phone' => $validated['phone'] ?? null,
            'address' => $validated['address'] ?? null,
            'is_member' => $isMember,
            'member_tier' => $isMember ? 'Member' : null,
            'allow_debt' => true,
            'credit_limit' => $creditLimit,
            'current_debt_balance' => '0.00',
        ]);

        return response()->json([
            'message' => "Pelanggan {$customer->name} berhasil ditambahkan.",
            'customer' => [
                'id' => $customer->id,
                'code' => $customer->code,
                'name' => $customer->name,
                'phone' => $customer->phone,
                'address' => $customer->address,
                'is_member' => $customer->is_member,
                'member_tier' => $customer->member_tier,
                'allow_debt' => $customer->allow_debt,
                'credit_limit' => (string) $customer->credit_limit,
                'current_debt_balance' => (string) $customer->current_debt_balance,
            ],
        ], 201);
    }

    /**
     * Intentionally omits expected_closing_cash while shift is open to enforce Blind Count on close.
     *
     * @return array<string, mixed>
     */
    private function serializeActiveShift(CashierShift $shift): array
    {
        $breakdown = $this->shiftService->calculateDrawerBreakdown($shift);

        return [
            'id' => $shift->id,
            'status' => $shift->status,
            'cashier_name' => $shift->user?->name ?? 'Kasir',
            'opened_at' => $shift->opened_at?->toIso8601String(),
            'opening_cash' => (string) $shift->opening_cash,
            'completed_count' => $breakdown['completed_count'],
            'voided_count' => $breakdown['voided_count'],
            'qris_sales' => $breakdown['qris_sales'],
            'debt_sales' => $breakdown['debt_sales'],
            'cash_in' => $breakdown['cash_in'],
            'cash_out' => $breakdown['cash_out'],
            'pending_cash_out' => $breakdown['pending_cash_out'],
            'drawer_logs' => $shift->drawerLogs->map(fn ($log): array => [
                'id' => $log->id,
                'type' => $log->type,
                'amount' => (string) $log->amount,
                'reason' => $log->reason,
                'is_approved' => $log->approved_by !== null,
                'created_at' => $log->created_at?->toIso8601String(),
            ])->values()->all(),
        ];
    }
}
