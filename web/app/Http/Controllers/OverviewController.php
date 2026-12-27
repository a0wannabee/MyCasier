<?php

namespace App\Http\Controllers;

use App\Actions\Finance\FinanceReportService;
use App\Models\CashierShift;
use App\Models\Customer;
use App\Models\Permission;
use App\Models\Product;
use App\Models\Role;
use App\Models\Store;
use App\Models\StoreSetting;
use App\Models\User;
use App\Services\RustEngineClient;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Inertia\Inertia;
use Inertia\Response;

class OverviewController extends Controller
{
    /** @var array<int, string> */
    private const DOMAIN_TABLES = [
        'stores',
        'roles',
        'permissions',
        'role_permissions',
        'users',
        'store_settings',
        'categories',
        'units',
        'products',
        'product_units',
        'suppliers',
        'product_aliases',
        'stock_receipts',
        'stock_receipt_items',
        'stock_movements',
        'customers',
        'cashier_shifts',
        'cash_drawer_logs',
        'transactions',
        'transaction_items',
        'transaction_returns',
        'transaction_return_items',
        'customer_debts',
        'debt_payments',
        'qris_reconciliations',
        'financial_entries',
        'audit_logs',
    ];

    public function index(
        Request $request,
        RustEngineClient $rustEngine,
        FinanceReportService $financeService,
    ): Response|RedirectResponse {
        /** @var User|null $user */
        $user = $request->user();
        if (! $user?->hasPermission('finance.view_dashboard')) {
            return redirect()->route('pos');
        }

        $installedDomainTables = collect(self::DOMAIN_TABLES)
            ->filter(fn (string $table): bool => Schema::hasTable($table))
            ->count();

        $storeId = $user->store_id;
        $timezone = $user->store?->timezone ?? 'Asia/Jakarta';
        $now = CarbonImmutable::now($timezone);

        $period = (string) $request->query('period', 'month');
        if (! in_array($period, ['today', '7d', 'month', '30d'], true)) {
            $period = 'month';
        }

        [$startAt, $endAt, $prevStartAt, $prevEndAt, $periodLabel] = match ($period) {
            'today' => [
                $now->startOfDay(),
                $now->endOfDay(),
                $now->subDay()->startOfDay(),
                $now->subDay()->endOfDay(),
                'Hari Ini ('.$now->format('d M Y').')',
            ],
            '7d' => [
                $now->subDays(6)->startOfDay(),
                $now->endOfDay(),
                $now->subDays(13)->startOfDay(),
                $now->subDays(7)->endOfDay(),
                '7 Hari Terakhir',
            ],
            '30d' => [
                $now->subDays(29)->startOfDay(),
                $now->endOfDay(),
                $now->subDays(59)->startOfDay(),
                $now->subDays(30)->endOfDay(),
                '30 Hari Terakhir',
            ],
            default => [
                $now->startOfMonth(),
                $now->endOfDay(),
                $now->subMonthNoOverflow()->startOfMonth(),
                $now->subMonthNoOverflow()->endOfMonth(),
                'Bulan Ini ('.$now->format('M Y').')',
            ],
        };

        $startDate = $startAt->format('Y-m-d');
        $endDate = $endAt->format('Y-m-d');
        $report = $financeService->buildPeriodReport($storeId, $startDate, $endDate, $timezone);
        $prevReport = $financeService->buildPeriodReport(
            $storeId,
            $prevStartAt->format('Y-m-d'),
            $prevEndAt->format('Y-m-d'),
            $timezone,
        );

        $customersCount = Customer::query()->where('store_id', $storeId)->count();
        $activeDebtTotal = (float) Customer::query()->where('store_id', $storeId)->sum('current_debt_balance');
        $productsCount = Product::query()->where('store_id', $storeId)->where('is_active', true)->count();
        $lowStockCount = Product::query()
            ->where('store_id', $storeId)
            ->where('is_active', true)
            ->whereColumn('stock_qty', '<=', 'min_stock_qty')
            ->count();
        $openShiftsCount = CashierShift::query()
            ->where('store_id', $storeId)
            ->where('status', 'open')
            ->count();

        $payables = $financeService->buildPayablesSummary($storeId, $timezone);

        $aiSetting = StoreSetting::query()
            ->where('store_id', $storeId)
            ->where('namespace', 'ai_vision')
            ->value('payload') ?? [];
        $aiModel = (string) ($aiSetting['model'] ?? 'gemini-3.5-flash-lite');
        if (in_array($aiModel, ['', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'], true)) {
            $aiModel = 'gemini-3.5-flash-lite';
        }

        return Inertia::render('Overview', [
            'systemStatus' => [
                'databaseDriver' => DB::getDriverName(),
                'domainTablesCount' => $installedDomainTables,
                'domainTablesExpected' => count(self::DOMAIN_TABLES),
                'storesCount' => Store::query()->count(),
                'rolesCount' => Role::query()->count(),
                'permissionsCount' => Permission::query()->count(),
                'usersCount' => User::query()->where('store_id', $storeId)->count(),
                'unitsCount' => DB::table('units')->where('store_id', $storeId)->count(),
                'categoriesCount' => DB::table('categories')->where('store_id', $storeId)->count(),
                'cacheDriver' => config('cache.default'),
                'sessionDriver' => config('session.driver'),
                'queueDriver' => config('queue.default'),
                'rustEngine' => $rustEngine->health(),
            ],
            'liveMetrics' => [
                'period' => $period,
                'period_label' => $periodLabel,
                'start_date' => $startDate,
                'end_date' => $endDate,
                'pnl' => $report['pnl'],
                'prev_net_revenue' => $prevReport['pnl']['net_revenue'],
                'prev_tx_count' => $prevReport['alerts']['completed_tx_count'],
                'cash_flow' => $report['cash_flow'],
                'alerts' => $report['alerts'],
                'daily_series' => $report['daily_series'],
                'customers_count' => $customersCount,
                'active_debt_total' => $activeDebtTotal,
                'products_count' => $productsCount,
                'low_stock_count' => $lowStockCount,
                'open_shifts_count' => $openShiftsCount,
                'payables' => $payables,
                'ai_model' => $aiModel,
                'ai_ready' => ! empty($aiSetting['api_key_encrypted']),
            ],
        ]);
    }

    public function rustHealth(RustEngineClient $rustEngine): JsonResponse
    {
        return response()->json($rustEngine->health());
    }
}
