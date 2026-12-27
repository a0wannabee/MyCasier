<?php

namespace App\Http\Controllers\Finance;

use App\Actions\Finance\FinanceReportService;
use App\Actions\Pos\ShiftService;
use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\CashDrawerLog;
use App\Models\FinancialEntry;
use App\Models\Product;
use App\Models\QrisReconciliation;
use App\Models\StockMovement;
use App\Models\StockReceipt;
use App\Models\User;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;

class FinanceController extends Controller
{
    public function __construct(
        private readonly FinanceReportService $reportService,
        private readonly ShiftService $shiftService,
    ) {}

    public function index(Request $request): Response
    {
        /** @var User $user */
        $user = $request->user();
        $timezone = $user->store?->timezone ?? 'Asia/Jakarta';
        $tzAbbr = match ($timezone) {
            'Asia/Makassar' => 'WITA',
            'Asia/Jayapura' => 'WIT',
            default => 'WIB',
        };
        $today = CarbonImmutable::now($timezone)->format('Y-m-d');
        $defaultStart = CarbonImmutable::now($timezone)->startOfMonth()->format('Y-m-d');

        $startDate = (string) $request->query('start_date', $defaultStart);
        $endDate = (string) $request->query('end_date', $today);

        $report = $this->reportService->buildPeriodReport($user->store_id, $startDate, $endDate, $timezone);
        $todayQris = $this->reportService->getDailyQrisSystemSummary($user->store_id, $today, $timezone);

        $entries = FinancialEntry::query()
            ->with('creator')
            ->whereDate('entry_date', '>=', $startDate)
            ->whereDate('entry_date', '<=', $endDate)
            ->orderByDesc('entry_date')
            ->orderByDesc('id')
            ->limit(60)
            ->get()
            ->map(fn (FinancialEntry $e): array => [
                'id' => $e->id,
                'entry_type' => $e->entry_type,
                'category' => $e->category,
                'amount' => (string) $e->amount,
                'payment_source' => $e->payment_source,
                'entry_date' => $e->entry_date?->format('Y-m-d'),
                'description' => $e->description,
                'creator_name' => $e->creator?->name ?? 'Manajer',
            ])->values()->all();

        $reconciliations = QrisReconciliation::query()
            ->with('verifier')
            ->orderByDesc('reconciliation_date')
            ->orderByDesc('id')
            ->limit(30)
            ->get()
            ->map(fn (QrisReconciliation $r): array => [
                'id' => $r->id,
                'reconciliation_date' => $r->reconciliation_date?->format('Y-m-d'),
                'system_qris_sales' => (string) $r->system_qris_sales,
                'system_qris_debt_payments' => (string) $r->system_qris_debt_payments,
                'system_qris_refunds' => (string) $r->system_qris_refunds,
                'expected_net_qris' => (string) $r->expected_net_qris,
                'actual_settled_amount' => (string) $r->actual_settled_amount,
                'mdr_fee_amount' => (string) $r->mdr_fee_amount,
                'difference_amount' => (string) $r->difference_amount,
                'status' => $r->status,
                'notes' => $r->notes,
                'verifier_name' => $r->verifier?->name ?? 'Manajer',
                'verified_at' => $r->verified_at?->toIso8601String(),
            ])->values()->all();

        $damageLogs = StockMovement::query()
            ->with(['product.baseUnit', 'creator'])
            ->whereIn('movement_type', ['damage_out', 'opname_adjust'])
            ->where('qty_change', '<', 0)
            ->orderByDesc('created_at')
            ->limit(30)
            ->get()
            ->map(fn (StockMovement $m): array => [
                'id' => $m->id,
                'product_name' => $m->product?->name ?? 'Produk',
                'unit_code' => $m->product?->baseUnit?->code ?? 'pcs',
                'movement_type' => $m->movement_type,
                'qty_lost' => (string) BigDecimal::of((string) $m->qty_change)->abs()->stripTrailingZeros(),
                'unit_cost' => (string) $m->unit_cost,
                'loss_value' => (string) BigDecimal::of((string) $m->qty_change)->abs()->multipliedBy(BigDecimal::of((string) $m->unit_cost))->toScale(2, RoundingMode::HALF_UP),
                'notes' => $m->notes,
                'creator_name' => $m->creator?->name ?? 'Sistem',
                'created_at' => $m->created_at?->toIso8601String(),
                'created_at_wib' => $m->created_at?->copy()->setTimezone($timezone)->format('d/m/Y H:i:s')." {$tzAbbr}",
            ])->values()->all();

        $products = Product::query()
            ->with('baseUnit')
            ->where('is_active', true)
            ->orderBy('name')
            ->get()
            ->map(fn (Product $p): array => [
                'id' => $p->id,
                'sku' => $p->sku,
                'name' => $p->name,
                'stock_qty' => (string) $p->stock_qty,
                'avg_cost' => (string) $p->avg_cost,
                'unit_code' => $p->baseUnit?->code ?? 'pcs',
            ])->values()->all();

        $auditLogs = AuditLog::query()
            ->with(['actor', 'approver'])
            ->orderByDesc('created_at')
            ->limit(30)
            ->get()
            ->map(fn (AuditLog $a): array => [
                'id' => $a->id,
                'event_type' => $a->event_type,
                'actor_name' => $a->actor?->name ?? 'Sistem',
                'approver_name' => $a->approver?->name,
                'new_values' => $a->new_values,
                'created_at' => $a->created_at?->toIso8601String(),
                'created_at_wib' => $a->created_at?->copy()->setTimezone($timezone)->format('d/m/Y H:i:s')." {$tzAbbr}",
            ])->values()->all();

        $pendingDrawerLogs = CashDrawerLog::query()
            ->with('shift.user')
            ->where('type', 'cash_out')
            ->whereNull('approved_by')
            ->orderByDesc('created_at')
            ->limit(30)
            ->get()
            ->map(fn (CashDrawerLog $l): array => [
                'id' => $l->id,
                'cashier_shift_id' => $l->cashier_shift_id,
                'cashier_name' => $l->shift?->user?->name ?? 'Kasir',
                'shift_status' => $l->shift?->status ?? 'closed',
                'amount' => (string) $l->amount,
                'reason' => $l->reason,
                'created_at' => $l->created_at?->toIso8601String(),
                'created_at_wib' => $l->created_at?->copy()->setTimezone($timezone)->format('d/m/Y H:i:s')." {$tzAbbr}",
            ])->values()->all();

        $activeShift = $this->shiftService->getActiveShift($user);
        $payables = $this->reportService->buildPayablesSummary($user->store_id, $timezone);

        $paidPayables = StockReceipt::query()
            ->with('supplier')
            ->where('status', 'committed')
            ->where('payment_method', 'credit')
            ->where('payment_status', 'paid')
            ->orderByDesc('paid_at')
            ->limit(20)
            ->get()
            ->map(fn (StockReceipt $sr): array => [
                'id' => $sr->id,
                'receipt_number' => $sr->receipt_number,
                'supplier_invoice_no' => $sr->supplier_invoice_no,
                'supplier_name' => $sr->supplier?->name ?? 'Supplier Umum',
                'invoice_date' => $sr->invoice_date?->format('Y-m-d'),
                'arrived_date' => $sr->arrived_date?->format('Y-m-d'),
                'due_date' => $sr->due_date?->format('Y-m-d'),
                'total_amount' => (string) $sr->total_amount,
                'paid_amount' => (string) $sr->paid_amount,
                'paid_at_wib' => $sr->paid_at?->copy()->setTimezone($timezone)->format('d/m/Y H:i')." {$tzAbbr}",
            ])->values()->all();

        return Inertia::render('Finance/Index', [
            'report' => $report,
            'todayQris' => $todayQris,
            'payables' => $payables,
            'paidPayables' => $paidPayables,
            'entries' => $entries,
            'reconciliations' => $reconciliations,
            'damageLogs' => $damageLogs,
            'pendingDrawerLogs' => $pendingDrawerLogs,
            'products' => $products,
            'auditLogs' => $auditLogs,
            'hasOpenShift' => $activeShift !== null,
        ]);
    }

    public function payPayable(Request $request, StockReceipt $stockReceipt): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();

        if ((int) $stockReceipt->store_id !== (int) $user->store_id) {
            abort(404);
        }

        $validated = $request->validate([
            'amount' => ['required', 'numeric', 'gt:0'],
            'notes' => ['nullable', 'string', 'max:255'],
        ]);

        $statusLabel = DB::transaction(function () use ($stockReceipt, $validated, $user, $request): string {
            /** @var StockReceipt $locked */
            $locked = StockReceipt::query()
                ->where('store_id', $user->store_id)
                ->lockForUpdate()
                ->findOrFail($stockReceipt->id);

            if ($locked->payment_status === 'paid') {
                throw ValidationException::withMessages([
                    'amount' => 'Nota utang dagang ini sudah lunas.',
                ]);
            }

            $total = BigDecimal::of((string) $locked->total_amount)->toScale(2, RoundingMode::HALF_UP);
            $alreadyPaid = BigDecimal::of((string) ($locked->paid_amount ?? '0'))->toScale(2, RoundingMode::HALF_UP);
            $remaining = $total->minus($alreadyPaid)->toScale(2, RoundingMode::HALF_UP);
            $payNow = BigDecimal::of((string) $validated['amount'])->toScale(2, RoundingMode::HALF_UP);

            if ($payNow->compareTo($remaining) > 0) {
                throw ValidationException::withMessages([
                    'amount' => "Nominal pembayaran melebihi sisa utang dagang (Rp {$remaining}).",
                ]);
            }

            $newPaid = $alreadyPaid->plus($payNow)->toScale(2, RoundingMode::HALF_UP);
            $newStatus = $newPaid->compareTo($total) >= 0 ? 'paid' : 'partial';

            $noteSuffix = ! empty($validated['notes']) ? trim((string) $validated['notes']) : null;
            $updatedNotes = $locked->notes;
            if ($noteSuffix !== null) {
                $updatedNotes = trim(($updatedNotes ? $updatedNotes.' | ' : '').'Bayar utang: '.$noteSuffix);
            }

            $locked->update([
                'paid_amount' => (string) $newPaid,
                'payment_status' => $newStatus,
                'paid_at' => now(),
                'notes' => $updatedNotes,
            ]);

            AuditLog::record(
                storeId: $user->store_id,
                eventType: 'payable.paid',
                actorId: $user->id,
                auditableType: StockReceipt::class,
                auditableId: $locked->id,
                oldValues: [
                    'paid_amount' => (string) $alreadyPaid,
                    'payment_status' => $locked->getOriginal('payment_status'),
                ],
                newValues: [
                    'receipt_number' => $locked->receipt_number,
                    'amount_paid_now' => (string) $payNow,
                    'paid_amount' => (string) $newPaid,
                    'payment_status' => $newStatus,
                    'notes' => $noteSuffix,
                ],
                ipAddress: $request->ip(),
            );

            return $newStatus === 'paid'
                ? "Utang dagang {$locked->receipt_number} berhasil dilunasi."
                : "Cicilan utang dagang {$locked->receipt_number} berhasil dicatat.";
        });

        return back()->with('success', $statusLabel);
    }

    public function approveDrawerLog(Request $request, CashDrawerLog $cashDrawerLog): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();

        $this->shiftService->approveDrawerLog($user, $cashDrawerLog, $request->ip());

        return back()->with('success', 'Pengajuan Kas Keluar laci disetujui & saldo shift diperbarui.');
    }

    public function storeEntry(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'entry_type' => ['required', 'in:expense,other_income'],
            'category' => ['required', 'string', 'max:60'],
            'amount' => ['required', 'numeric', 'gt:0'],
            'payment_source' => ['required', 'in:store_bank_or_safe,cashier_drawer'],
            'entry_date' => ['required', 'date'],
            'description' => ['required', 'string', 'max:500'],
        ]);

        /** @var User $user */
        $user = $request->user();

        DB::transaction(function () use ($user, $validated, $request): void {
            $drawerLogId = null;

            if ($validated['payment_source'] === 'cashier_drawer') {
                $activeShift = $this->shiftService->getActiveShift($user);
                if ($activeShift === null) {
                    throw ValidationException::withMessages([
                        'payment_source' => 'Tidak ada shift kasir aktif untuk sumber dana Laci Kasir. Buka shift atau pilih Kas/Bank Toko.',
                    ]);
                }

                $drawerLog = $this->shiftService->addDrawerLog(
                    user: $user,
                    shift: $activeShift,
                    type: $validated['entry_type'] === 'expense' ? 'cash_out' : 'cash_in',
                    amount: (string) $validated['amount'],
                    reason: "[Keuangan] {$validated['category']}: {$validated['description']}",
                    ipAddress: $request->ip(),
                );
                $drawerLogId = $drawerLog->id;
            }

            $entry = FinancialEntry::query()->create([
                'store_id' => $user->store_id,
                'entry_type' => $validated['entry_type'],
                'category' => $validated['category'],
                'amount' => (string) BigDecimal::of((string) $validated['amount'])->toScale(2, RoundingMode::HALF_UP),
                'payment_source' => $validated['payment_source'],
                'cash_drawer_log_id' => $drawerLogId,
                'entry_date' => $validated['entry_date'],
                'description' => trim($validated['description']),
                'created_by' => $user->id,
            ]);

            AuditLog::record(
                storeId: $user->store_id,
                eventType: 'finance.entry_created',
                actorId: $user->id,
                auditableType: 'financial_entry',
                auditableId: $entry->id,
                newValues: [
                    'entry_type' => $entry->entry_type,
                    'category' => $entry->category,
                    'amount' => (string) $entry->amount,
                    'payment_source' => $entry->payment_source,
                ],
                ipAddress: $request->ip(),
            );
        });

        return back()->with('success', 'Catatan keuangan operasional berhasil disimpan.');
    }

    public function recordDamage(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'product_id' => ['required', 'integer'],
            'qty' => ['required', 'numeric', 'gt:0'],
            'notes' => ['required', 'string', 'max:300'],
        ]);

        /** @var User $user */
        $user = $request->user();

        DB::transaction(function () use ($user, $validated, $request): void {
            $product = Product::query()
                ->where('store_id', $user->store_id)
                ->where('id', (int) $validated['product_id'])
                ->lockForUpdate()
                ->firstOrFail();

            $qty = BigDecimal::of((string) $validated['qty'])->toScale(4, RoundingMode::HALF_UP);
            $oldStock = BigDecimal::of((string) $product->stock_qty)->toScale(4, RoundingMode::HALF_UP);
            $newStock = $oldStock->minus($qty)->toScale(4, RoundingMode::HALF_UP);

            if ($newStock->isNegative() && ! $product->allow_negative_stock) {
                throw ValidationException::withMessages([
                    'qty' => "Jumlah rusak melebihi stok tersedia ({$oldStock->stripTrailingZeros()}).",
                ]);
            }

            $unitCost = BigDecimal::of((string) $product->avg_cost)->toScale(4, RoundingMode::HALF_UP);
            if ($unitCost->isZero()) {
                $unitCost = BigDecimal::of((string) $product->last_buy_cost)->toScale(4, RoundingMode::HALF_UP);
            }

            $product->update(['stock_qty' => (string) $newStock]);

            $movement = StockMovement::query()->create([
                'store_id' => $user->store_id,
                'product_id' => $product->id,
                'movement_type' => 'damage_out',
                'reference_type' => 'manual_damage',
                'reference_id' => $product->id,
                'qty_change' => (string) $qty->negated()->toScale(4, RoundingMode::HALF_UP),
                'balance_before' => (string) $oldStock,
                'balance_after' => (string) $newStock,
                'unit_cost' => (string) $unitCost,
                'notes' => trim($validated['notes']),
                'created_by' => $user->id,
                'created_at' => now(),
            ]);

            AuditLog::record(
                storeId: $user->store_id,
                eventType: 'inventory.damage_writeoff',
                actorId: $user->id,
                auditableType: 'stock_movement',
                auditableId: $movement->id,
                newValues: [
                    'product_name' => $product->name,
                    'qty_lost' => (string) $qty,
                    'unit_cost' => (string) $unitCost,
                    'notes' => $movement->notes,
                ],
                ipAddress: $request->ip(),
            );
        });

        return back()->with('success', 'Kerugian stok rusak berhasil dicatat dan stok diperbarui.');
    }

    public function dailyQrisSummary(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'date' => ['required', 'date'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $timezone = $user->store?->timezone ?? 'Asia/Jakarta';

        return response()->json(
            $this->reportService->getDailyQrisSystemSummary($user->store_id, $validated['date'], $timezone)
        );
    }

    public function storeQrisReconciliation(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'reconciliation_date' => ['required', 'date'],
            'actual_settled_amount' => ['required', 'numeric', 'min:0'],
            'mdr_fee_amount' => ['nullable', 'numeric', 'min:0'],
            'record_mdr_as_expense' => ['boolean'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $timezone = $user->store?->timezone ?? 'Asia/Jakarta';
        $date = $validated['reconciliation_date'];

        $sys = $this->reportService->getDailyQrisSystemSummary($user->store_id, $date, $timezone);

        $expectedNet = BigDecimal::of($sys['expected_net_qris'])->toScale(2, RoundingMode::HALF_UP);
        $actualSettled = BigDecimal::of((string) $validated['actual_settled_amount'])->toScale(2, RoundingMode::HALF_UP);
        $mdrFee = BigDecimal::of((string) ($validated['mdr_fee_amount'] ?? '0'))->toScale(2, RoundingMode::HALF_UP);

        // schema.md §3.5.25: difference = (actual_settled_amount + mdr_fee_amount) - expected_net_qris
        $difference = $actualSettled->plus($mdrFee)->minus($expectedNet)->toScale(2, RoundingMode::HALF_UP);
        $status = $difference->isZero() ? 'matched' : 'discrepancy';

        DB::transaction(function () use ($user, $date, $sys, $expectedNet, $actualSettled, $mdrFee, $difference, $status, $validated, $request): void {
            $recon = QrisReconciliation::query()->create([
                'store_id' => $user->store_id,
                'reconciliation_date' => $date,
                'system_qris_sales' => $sys['system_qris_sales'],
                'system_qris_debt_payments' => $sys['system_qris_debt_payments'],
                'system_qris_refunds' => $sys['system_qris_refunds'],
                'expected_net_qris' => (string) $expectedNet,
                'actual_settled_amount' => (string) $actualSettled,
                'mdr_fee_amount' => (string) $mdrFee,
                'difference_amount' => (string) $difference,
                'status' => $status,
                'notes' => isset($validated['notes']) && trim((string) $validated['notes']) !== ''
                    ? trim((string) $validated['notes'])
                    : null,
                'verified_by' => $user->id,
                'verified_at' => now(),
            ]);

            // Optionally auto-book QRIS MDR fee into operational expenses
            if (! empty($validated['record_mdr_as_expense']) && $mdrFee->isPositive()) {
                FinancialEntry::query()->create([
                    'store_id' => $user->store_id,
                    'entry_type' => 'expense',
                    'category' => 'biaya_mdr_qris',
                    'amount' => (string) $mdrFee,
                    'payment_source' => 'store_bank_or_safe',
                    'entry_date' => $date,
                    'description' => "Potongan MDR QRIS rekonsiliasi tanggal {$date}",
                    'created_by' => $user->id,
                ]);
            }

            AuditLog::record(
                storeId: $user->store_id,
                eventType: $status === 'matched' ? 'qris.matched' : 'qris.discrepancy',
                actorId: $user->id,
                auditableType: 'qris_reconciliation',
                auditableId: $recon->id,
                newValues: [
                    'reconciliation_date' => $date,
                    'expected_net_qris' => (string) $expectedNet,
                    'actual_settled_amount' => (string) $actualSettled,
                    'mdr_fee_amount' => (string) $mdrFee,
                    'difference_amount' => (string) $difference,
                    'status' => $status,
                ],
                ipAddress: $request->ip(),
            );
        });

        $msg = $status === 'matched'
            ? "Rekonsiliasi QRIS {$date} KLOP (Rp 0 selisih)."
            : "Rekonsiliasi QRIS {$date} tercatat dengan SELISIH Rp {$difference}.";

        return back()->with($status === 'matched' ? 'success' : 'error', $msg);
    }
}
