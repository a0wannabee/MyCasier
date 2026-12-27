import { AppShell } from '@/Layouts/AppShell';
import { cn, formatDateTimeWib, formatRupiah } from '@/lib/utils';
import type { PayableSummary } from '@/types';
import { Head, router, useForm } from '@inertiajs/react';
import {
    AlertTriangle,
    ArrowDownRight,
    ArrowUpRight,
    BarChart3,
    CalendarClock,
    CheckCircle2,
    MessageCircle,
    PackageX,
    QrCode,
    Receipt,
    ShieldAlert,
    TrendingUp,
    Wallet,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';

interface FinancePageProps {
    report: {
        period: { start_date: string; end_date: string; timezone: string };
        pnl: {
            gross_revenue: string;
            return_revenue_deduction: string;
            net_revenue: string;
            tax_collected: string;
            tax_refunded: string;
            gross_cogs: string;
            cogs_reversed: string;
            net_cogs: string;
            gross_profit: string;
            gross_margin_pct: number;
            other_income: string;
            expenses: string;
            stock_damage_loss: string;
            net_profit: string;
        };
        cash_flow: {
            cash_sales: string;
            qris_sales: string;
            debt_sales: string;
            debt_payments_collected: string;
            cash_and_qris_refunds: string;
            stock_purchases_total: string;
            cash_inflow: string;
            cash_outflow_before_stock: string;
            cash_outflow: string;
            net_cash_flow_before_stock: string;
            net_operating_cash_flow: string;
        };
        alerts: {
            completed_tx_count: number;
            returns_count: number;
            unverified_cost_tx_count: number;
            unverified_cost_revenue: string;
            inventory_asset_value: string;
        };
        daily_series: Array<{
            date: string;
            revenue: number;
            gross_profit: number;
            tx_count: number;
        }>;
    };
    todayQris: {
        reconciliation_date: string;
        system_qris_sales: string;
        system_qris_debt_payments: string;
        system_qris_refunds: string;
        expected_net_qris: string;
    };
    payables?: PayableSummary;
    paidPayables?: Array<{
        id: number;
        receipt_number: string;
        supplier_invoice_no: string | null;
        supplier_name: string;
        invoice_date: string | null;
        arrived_date: string | null;
        due_date: string | null;
        total_amount: string;
        paid_amount: string;
        paid_at_wib: string | null;
    }>;
    entries: Array<{
        id: number;
        entry_type: string;
        category: string;
        amount: string;
        payment_source: string;
        entry_date: string;
        description: string;
        creator_name: string;
    }>;
    reconciliations: Array<{
        id: number;
        reconciliation_date: string;
        system_qris_sales: string;
        system_qris_debt_payments: string;
        system_qris_refunds: string;
        expected_net_qris: string;
        actual_settled_amount: string;
        mdr_fee_amount: string;
        difference_amount: string;
        status: string;
        notes: string | null;
        verifier_name: string;
        verified_at: string | null;
    }>;
    damageLogs: Array<{
        id: number;
        product_name: string;
        unit_code: string;
        movement_type: string;
        qty_lost: string;
        unit_cost: string;
        loss_value: string;
        notes: string | null;
        creator_name: string;
        created_at: string | null;
    }>;
    pendingDrawerLogs?: Array<{
        id: number;
        cashier_shift_id: number;
        cashier_name: string;
        shift_status: string;
        amount: string;
        reason: string;
        created_at: string | null;
    }>;
    products: Array<{
        id: number;
        sku: string;
        name: string;
        stock_qty: string;
        avg_cost: string;
        unit_code: string;
    }>;
    auditLogs: Array<{
        id: number;
        event_type: string;
        actor_name: string;
        approver_name: string | null;
        new_values: Record<string, unknown> | null;
        created_at: string | null;
        created_at_wib?: string | null;
    }>;
    hasOpenShift: boolean;
}

const EXPENSE_CATEGORIES = [
    ['listrik_air', 'Listrik & Air'],
    ['gaji_pegawai', 'Gaji Pegawai'],
    ['plastik_kemasan', 'Plastik & Kemasan'],
    ['biaya_mdr_qris', 'Biaya MDR QRIS'],
    ['transport', 'Transportasi & Ongkir'],
    ['sewa', 'Sewa Tempat'],
    ['lainnya', 'Operasional Lainnya'],
] as const;

function formatIndoDate(iso: string | null | undefined): string {
    if (!iso) return '-';
    const d = new Date(`${iso}T00:00:00`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    });
}

function buildWaUrl(phone: string | null | undefined): string | null {
    if (!phone) return null;
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8) return null;
    const intl = digits.startsWith('0')
        ? `62${digits.slice(1)}`
        : digits.startsWith('62')
          ? digits
          : `62${digits}`;
    return `https://wa.me/${intl}`;
}

export default function FinanceIndex({
    report,
    todayQris,
    payables,
    paidPayables = [],
    entries,
    reconciliations,
    damageLogs,
    pendingDrawerLogs = [],
    products,
    auditLogs,
    hasOpenShift,
}: FinancePageProps) {
    const [tab, setTab] = useState<'pnl' | 'payables' | 'expenses' | 'qris' | 'audit'>(() => {
        if (typeof window !== 'undefined') {
            const q = new URLSearchParams(window.location.search).get('tab');
            if (q === 'payables' || q === 'expenses' || q === 'qris' || q === 'audit') {
                return q;
            }
        }
        return 'pnl';
    });
    const [payingReceiptId, setPayingReceiptId] = useState<number | null>(null);
    const payForm = useForm({
        amount: '',
        notes: '',
    });
    const [startDate, setStartDate] = useState(report.period.start_date);
    const [endDate, setEndDate] = useState(report.period.end_date);

    // QRIS live summary for selected reconciliation date
    const [qrisSys, setQrisSys] = useState(todayQris);
    const [loadingQrisDate, setLoadingQrisDate] = useState(false);

    const entryForm = useForm({
        entry_type: 'expense' as 'expense' | 'other_income',
        category: 'listrik_air',
        amount: '',
        payment_source: 'store_bank_or_safe' as 'store_bank_or_safe' | 'cashier_drawer',
        entry_date: report.period.end_date,
        description: '',
    });

    const damageForm = useForm({
        product_id: products[0]?.id ? String(products[0].id) : '',
        qty: '1',
        notes: '',
    });

    const qrisForm = useForm({
        reconciliation_date: todayQris.reconciliation_date,
        actual_settled_amount: String(Number(todayQris.expected_net_qris)),
        mdr_fee_amount: '0',
        record_mdr_as_expense: true,
        notes: '',
    });

    const applyPeriodFilter = () => {
        router.get(
            '/finance',
            { start_date: startDate, end_date: endDate },
            { preserveScroll: true },
        );
    };

    const handleQrisDateChange = async (newDate: string) => {
        qrisForm.setData('reconciliation_date', newDate);
        setLoadingQrisDate(true);
        try {
            const res = await fetch(`/finance/qris-summary?date=${encodeURIComponent(newDate)}`, {
                headers: { Accept: 'application/json' },
            });
            if (res.ok) {
                const json = (await res.json()) as typeof todayQris;
                setQrisSys(json);
                qrisForm.setData('actual_settled_amount', String(Number(json.expected_net_qris)));
            }
        } finally {
            setLoadingQrisDate(false);
        }
    };

    const submitEntry = (e: FormEvent) => {
        e.preventDefault();
        entryForm.post('/finance/entries', {
            preserveScroll: true,
            onSuccess: () => entryForm.reset('amount', 'description'),
        });
    };

    const submitDamage = (e: FormEvent) => {
        e.preventDefault();
        damageForm.post('/finance/damage-writeoff', {
            preserveScroll: true,
            onSuccess: () => damageForm.reset('qty', 'notes'),
        });
    };

    const submitQris = (e: FormEvent) => {
        e.preventDefault();
        qrisForm.post('/finance/qris-reconciliations', {
            preserveScroll: true,
            onSuccess: () => qrisForm.setData('notes', ''),
        });
    };

    const submitPayPayable = (e: FormEvent, receiptId: number) => {
        e.preventDefault();
        payForm.post(`/finance/payables/${receiptId}/pay`, {
            preserveScroll: true,
            onSuccess: () => {
                setPayingReceiptId(null);
                payForm.reset();
            },
        });
    };

    const qrisExpectedNum = Number(qrisSys.expected_net_qris) || 0;
    const qrisActualNum = Number(qrisForm.data.actual_settled_amount) || 0;
    const qrisMdrNum = Number(qrisForm.data.mdr_fee_amount) || 0;
    const qrisDiffPreview = qrisActualNum + qrisMdrNum - qrisExpectedNum;

    const maxDailyRev = Math.max(
        1,
        ...report.daily_series.map((d) => d.revenue),
    );

    const netProfitNum = Number(report.pnl.net_profit);

    return (
        <AppShell>
            <Head title="Keuangan & Rekonsiliasi QRIS" />

            {/* Header & Period Picker */}
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-[28px]">
                        Keuangan & Laba Bersih
                    </h1>
                    <p className="text-xs text-muted-foreground">
                        Laporan Laba Rugi presisi 4-desimal HPP, Arus Kas Riil, & Rekonsiliasi QRIS Statis.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-1.5">
                    <input
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="h-9 rounded-xl bg-surface-subtle px-2.5 font-mono text-xs text-foreground"
                    />
                    <span className="text-xs text-muted-foreground">s/d</span>
                    <input
                        type="date"
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className="h-9 rounded-xl bg-surface-subtle px-2.5 font-mono text-xs text-foreground"
                    />
                    <button
                        type="button"
                        onClick={applyPeriodFilter}
                        className="h-9 rounded-xl bg-nav-active px-3.5 text-xs font-semibold text-nav-active-foreground hover:opacity-90"
                    >
                        Terapkan
                    </button>
                </div>
            </div>

            {/* Unverified Cost Guard Alert */}
            {pendingDrawerLogs.length > 0 && (
                <div className="mb-5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                    <p className="mb-2.5 text-xs font-bold text-amber-900 dark:text-amber-200">
                        Pengajuan Kas Keluar Laci Menunggu Persetujuan Manajer ({pendingDrawerLogs.length})
                    </p>
                    <div className="space-y-2">
                        {pendingDrawerLogs.map((pl) => (
                            <div
                                key={pl.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-card px-3.5 py-2.5 text-xs"
                            >
                                <div>
                                    <span className="font-bold text-foreground">
                                        {pl.cashier_name} (Shift #{pl.cashier_shift_id} • {pl.shift_status})
                                    </span>
                                    <p className="text-muted-foreground">{pl.reason}</p>
                                </div>
                                <div className="flex items-center gap-2.5">
                                    <span className="font-mono font-bold text-rose-600">
                                        {formatRupiah(Number(pl.amount))}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            router.post(
                                                `/finance/drawer-logs/${pl.id}/approve`,
                                                {},
                                                { preserveScroll: true },
                                            )
                                        }
                                        className="rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"
                                    >
                                        Setujui Kas Keluar
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {report.alerts.unverified_cost_tx_count > 0 && (
                <div className="mb-5 flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/12 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>
                        <strong>Perhatian HPP Belum Lengkap:</strong> Terdapat{' '}
                        <strong>{report.alerts.unverified_cost_tx_count} transaksi</strong> (omzet{' '}
                        <strong className="font-mono">
                            {formatRupiah(Number(report.alerts.unverified_cost_revenue))}
                        </strong>
                        ) yang terjual saat HPP masih Rp 0 (`unverified_zero`). Segera lengkapi stok masuk agar margin akurat.
                    </p>
                </div>
            )}

            {/* Top Bento KPI Row */}
            <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="bento-card p-5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-muted-foreground">
                            Laba Bersih Periode
                        </span>
                        <TrendingUp
                            className={cn(
                                'h-4 w-4',
                                netProfitNum >= 0 ? 'text-emerald-600' : 'text-rose-600',
                            )}
                        />
                    </div>
                    <p
                        className={cn(
                            'mt-2 font-mono text-2xl font-extrabold tabular-nums',
                            netProfitNum >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400',
                        )}
                    >
                        {formatRupiah(netProfitNum)}
                    </p>
                    <p className="mt-2 text-[11px] text-muted-foreground">
                        Setelah biaya operasional & kerugian stok.
                    </p>
                </div>

                <div className="bento-card p-5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-muted-foreground">
                            Omzet Bersih (Tanpa Pajak)
                        </span>
                        <BarChart3 className="h-4 w-4 text-primary" />
                    </div>
                    <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                        {formatRupiah(Number(report.pnl.net_revenue))}
                    </p>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-subtle">
                        <div className="bg-hatch-blue h-full w-4/5 rounded-full" />
                    </div>
                </div>

                <div className="bento-card p-5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-muted-foreground">
                            Laba Kotor ({report.pnl.gross_margin_pct}%)
                        </span>
                        <Receipt className="h-4 w-4 text-emerald-600" />
                    </div>
                    <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                        {formatRupiah(Number(report.pnl.gross_profit))}
                    </p>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-subtle">
                        <div
                            className="bg-hatch-green h-full rounded-full"
                            style={{ width: `${Math.min(100, Math.max(8, report.pnl.gross_margin_pct))}%` }}
                        />
                    </div>
                </div>

                <div className="bento-card p-5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-muted-foreground">
                            Arus Kas Bersih (Setelah Kulakan)
                        </span>
                        <Wallet className="h-4 w-4 text-sky-600" />
                    </div>
                    <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                        {formatRupiah(Number(report.cash_flow.net_operating_cash_flow))}
                    </p>
                    <p className="mt-2 text-[11px] text-muted-foreground">
                        Sebelum kulakan:{' '}
                        <strong className="font-mono text-foreground">
                            {formatRupiah(Number(report.cash_flow.net_cash_flow_before_stock))}
                        </strong>
                    </p>
                </div>
            </div>

            {/* Workspace Tabs */}
            <div className="mb-5 flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                    [
                        ['pnl', 'Laba Rugi & Arus Kas'],
                        ['payables', `Utang Dagang (${payables?.unpaid_count ?? 0})`],
                        ['expenses', `Pengeluaran & Stok Rusak (${entries.length + damageLogs.length})`],
                        ['qris', `Rekonsiliasi QRIS (${reconciliations.length})`],
                        ['audit', `Audit Log (${auditLogs.length})`],
                    ] as const
                ).map(([key, label]) => (
                    <button
                        key={key}
                        type="button"
                        onClick={() => setTab(key)}
                        className={cn(
                            'shrink-0 rounded-full px-4 py-2 text-xs font-semibold transition-all',
                            tab === key
                                ? 'bg-nav-active text-nav-active-foreground shadow-sm'
                                : 'border border-border bg-card text-muted-foreground hover:text-foreground',
                        )}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {/* TAB 1: P&L + CASH FLOW */}
            {tab === 'pnl' && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.25fr_1fr]">
                    <div className="bento-card p-5">
                        <h2 className="mb-4 text-base font-bold text-foreground">
                            Rincian Laba Rugi Resmi (schema.md §5)
                        </h2>
                        <div className="space-y-2.5 text-sm">
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">
                                    Omzet Penjualan Kotor ({report.alerts.completed_tx_count} nota, ex-pajak)
                                </span>
                                <span className="font-mono font-semibold tabular-nums">
                                    {formatRupiah(Number(report.pnl.gross_revenue))}
                                </span>
                            </div>
                            <div className="flex justify-between text-amber-700 dark:text-amber-300">
                                <span>
                                    (-) Pengurang Retur Penjualan ({report.alerts.returns_count} retur, ex-pajak)
                                </span>
                                <span className="font-mono font-semibold tabular-nums">
                                    -{formatRupiah(Number(report.pnl.return_revenue_deduction))}
                                </span>
                            </div>
                            <div className="flex justify-between border-t border-border pt-2 font-bold">
                                <span>Omzet Penjualan Bersih</span>
                                <span className="font-mono tabular-nums">
                                    {formatRupiah(Number(report.pnl.net_revenue))}
                                </span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                                <span>(-) HPP Penjualan Bersih (setelah balik HPP retur)</span>
                                <span className="font-mono font-semibold tabular-nums">
                                    -{formatRupiah(Number(report.pnl.net_cogs))}
                                </span>
                            </div>
                            <div className="flex justify-between rounded-xl bg-emerald-500/10 px-3 py-2 font-bold text-emerald-800 dark:text-emerald-300">
                                <span>Laba Kotor ({report.pnl.gross_margin_pct}%)</span>
                                <span className="font-mono tabular-nums">
                                    {formatRupiah(Number(report.pnl.gross_profit))}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">(+) Pemasukan Lain</span>
                                <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                                    +{formatRupiah(Number(report.pnl.other_income))}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">(-) Pengeluaran Operasional</span>
                                <span className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                                    -{formatRupiah(Number(report.pnl.expenses))}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">
                                    (-) Nilai Kerugian Stok (Rusak / Opname — 1x tanpa double-count)
                                </span>
                                <span className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                                    -{formatRupiah(Number(report.pnl.stock_damage_loss))}
                                </span>
                            </div>
                            <div className="flex justify-between border-t-2 border-border pt-3 text-base font-extrabold">
                                <span>LABA BERSIH TOKO</span>
                                <span
                                    className={cn(
                                        'font-mono tabular-nums',
                                        netProfitNum >= 0
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : 'text-rose-600 dark:text-rose-400',
                                    )}
                                >
                                    {formatRupiah(netProfitNum)}
                                </span>
                            </div>
                        </div>
                    </div>

                    <div className="space-y-5">
                        <div className="bento-card p-5">
                            <h2 className="mb-3 text-base font-bold text-foreground">
                                Arus Kas Riil Periode
                            </h2>
                            <div className="space-y-2 text-xs">
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Penjualan Tunai</span>
                                    <span className="font-mono font-semibold tabular-nums">
                                        {formatRupiah(Number(report.cash_flow.cash_sales))}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Penjualan QRIS</span>
                                    <span className="font-mono font-semibold tabular-nums">
                                        {formatRupiah(Number(report.cash_flow.qris_sales))}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Pelunasan Kasbon Masuk</span>
                                    <span className="font-mono font-semibold tabular-nums text-emerald-600">
                                        +{formatRupiah(Number(report.cash_flow.debt_payments_collected))}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Piutang Kasbon Baru (Belum Tunai)</span>
                                    <span className="font-mono font-semibold tabular-nums text-pink-600">
                                        {formatRupiah(Number(report.cash_flow.debt_sales))}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Refund Tunai & QRIS</span>
                                    <span className="font-mono font-semibold tabular-nums text-rose-600">
                                        -{formatRupiah(Number(report.cash_flow.cash_and_qris_refunds))}
                                    </span>
                                </div>
                                <div className="flex justify-between border-t border-border pt-2">
                                    <span className="text-muted-foreground">(-) Belanja Kulakan Stok Masuk</span>
                                    <span className="font-mono font-semibold tabular-nums text-rose-600">
                                        -{formatRupiah(Number(report.cash_flow.stock_purchases_total))}
                                    </span>
                                </div>
                                <div className="flex justify-between font-bold text-foreground">
                                    <span>Arus Kas Bersih Periode</span>
                                    <span className="font-mono tabular-nums">
                                        {formatRupiah(Number(report.cash_flow.net_operating_cash_flow))}
                                    </span>
                                </div>
                                <div className="flex justify-between text-muted-foreground">
                                    <span>Nilai Aset Persediaan Gudang</span>
                                    <span className="font-mono font-semibold tabular-nums text-foreground">
                                        {formatRupiah(Number(report.alerts.inventory_asset_value))}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Daily Revenue Hatched Bars */}
                        <div className="bento-card p-5">
                            <h2 className="mb-3 text-sm font-bold text-foreground">
                                Tren Omzet Harian
                            </h2>
                            {report.daily_series.length === 0 ? (
                                <p className="py-6 text-center text-xs text-muted-foreground">
                                    Belum ada transaksi selesai pada rentang tanggal ini.
                                </p>
                            ) : (
                                <div className="space-y-2">
                                    {report.daily_series.slice(-7).map((d) => {
                                        const pct = Math.max(6, Math.round((d.revenue / maxDailyRev) * 100));
                                        return (
                                            <div key={d.date} className="space-y-1 text-xs">
                                                <div className="flex justify-between">
                                                    <span className="font-mono text-muted-foreground">
                                                        {d.date} ({d.tx_count} trx)
                                                    </span>
                                                    <span className="font-mono font-semibold tabular-nums">
                                                        {formatRupiah(d.revenue)}
                                                    </span>
                                                </div>
                                                <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                                                    <div
                                                        className="bg-hatch-blue h-full rounded-full"
                                                        style={{ width: `${pct}%` }}
                                                    />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* TAB 2: EXPENSES & DAMAGED STOCK */}
            {tab === 'expenses' && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    <form onSubmit={submitEntry} className="bento-card space-y-3.5 p-5">
                        <h2 className="text-base font-bold text-foreground">
                            Catat Pengeluaran / Pemasukan Lain
                        </h2>

                        <div className="grid grid-cols-2 gap-2">
                            <button
                                type="button"
                                onClick={() => entryForm.setData('entry_type', 'expense')}
                                className={cn(
                                    'flex h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold',
                                    entryForm.data.entry_type === 'expense'
                                        ? 'border-rose-500 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                        : 'border-border bg-surface-subtle text-muted-foreground',
                                )}
                            >
                                <ArrowUpRight className="h-4 w-4" />
                                <span>Pengeluaran</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => entryForm.setData('entry_type', 'other_income')}
                                className={cn(
                                    'flex h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold',
                                    entryForm.data.entry_type === 'other_income'
                                        ? 'border-emerald-500 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                        : 'border-border bg-surface-subtle text-muted-foreground',
                                )}
                            >
                                <ArrowDownRight className="h-4 w-4" />
                                <span>Pemasukan Lain</span>
                            </button>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="mb-1 block text-xs font-semibold">Kategori</label>
                                <select
                                    value={entryForm.data.category}
                                    onChange={(e) => entryForm.setData('category', e.target.value)}
                                    className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-xs"
                                >
                                    {EXPENSE_CATEGORIES.map(([k, lbl]) => (
                                        <option key={k} value={k}>
                                            {lbl}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="mb-1 block text-xs font-semibold">Tanggal</label>
                                <input
                                    type="date"
                                    required
                                    value={entryForm.data.entry_date}
                                    onChange={(e) => entryForm.setData('entry_date', e.target.value)}
                                    className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-xs"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="mb-1 block text-xs font-semibold">Nominal (Rp)</label>
                                <input
                                    type="number"
                                    min={1}
                                    required
                                    value={entryForm.data.amount}
                                    onChange={(e) => entryForm.setData('amount', e.target.value)}
                                    className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-sm font-bold"
                                />
                            </div>
                            <div>
                                <label className="mb-1 block text-xs font-semibold">Sumber Dana</label>
                                <select
                                    value={entryForm.data.payment_source}
                                    onChange={(e) =>
                                        entryForm.setData(
                                            'payment_source',
                                            e.target.value as 'store_bank_or_safe' | 'cashier_drawer',
                                        )
                                    }
                                    className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-xs"
                                >
                                    <option value="store_bank_or_safe">Kas Brankas / Bank Toko</option>
                                    <option value="cashier_drawer" disabled={!hasOpenShift}>
                                        Laci Kasir Shift Aktif {!hasOpenShift ? '(Shift Tutup)' : ''}
                                    </option>
                                </select>
                            </div>
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Keterangan</label>
                            <input
                                type="text"
                                required
                                placeholder="Contoh: Bayar token listrik PLN bulan ini"
                                value={entryForm.data.description}
                                onChange={(e) => entryForm.setData('description', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={entryForm.processing}
                            className="h-11 w-full rounded-full bg-primary text-xs font-bold text-primary-foreground hover:opacity-95 disabled:opacity-50"
                        >
                            Simpan Catatan Keuangan
                        </button>
                    </form>

                    {/* Manual Damaged Stock Write-off */}
                    <form onSubmit={submitDamage} className="bento-card space-y-3.5 p-5">
                        <div className="flex items-center gap-2">
                            <PackageX className="h-4.5 w-4.5 text-rose-600" />
                            <h2 className="text-base font-bold text-foreground">
                                Catat Stok Rusak / Kedaluwarsa
                            </h2>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            Memotong stok barang rusak di gudang/rak dan membukukan kerugian sebesar `qty × avg_cost`.
                        </p>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Pilih Produk</label>
                            <select
                                required
                                value={damageForm.data.product_id}
                                onChange={(e) => damageForm.setData('product_id', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-xs"
                            >
                                {products.map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.name} (Stok: {Number(p.stock_qty)} {p.unit_code} • HPP {formatRupiah(Number(p.avg_cost))})
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Jumlah Rusak (Satuan Dasar)</label>
                            <input
                                type="number"
                                step="any"
                                min="0.01"
                                required
                                value={damageForm.data.qty}
                                onChange={(e) => damageForm.setData('qty', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-sm font-bold"
                            />
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Penyebab Kerusakan</label>
                            <input
                                type="text"
                                required
                                placeholder="Contoh: Telur pecah 0.5 kg / kemasan expired"
                                value={damageForm.data.notes}
                                onChange={(e) => damageForm.setData('notes', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={damageForm.processing}
                            className="h-11 w-full rounded-full bg-rose-600 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                            Potong Stok & Catat Kerugian
                        </button>
                    </form>

                    {/* Lists */}
                    <div className="bento-card p-5">
                        <h3 className="mb-3 text-sm font-bold">Riwayat Pengeluaran & Pemasukan Lain</h3>
                        <div className="space-y-2 text-xs">
                            {entries.length === 0 ? (
                                <p className="py-6 text-center text-muted-foreground">Belum ada data pada periode ini.</p>
                            ) : (
                                entries.map((e) => (
                                    <div key={e.id} className="flex items-center justify-between rounded-xl bg-surface-subtle px-3 py-2.5">
                                        <div>
                                            <p className="font-semibold text-foreground">{e.description}</p>
                                            <p className="text-[11px] text-muted-foreground">
                                                {e.entry_date} • {e.category} • {e.creator_name}
                                            </p>
                                        </div>
                                        <span
                                            className={cn(
                                                'font-mono font-bold tabular-nums',
                                                e.entry_type === 'other_income' ? 'text-emerald-600' : 'text-rose-600',
                                            )}
                                        >
                                            {e.entry_type === 'other_income' ? '+' : '-'}
                                            {formatRupiah(Number(e.amount))}
                                        </span>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                    <div className="bento-card p-5">
                        <h3 className="mb-3 text-sm font-bold">Riwayat Kerugian Stok (Rusak & Retur Rusak)</h3>
                        <div className="space-y-2 text-xs">
                            {damageLogs.length === 0 ? (
                                <p className="py-6 text-center text-muted-foreground">Belum ada catatan kerugian stok.</p>
                            ) : (
                                damageLogs.map((d) => (
                                    <div key={d.id} className="flex items-center justify-between rounded-xl bg-surface-subtle px-3 py-2.5">
                                        <div>
                                            <p className="font-semibold text-foreground">
                                                {d.product_name} ({d.qty_lost} {d.unit_code})
                                            </p>
                                            <p className="text-[11px] text-muted-foreground">{d.notes}</p>
                                        </div>
                                        <span className="font-mono font-bold tabular-nums text-rose-600">
                                            -{formatRupiah(Number(d.loss_value))}
                                        </span>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* TAB 3: STATIC QRIS DAILY RECONCILIATION */}
            {tab === 'qris' && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_1.2fr]">
                    <form onSubmit={submitQris} className="bento-card space-y-4 p-5">
                        <div className="flex items-center gap-2">
                            <QrCode className="h-5 w-5 text-primary" />
                            <div>
                                <h2 className="text-base font-bold text-foreground">
                                    Rekonsiliasi Harian QRIS Statis
                                </h2>
                                <p className="text-xs text-muted-foreground">
                                    Cocokkan total QRIS sistem vs mutasi rekening / aplikasi merchant untuk cegah klik palsu.
                                </p>
                            </div>
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Tanggal Rekonsiliasi</label>
                            <input
                                type="date"
                                required
                                value={qrisForm.data.reconciliation_date}
                                onChange={(e) => void handleQrisDateChange(e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-xs"
                            />
                        </div>

                        <div className="space-y-1.5 rounded-2xl bg-surface-subtle p-3.5 text-xs">
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Penjualan QRIS Sistem</span>
                                <span className="font-mono font-semibold tabular-nums">
                                    {loadingQrisDate ? '...' : formatRupiah(Number(qrisSys.system_qris_sales))}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Cicilan Kasbon via QRIS</span>
                                <span className="font-mono font-semibold tabular-nums">
                                    +{formatRupiah(Number(qrisSys.system_qris_debt_payments))}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Refund via QRIS</span>
                                <span className="font-mono font-semibold tabular-nums text-rose-600">
                                    -{formatRupiah(Number(qrisSys.system_qris_refunds))}
                                </span>
                            </div>
                            <div className="flex justify-between border-t border-border pt-2 font-bold text-foreground">
                                <span>Ekspektasi Bersih QRIS Sistem</span>
                                <span className="font-mono text-sm tabular-nums text-primary">
                                    {formatRupiah(qrisExpectedNum)}
                                </span>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="mb-1 block text-xs font-semibold">
                                    Dana Cair di Mutasi Bank (Rp)
                                </label>
                                <input
                                    type="number"
                                    min={0}
                                    required
                                    value={qrisForm.data.actual_settled_amount}
                                    onChange={(e) => qrisForm.setData('actual_settled_amount', e.target.value)}
                                    className="h-11 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-sm font-bold"
                                />
                            </div>
                            <div>
                                <label className="mb-1 block text-xs font-semibold">
                                    Potongan MDR QRIS (Rp)
                                </label>
                                <input
                                    type="number"
                                    min={0}
                                    value={qrisForm.data.mdr_fee_amount}
                                    onChange={(e) => qrisForm.setData('mdr_fee_amount', e.target.value)}
                                    className="h-11 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-sm font-bold"
                                />
                            </div>
                        </div>

                        <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                            <input
                                type="checkbox"
                                checked={qrisForm.data.record_mdr_as_expense}
                                onChange={(e) => qrisForm.setData('record_mdr_as_expense', e.target.checked)}
                                className="h-4 w-4 accent-primary"
                            />
                            <span>Otomatis catat MDR (&gt; Rp 0) sebagai Beban Operasional</span>
                        </label>

                        <div
                            className={cn(
                                'flex items-center justify-between rounded-2xl px-4 py-3 text-xs font-bold',
                                Math.abs(qrisDiffPreview) < 0.01
                                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
                            )}
                        >
                            <span>
                                {Math.abs(qrisDiffPreview) < 0.01
                                    ? 'Status: KLOP (Matched)'
                                    : 'Status: SELISIH (Discrepancy)'}
                            </span>
                            <span className="font-mono text-sm tabular-nums">
                                {qrisDiffPreview > 0 ? '+' : ''}
                                {formatRupiah(qrisDiffPreview)}
                            </span>
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Catatan Investigasi (Opsional)</label>
                            <input
                                type="text"
                                placeholder="Contoh: Cek mutasi BCA Merchant jam 21:00"
                                value={qrisForm.data.notes}
                                onChange={(e) => qrisForm.setData('notes', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={qrisForm.processing}
                            className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary text-xs font-bold text-primary-foreground hover:opacity-95 disabled:opacity-50"
                        >
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Simpan Verifikasi QRIS</span>
                        </button>
                    </form>

                    <div className="bento-card p-5">
                        <h3 className="mb-3 text-base font-bold text-foreground">
                            Riwayat Rekonsiliasi QRIS
                        </h3>
                        <div className="space-y-2.5 text-xs">
                            {reconciliations.length === 0 ? (
                                <p className="py-10 text-center text-muted-foreground">
                                    Belum ada riwayat rekonsiliasi QRIS.
                                </p>
                            ) : (
                                reconciliations.map((r) => (
                                    <div
                                        key={r.id}
                                        className="rounded-2xl border border-border bg-surface-subtle/60 p-3.5"
                                    >
                                        <div className="flex items-center justify-between">
                                            <span className="font-mono font-bold text-foreground">
                                                {r.reconciliation_date}
                                            </span>
                                            <span
                                                className={cn(
                                                    'rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase',
                                                    r.status === 'matched'
                                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                                                )}
                                            >
                                                {r.status}
                                            </span>
                                        </div>
                                        <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                                            <div>
                                                <p className="text-muted-foreground">Sistem</p>
                                                <p className="font-mono font-semibold">
                                                    {formatRupiah(Number(r.expected_net_qris))}
                                                </p>
                                            </div>
                                            <div>
                                                <p className="text-muted-foreground">Mutasi + MDR</p>
                                                <p className="font-mono font-semibold">
                                                    {formatRupiah(
                                                        Number(r.actual_settled_amount) + Number(r.mdr_fee_amount),
                                                    )}
                                                </p>
                                            </div>
                                            <div>
                                                <p className="text-muted-foreground">Selisih</p>
                                                <p
                                                    className={cn(
                                                        'font-mono font-bold',
                                                        Number(r.difference_amount) === 0
                                                            ? 'text-emerald-600'
                                                            : 'text-rose-600',
                                                    )}
                                                >
                                                    {formatRupiah(Number(r.difference_amount))}
                                                </p>
                                            </div>
                                        </div>
                                        <p className="mt-2 text-[11px] text-muted-foreground">
                                            Verifikator: {r.verifier_name}
                                            {r.notes ? ` • ${r.notes}` : ''}
                                        </p>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* TAB PAYABLES: UTANG DAGANG SUPPLIER & JATUH TEMPO */}
            {tab === 'payables' && (
                <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div className="bento-card p-5">
                            <p className="text-xs font-semibold text-muted-foreground">
                                Total Utang Dagang Belum Lunas
                            </p>
                            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-rose-600 dark:text-rose-400">
                                {formatRupiah(payables?.total_unpaid ?? 0)}
                            </p>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                                {payables?.unpaid_count ?? 0} nota pembelian kredit aktif
                            </p>
                        </div>

                        <div className="bento-card p-5">
                            <div className="flex items-center justify-between">
                                <p className="text-xs font-semibold text-muted-foreground">
                                    Jatuh Tempo Terdekat
                                </p>
                                <CalendarClock
                                    className="h-4 w-4 text-amber-600 dark:text-amber-400"
                                    aria-hidden="true"
                                />
                            </div>
                            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                                {payables?.next_due_date
                                    ? formatIndoDate(payables.next_due_date)
                                    : 'Tidak ada'}
                            </p>
                            <p className="mt-1 truncate text-[11px] text-muted-foreground">
                                {payables?.next_due_supplier ?? 'Semua nota sudah lunas'}
                            </p>
                        </div>

                        <div className="bento-card p-5">
                            <p className="text-xs font-semibold text-muted-foreground">
                                Lewat Jatuh Tempo
                            </p>
                            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                                {payables?.overdue_count ?? 0} nota
                            </p>
                            <p className="mt-1 font-mono text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                                {formatRupiah(payables?.overdue_total ?? 0)}
                            </p>
                        </div>
                    </div>

                    <div className="bento-card p-5">
                        <h2 className="mb-4 text-base font-bold text-foreground">
                            Daftar Tagihan Utang Dagang Aktif
                        </h2>
                        {!payables || payables.upcoming.length === 0 ? (
                            <div className="rounded-2xl border border-dashed border-border py-10 text-center">
                                <CheckCircle2
                                    className="mx-auto mb-2 h-8 w-8 text-emerald-600 dark:text-emerald-400"
                                    aria-hidden="true"
                                />
                                <p className="text-sm font-semibold text-foreground">
                                    Tidak ada utang dagang yang belum dibayar
                                </p>
                                <p className="mt-1 text-xs text-muted-foreground">
                                    Catat pembelian metode Kredit di menu Stok Masuk untuk memantau jadwal jatuh tempo di sini.
                                </p>
                            </div>
                        ) : (
                            <div className="space-y-3">
                                {payables.upcoming.map((ap) => {
                                    const waUrl = buildWaUrl(ap.supplier_phone);
                                    const isPaying = payingReceiptId === ap.id;
                                    const dueText =
                                        ap.is_overdue && ap.days_until_due !== null
                                            ? `Lewat ${Math.abs(ap.days_until_due)} hari`
                                            : ap.days_until_due === 0
                                              ? 'Jatuh tempo hari ini'
                                              : ap.days_until_due !== null
                                                ? `${ap.days_until_due} hari lagi`
                                                : 'Tanpa tempo';

                                    return (
                                        <div
                                            key={ap.id}
                                            className="rounded-2xl border border-border bg-surface-subtle/50 p-4"
                                        >
                                            <div className="flex flex-wrap items-start justify-between gap-3">
                                                <div className="min-w-0 space-y-1">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <span className="text-sm font-bold text-foreground">
                                                            {ap.supplier_name}
                                                        </span>
                                                        <span className="rounded-full bg-card px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                                                            {ap.receipt_number}
                                                            {ap.supplier_invoice_no
                                                                ? ` · ${ap.supplier_invoice_no}`
                                                                : ''}
                                                        </span>
                                                        <span
                                                            className={cn(
                                                                'rounded-full px-2.5 py-0.5 text-[10px] font-bold',
                                                                ap.is_overdue
                                                                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                                                    : ap.days_until_due !== null &&
                                                                        ap.days_until_due <= 7
                                                                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                                                      : 'bg-blue-500/12 text-blue-700 dark:text-blue-300',
                                                            )}
                                                        >
                                                            {dueText}
                                                        </span>
                                                    </div>

                                                    <p className="text-xs text-muted-foreground">
                                                        Beli: {formatIndoDate(ap.invoice_date)} · Tiba:{' '}
                                                        {formatIndoDate(ap.arrived_date)} ·{' '}
                                                        <strong className="text-foreground">
                                                            Jatuh Tempo: {formatIndoDate(ap.due_date)}
                                                        </strong>
                                                    </p>

                                                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                                                        {ap.supplier_pic && (
                                                            <span>PIC: {ap.supplier_pic}</span>
                                                        )}
                                                        {ap.supplier_phone && waUrl && (
                                                            <a
                                                                href={waUrl}
                                                                target="_blank"
                                                                rel="noreferrer"
                                                                className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                                                            >
                                                                <MessageCircle
                                                                    className="h-3.5 w-3.5"
                                                                    aria-hidden="true"
                                                                />
                                                                <span>{ap.supplier_phone}</span>
                                                            </a>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className="flex flex-col items-end gap-2">
                                                    <div className="text-right">
                                                        <p className="text-[11px] text-muted-foreground">
                                                            Sisa Utang (Total {formatRupiah(Number(ap.total_amount))})
                                                        </p>
                                                        <p className="font-mono text-lg font-extrabold tabular-nums text-rose-600 dark:text-rose-400">
                                                            {formatRupiah(Number(ap.remaining_amount))}
                                                        </p>
                                                        {Number(ap.paid_amount) > 0 && (
                                                            <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                                                                Sudah dibayar: {formatRupiah(Number(ap.paid_amount))}
                                                            </p>
                                                        )}
                                                    </div>

                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            if (isPaying) {
                                                                setPayingReceiptId(null);
                                                            } else {
                                                                setPayingReceiptId(ap.id);
                                                                payForm.clearErrors();
                                                                payForm.setData({
                                                                    amount: String(
                                                                        Number(ap.remaining_amount),
                                                                    ),
                                                                    notes: '',
                                                                });
                                                            }
                                                        }}
                                                        className="inline-flex h-11 items-center rounded-full bg-nav-active px-4 text-xs font-bold text-nav-active-foreground shadow-xs hover:opacity-90"
                                                    >
                                                        {isPaying
                                                            ? 'Tutup Form'
                                                            : 'Bayar / Lunasi Utang'}
                                                    </button>
                                                </div>
                                            </div>

                                            {isPaying && (
                                                <form
                                                    onSubmit={(e) => submitPayPayable(e, ap.id)}
                                                    className="mt-4 grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-12 sm:items-end"
                                                >
                                                    <div className="sm:col-span-4">
                                                        <label className="mb-1 block text-xs font-semibold text-foreground">
                                                            Nominal Dibayar (Rp)
                                                        </label>
                                                        <input
                                                            type="number"
                                                            step="any"
                                                            min="1"
                                                            max={Number(ap.remaining_amount)}
                                                            required
                                                            value={payForm.data.amount}
                                                            onChange={(e) =>
                                                                payForm.setData(
                                                                    'amount',
                                                                    e.target.value,
                                                                )
                                                            }
                                                            className="h-11 w-full rounded-[14px] border border-border bg-card px-3 font-mono text-sm font-bold text-foreground focus:border-primary"
                                                        />
                                                        {payForm.errors.amount && (
                                                            <p className="mt-1 text-xs text-rose-600">
                                                                {payForm.errors.amount}
                                                            </p>
                                                        )}
                                                    </div>

                                                    <div className="sm:col-span-5">
                                                        <label className="mb-1 block text-xs font-semibold text-foreground">
                                                            Catatan / Bukti Transfer (Opsional)
                                                        </label>
                                                        <input
                                                            type="text"
                                                            value={payForm.data.notes}
                                                            onChange={(e) =>
                                                                payForm.setData(
                                                                    'notes',
                                                                    e.target.value,
                                                                )
                                                            }
                                                            placeholder="Contoh: Transfer BCA ke sales"
                                                            className="h-11 w-full rounded-[14px] border border-border bg-card px-3 text-sm text-foreground focus:border-primary"
                                                        />
                                                    </div>

                                                    <div className="sm:col-span-3">
                                                        <button
                                                            type="submit"
                                                            disabled={payForm.processing}
                                                            className="h-11 w-full rounded-full bg-emerald-600 px-4 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
                                                        >
                                                            {payForm.processing
                                                                ? 'Memproses...'
                                                                : 'Simpan Pembayaran'}
                                                        </button>
                                                    </div>
                                                </form>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {paidPayables.length > 0 && (
                        <div className="bento-card p-5">
                            <h3 className="mb-3 text-sm font-bold text-foreground">
                                Riwayat Utang Dagang Sudah Lunas ({paidPayables.length})
                            </h3>
                            <div className="divide-y divide-border text-xs">
                                {paidPayables.map((pp) => (
                                    <div
                                        key={pp.id}
                                        className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                                    >
                                        <div>
                                            <span className="font-semibold text-foreground">
                                                {pp.supplier_name}
                                            </span>{' '}
                                            <span className="font-mono text-muted-foreground">
                                                ({pp.supplier_invoice_no ?? pp.receipt_number})
                                            </span>
                                            <p className="text-[11px] text-muted-foreground">
                                                Jatuh tempo: {formatIndoDate(pp.due_date)} · Lunas:{' '}
                                                {pp.paid_at_wib ?? '-'}
                                            </p>
                                        </div>
                                        <span className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                            {formatRupiah(Number(pp.total_amount))}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* TAB 4: AUDIT LOGS */}
            {tab === 'audit' && (
                <div className="bento-card p-5">
                    <div className="mb-3 flex items-center gap-2">
                        <ShieldAlert className="h-4.5 w-4.5 text-primary" />
                        <h2 className="text-base font-bold text-foreground">
                            Audit Log Aktivitas Kritis Toko
                        </h2>
                    </div>
                    <div className="space-y-2 text-xs">
                        {auditLogs.map((log) => (
                            <div
                                key={log.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5"
                            >
                                <div>
                                    <span className="rounded-full bg-card px-2 py-0.5 font-mono text-[10px] font-bold text-primary">
                                        {log.event_type}
                                    </span>
                                    <span className="ml-2 font-semibold text-foreground">
                                        {log.actor_name}
                                    </span>
                                    {log.approver_name && (
                                        <span className="ml-1 text-muted-foreground">
                                            (PIN: {log.approver_name})
                                        </span>
                                    )}
                                </div>
                                <span className="font-mono text-[11px] font-medium text-muted-foreground">
                                    {log.created_at_wib ?? formatDateTimeWib(log.created_at)}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </AppShell>
    );
}
