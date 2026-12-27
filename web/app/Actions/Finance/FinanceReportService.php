<?php

namespace App\Actions\Finance;

use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

class FinanceReportService
{
    /**
     * Exact Profit & Loss, Stock Loss, & Real Cash Flow report per schema.md §5.1–§5.5.
     *
     * @return array<string, mixed>
     */
    public function buildPeriodReport(int $storeId, string $startDate, string $endDate, string $timezone = 'Asia/Jakarta'): array
    {
        $startAt = CarbonImmutable::parse($startDate, $timezone)->startOfDay()->utc();
        $endAt = CarbonImmutable::parse($endDate, $timezone)->endOfDay()->utc();

        // 1. Completed Sales in period (transacted_at)
        $completedTx = DB::table('transactions')
            ->where('store_id', $storeId)
            ->where('status', 'completed')
            ->whereBetween('transacted_at', [$startAt, $endAt])
            ->select([
                'grand_total',
                'tax_amount',
                'total_cogs_snapshot',
                'paid_cash',
                'paid_qris',
                'debt_amount',
                'has_unverified_cost',
                'transacted_at',
            ])
            ->get();

        $grossRevenue = BigDecimal::zero()->toScale(2);
        $taxCollected = BigDecimal::zero()->toScale(2);
        $grossCogs = BigDecimal::zero()->toScale(2);
        $cashSales = BigDecimal::zero()->toScale(2);
        $qrisSales = BigDecimal::zero()->toScale(2);
        $debtSales = BigDecimal::zero()->toScale(2);
        $unverifiedTxCount = 0;
        $unverifiedRevenue = BigDecimal::zero()->toScale(2);

        /** @var array<string, array{date: string, revenue: BigDecimal, cogs: BigDecimal, tx_count: int}> $dailyMap */
        $dailyMap = [];

        foreach ($completedTx as $tx) {
            $gt = BigDecimal::of((string) $tx->grand_total);
            $tax = BigDecimal::of((string) $tx->tax_amount);
            $revExTax = $gt->minus($tax);
            $cogs = BigDecimal::of((string) $tx->total_cogs_snapshot);

            $grossRevenue = $grossRevenue->plus($revExTax);
            $taxCollected = $taxCollected->plus($tax);
            $grossCogs = $grossCogs->plus($cogs);
            $cashSales = $cashSales->plus(BigDecimal::of((string) $tx->paid_cash));
            $qrisSales = $qrisSales->plus(BigDecimal::of((string) $tx->paid_qris));
            $debtSales = $debtSales->plus(BigDecimal::of((string) $tx->debt_amount));

            if ((bool) $tx->has_unverified_cost) {
                $unverifiedTxCount++;
                $unverifiedRevenue = $unverifiedRevenue->plus($revExTax);
            }

            $dayKey = CarbonImmutable::parse((string) $tx->transacted_at)->setTimezone($timezone)->format('Y-m-d');
            if (! isset($dailyMap[$dayKey])) {
                $dailyMap[$dayKey] = [
                    'date' => $dayKey,
                    'revenue' => BigDecimal::zero()->toScale(2),
                    'cogs' => BigDecimal::zero()->toScale(2),
                    'tx_count' => 0,
                ];
            }
            $dailyMap[$dayKey]['revenue'] = $dailyMap[$dayKey]['revenue']->plus($revExTax);
            $dailyMap[$dayKey]['cogs'] = $dailyMap[$dayKey]['cogs']->plus($cogs);
            $dailyMap[$dayKey]['tx_count']++;
        }

        // 2. Returns in period (recognized on returned_at — schema.md §5.2 & §5.4)
        $returns = DB::table('transaction_returns')
            ->where('store_id', $storeId)
            ->whereBetween('returned_at', [$startAt, $endAt])
            ->select([
                'total_refund_amount',
                'tax_refunded',
                'refund_cash',
                'refund_qris',
                'debt_reduction_amount',
                'total_cogs_reversed',
            ])
            ->get();

        $returnRevenueDeduction = BigDecimal::zero()->toScale(2);
        $taxRefunded = BigDecimal::zero()->toScale(2);
        $cogsReversed = BigDecimal::zero()->toScale(2);
        $cashAndQrisRefunds = BigDecimal::zero()->toScale(2);

        foreach ($returns as $ret) {
            $totRef = BigDecimal::of((string) $ret->total_refund_amount);
            $tRef = BigDecimal::of((string) $ret->tax_refunded);
            // §5.2: deduct tax_refunded so Net Revenue is not over-deducted when tax is active
            $returnRevenueDeduction = $returnRevenueDeduction->plus($totRef->minus($tRef));
            $taxRefunded = $taxRefunded->plus($tRef);
            $cogsReversed = $cogsReversed->plus(BigDecimal::of((string) $ret->total_cogs_reversed));
            $cashAndQrisRefunds = $cashAndQrisRefunds
                ->plus(BigDecimal::of((string) $ret->refund_cash))
                ->plus(BigDecimal::of((string) $ret->refund_qris));
        }

        // 3 & 4. Net Revenue, Net COGS, Gross Profit
        $netRevenue = $grossRevenue->minus($returnRevenueDeduction)->toScale(2, RoundingMode::HALF_UP);
        $netCogs = $grossCogs->minus($cogsReversed)->toScale(2, RoundingMode::HALF_UP);
        $grossProfit = $netRevenue->minus($netCogs)->toScale(2, RoundingMode::HALF_UP);

        $grossMarginPct = $netRevenue->isPositive()
            ? (float) $grossProfit->multipliedBy(100)->dividedBy($netRevenue, 2, RoundingMode::HALF_UP)->__toString()
            : 0.0;

        // 5. Stock Damage Loss (§5.5: damage_out & negative opname_adjust — zero double-count!)
        $lossMovements = DB::table('stock_movements')
            ->where('store_id', $storeId)
            ->whereIn('movement_type', ['damage_out', 'opname_adjust'])
            ->where('qty_change', '<', 0)
            ->whereBetween('created_at', [$startAt, $endAt])
            ->select(['qty_change', 'unit_cost'])
            ->get();

        $stockDamageLoss = BigDecimal::zero()->toScale(2);
        foreach ($lossMovements as $mov) {
            $absQty = BigDecimal::of((string) $mov->qty_change)->abs();
            $unitCost = BigDecimal::of((string) $mov->unit_cost);
            $stockDamageLoss = $stockDamageLoss->plus(
                $absQty->multipliedBy($unitCost)->toScale(2, RoundingMode::HALF_UP)
            );
        }

        // 6. Operational Expenses & Other Income (financial_entries)
        $entries = DB::table('financial_entries')
            ->where('store_id', $storeId)
            ->whereDate('entry_date', '>=', $startDate)
            ->whereDate('entry_date', '<=', $endDate)
            ->select(['entry_type', 'amount'])
            ->get();

        $totalExpenses = BigDecimal::zero()->toScale(2);
        $totalOtherIncome = BigDecimal::zero()->toScale(2);
        foreach ($entries as $entry) {
            $amt = BigDecimal::of((string) $entry->amount);
            if ($entry->entry_type === 'expense') {
                $totalExpenses = $totalExpenses->plus($amt);
            } elseif ($entry->entry_type === 'other_income') {
                $totalOtherIncome = $totalOtherIncome->plus($amt);
            }
        }

        // 7. Net Profit (§5.5)
        $netProfit = $grossProfit
            ->plus($totalOtherIncome)
            ->minus($totalExpenses)
            ->minus($stockDamageLoss)
            ->toScale(2, RoundingMode::HALF_UP);

        // 8. Real Cash Flow (Arus Kas Riil)
        $debtPaymentRows = DB::table('debt_payments')
            ->where('store_id', $storeId)
            ->whereBetween('paid_at', [$startAt, $endAt])
            ->pluck('amount');

        $debtPaymentsCollected = BigDecimal::zero()->toScale(2);
        foreach ($debtPaymentRows as $amt) {
            $debtPaymentsCollected = $debtPaymentsCollected->plus(BigDecimal::of((string) $amt));
        }

        $stockPurchasesRows = DB::table('stock_receipts')
            ->where('store_id', $storeId)
            ->where('status', 'committed')
            ->where('paid_amount', '>', 0)
            ->whereRaw('COALESCE(paid_at, committed_at) BETWEEN ? AND ?', [
                $startAt->toDateTimeString(),
                $endAt->toDateTimeString(),
            ])
            ->pluck('paid_amount');

        $stockPurchasesTotal = BigDecimal::zero()->toScale(2);
        foreach ($stockPurchasesRows as $amt) {
            $stockPurchasesTotal = $stockPurchasesTotal->plus(BigDecimal::of((string) $amt));
        }

        $cashInflow = $cashSales
            ->plus($qrisSales)
            ->plus($debtPaymentsCollected)
            ->plus($totalOtherIncome)
            ->toScale(2, RoundingMode::HALF_UP);

        $cashOutflowBeforeStock = $cashAndQrisRefunds
            ->plus($totalExpenses)
            ->toScale(2, RoundingMode::HALF_UP);

        $cashOutflow = $cashOutflowBeforeStock
            ->plus($stockPurchasesTotal)
            ->toScale(2, RoundingMode::HALF_UP);

        $netCashFlowBeforeStock = $cashInflow->minus($cashOutflowBeforeStock)->toScale(2, RoundingMode::HALF_UP);
        $netOperatingCashFlow = $cashInflow->minus($cashOutflow)->toScale(2, RoundingMode::HALF_UP);

        // Inventory Asset Value (current snapshot)
        $inventoryProducts = DB::table('products')
            ->where('store_id', $storeId)
            ->where('is_active', true)
            ->where('stock_qty', '>', 0)
            ->select(['stock_qty', 'avg_cost'])
            ->get();

        $inventoryAssetValue = BigDecimal::zero()->toScale(2);
        foreach ($inventoryProducts as $prod) {
            $inventoryAssetValue = $inventoryAssetValue->plus(
                BigDecimal::of((string) $prod->stock_qty)
                    ->multipliedBy(BigDecimal::of((string) $prod->avg_cost))
                    ->toScale(2, RoundingMode::HALF_UP)
            );
        }

        ksort($dailyMap);
        $dailySeries = array_values(array_map(fn (array $d): array => [
            'date' => $d['date'],
            'revenue' => (float) $d['revenue']->toScale(2, RoundingMode::HALF_UP)->__toString(),
            'gross_profit' => (float) $d['revenue']->minus($d['cogs'])->toScale(2, RoundingMode::HALF_UP)->__toString(),
            'tx_count' => $d['tx_count'],
        ], $dailyMap));

        return [
            'period' => [
                'start_date' => $startDate,
                'end_date' => $endDate,
                'timezone' => $timezone,
            ],
            'pnl' => [
                'gross_revenue' => (string) $grossRevenue->toScale(2, RoundingMode::HALF_UP),
                'return_revenue_deduction' => (string) $returnRevenueDeduction->toScale(2, RoundingMode::HALF_UP),
                'net_revenue' => (string) $netRevenue,
                'tax_collected' => (string) $taxCollected->toScale(2, RoundingMode::HALF_UP),
                'tax_refunded' => (string) $taxRefunded->toScale(2, RoundingMode::HALF_UP),
                'gross_cogs' => (string) $grossCogs->toScale(2, RoundingMode::HALF_UP),
                'cogs_reversed' => (string) $cogsReversed->toScale(2, RoundingMode::HALF_UP),
                'net_cogs' => (string) $netCogs,
                'gross_profit' => (string) $grossProfit,
                'gross_margin_pct' => $grossMarginPct,
                'other_income' => (string) $totalOtherIncome->toScale(2, RoundingMode::HALF_UP),
                'expenses' => (string) $totalExpenses->toScale(2, RoundingMode::HALF_UP),
                'stock_damage_loss' => (string) $stockDamageLoss->toScale(2, RoundingMode::HALF_UP),
                'net_profit' => (string) $netProfit,
            ],
            'cash_flow' => [
                'cash_sales' => (string) $cashSales->toScale(2, RoundingMode::HALF_UP),
                'qris_sales' => (string) $qrisSales->toScale(2, RoundingMode::HALF_UP),
                'debt_sales' => (string) $debtSales->toScale(2, RoundingMode::HALF_UP),
                'debt_payments_collected' => (string) $debtPaymentsCollected->toScale(2, RoundingMode::HALF_UP),
                'cash_and_qris_refunds' => (string) $cashAndQrisRefunds->toScale(2, RoundingMode::HALF_UP),
                'stock_purchases_total' => (string) $stockPurchasesTotal->toScale(2, RoundingMode::HALF_UP),
                'cash_inflow' => (string) $cashInflow,
                'cash_outflow_before_stock' => (string) $cashOutflowBeforeStock,
                'cash_outflow' => (string) $cashOutflow,
                'net_cash_flow_before_stock' => (string) $netCashFlowBeforeStock,
                'net_operating_cash_flow' => (string) $netOperatingCashFlow,
            ],
            'alerts' => [
                'completed_tx_count' => $completedTx->count(),
                'returns_count' => $returns->count(),
                'unverified_cost_tx_count' => $unverifiedTxCount,
                'unverified_cost_revenue' => (string) $unverifiedRevenue->toScale(2, RoundingMode::HALF_UP),
                'inventory_asset_value' => (string) $inventoryAssetValue->toScale(2, RoundingMode::HALF_UP),
            ],
            'daily_series' => $dailySeries,
        ];
    }

    /**
     * Computes expected Static QRIS system balance for a single store-timezone date.
     *
     * @return array<string, string>
     */
    public function getDailyQrisSystemSummary(int $storeId, string $date, string $timezone = 'Asia/Jakarta'): array
    {
        $startAt = CarbonImmutable::parse($date, $timezone)->startOfDay()->utc();
        $endAt = CarbonImmutable::parse($date, $timezone)->endOfDay()->utc();

        $salesRows = DB::table('transactions')
            ->where('store_id', $storeId)
            ->where('status', 'completed')
            ->whereBetween('transacted_at', [$startAt, $endAt])
            ->pluck('paid_qris');

        $systemQrisSales = BigDecimal::zero()->toScale(2);
        foreach ($salesRows as $amt) {
            $systemQrisSales = $systemQrisSales->plus(BigDecimal::of((string) $amt));
        }

        $debtRows = DB::table('debt_payments')
            ->where('store_id', $storeId)
            ->where('payment_method', 'qris_static')
            ->whereBetween('paid_at', [$startAt, $endAt])
            ->pluck('amount');

        $systemQrisDebt = BigDecimal::zero()->toScale(2);
        foreach ($debtRows as $amt) {
            $systemQrisDebt = $systemQrisDebt->plus(BigDecimal::of((string) $amt));
        }

        $refundRows = DB::table('transaction_returns')
            ->where('store_id', $storeId)
            ->whereBetween('returned_at', [$startAt, $endAt])
            ->pluck('refund_qris');

        $systemQrisRefunds = BigDecimal::zero()->toScale(2);
        foreach ($refundRows as $amt) {
            $systemQrisRefunds = $systemQrisRefunds->plus(BigDecimal::of((string) $amt));
        }

        $expectedNet = $systemQrisSales
            ->plus($systemQrisDebt)
            ->minus($systemQrisRefunds)
            ->toScale(2, RoundingMode::HALF_UP);

        return [
            'reconciliation_date' => $date,
            'system_qris_sales' => (string) $systemQrisSales->toScale(2, RoundingMode::HALF_UP),
            'system_qris_debt_payments' => (string) $systemQrisDebt->toScale(2, RoundingMode::HALF_UP),
            'system_qris_refunds' => (string) $systemQrisRefunds->toScale(2, RoundingMode::HALF_UP),
            'expected_net_qris' => (string) $expectedNet,
        ];
    }

    /**
     * Build live Accounts Payable (Utang Dagang Supplier) summary & upcoming due dates.
     *
     * @return array{
     *     total_unpaid: float,
     *     unpaid_count: int,
     *     overdue_count: int,
     *     overdue_total: float,
     *     next_due_date: ?string,
     *     next_due_supplier: ?string,
     *     upcoming: array<int, array<string, mixed>>
     * }
     */
    public function buildPayablesSummary(int $storeId, string $timezone = 'Asia/Jakarta'): array
    {
        $today = CarbonImmutable::now($timezone)->startOfDay();

        $rows = DB::table('stock_receipts as sr')
            ->leftJoin('suppliers as s', 's.id', '=', 'sr.supplier_id')
            ->where('sr.store_id', $storeId)
            ->where('sr.status', 'committed')
            ->whereIn('sr.payment_status', ['unpaid', 'partial'])
            ->select([
                'sr.id',
                'sr.receipt_number',
                'sr.supplier_invoice_no',
                'sr.invoice_date',
                'sr.arrived_date',
                'sr.due_date',
                'sr.total_amount',
                'sr.paid_amount',
                'sr.payment_status',
                's.name as supplier_name',
                's.pic_name as supplier_pic',
                's.phone as supplier_phone',
            ])
            ->orderByRaw('CASE WHEN sr.due_date IS NULL THEN 1 ELSE 0 END ASC')
            ->orderBy('sr.due_date')
            ->orderBy('sr.id')
            ->get();

        $totalUnpaid = BigDecimal::zero()->toScale(2);
        $overdueTotal = BigDecimal::zero()->toScale(2);
        $overdueCount = 0;
        $upcoming = [];

        foreach ($rows as $row) {
            $total = BigDecimal::of((string) $row->total_amount)->toScale(2, RoundingMode::HALF_UP);
            $paid = BigDecimal::of((string) ($row->paid_amount ?? '0'))->toScale(2, RoundingMode::HALF_UP);
            $remaining = $total->minus($paid)->toScale(2, RoundingMode::HALF_UP);

            if ($remaining->compareTo(BigDecimal::zero()) <= 0) {
                continue;
            }

            $totalUnpaid = $totalUnpaid->plus($remaining);

            $dueStr = $row->due_date ? (string) $row->due_date : null;
            $daysUntilDue = null;
            $isOverdue = false;

            if ($dueStr !== null) {
                $dueCarbon = CarbonImmutable::parse($dueStr, $timezone)->startOfDay();
                $daysUntilDue = (int) $today->diffInDays($dueCarbon, false);
                $isOverdue = $daysUntilDue < 0;
                if ($isOverdue) {
                    $overdueCount++;
                    $overdueTotal = $overdueTotal->plus($remaining);
                }
            }

            $upcoming[] = [
                'id' => (int) $row->id,
                'receipt_number' => (string) $row->receipt_number,
                'supplier_invoice_no' => $row->supplier_invoice_no ? (string) $row->supplier_invoice_no : null,
                'supplier_name' => $row->supplier_name ? (string) $row->supplier_name : 'Supplier Umum',
                'supplier_pic' => $row->supplier_pic ? (string) $row->supplier_pic : null,
                'supplier_phone' => $row->supplier_phone ? (string) $row->supplier_phone : null,
                'invoice_date' => $row->invoice_date ? (string) $row->invoice_date : null,
                'arrived_date' => $row->arrived_date ? (string) $row->arrived_date : null,
                'due_date' => $dueStr,
                'total_amount' => (string) $total,
                'paid_amount' => (string) $paid,
                'remaining_amount' => (string) $remaining,
                'payment_status' => (string) $row->payment_status,
                'is_overdue' => $isOverdue,
                'days_until_due' => $daysUntilDue,
            ];
        }

        $firstWithDue = collect($upcoming)->first(fn (array $item): bool => $item['due_date'] !== null);

        return [
            'total_unpaid' => (float) $totalUnpaid->__toString(),
            'unpaid_count' => count($upcoming),
            'overdue_count' => $overdueCount,
            'overdue_total' => (float) $overdueTotal->__toString(),
            'next_due_date' => $firstWithDue['due_date'] ?? null,
            'next_due_supplier' => $firstWithDue['supplier_name'] ?? null,
            'upcoming' => $upcoming,
        ];
    }
}
