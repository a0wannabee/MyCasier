import { BentoCard } from '@/Components/ui/BentoCard';
import { DeltaPill } from '@/Components/ui/DeltaPill';
import { HatchedProgressBar } from '@/Components/ui/HatchedProgressBar';
import { AppShell } from '@/Layouts/AppShell';
import { cn, formatRupiah } from '@/lib/utils';
import type { PayableSummary, RustHealthStatus, SystemStatus } from '@/types';
import { Head, Link, router } from '@inertiajs/react';
import {
    AlertTriangle,
    BarChart3,
    Calendar,
    CalendarClock,
    CheckCircle2,
    Database,
    Link2,
    PackagePlus,
    Plus,
    RefreshCw,
    Server,
    Settings,
    Sparkles,
    XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';

interface LiveOverviewMetrics {
    period: 'today' | '7d' | 'month' | '30d';
    period_label: string;
    start_date: string;
    end_date: string;
    pnl: {
        gross_revenue: string;
        return_revenue_deduction: string;
        net_revenue: string;
        gross_cogs: string;
        net_cogs: string;
        gross_profit: string;
        gross_margin_pct: number;
        expenses: string;
        stock_damage_loss: string;
        net_profit: string;
    };
    prev_net_revenue: string;
    prev_tx_count: number;
    cash_flow: {
        cash_sales: string;
        qris_sales: string;
        debt_sales: string;
        net_operating_cash_flow: string;
    };
    alerts: {
        completed_tx_count: number;
        returns_count: number;
        unverified_cost_tx_count: number;
        inventory_asset_value: string;
    };
    daily_series: Array<{
        date: string;
        revenue: number;
        gross_profit: number;
        tx_count: number;
    }>;
    customers_count: number;
    active_debt_total: number;
    products_count: number;
    low_stock_count: number;
    open_shifts_count: number;
    payables?: PayableSummary;
    ai_model: string;
    ai_ready: boolean;
}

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

interface OverviewProps {
    systemStatus: SystemStatus;
    liveMetrics?: LiveOverviewMetrics;
}

function compactRupiah(val: number): string {
    const abs = Math.abs(val);
    const sign = val < 0 ? '-' : '';
    if (abs >= 1_000_000_000) {
        return `${sign}Rp ${(abs / 1_000_000_000).toFixed(1).replace('.', ',')} M`;
    }
    if (abs >= 1_000_000) {
        return `${sign}Rp ${(abs / 1_000_000).toFixed(1).replace('.', ',')} jt`;
    }
    if (abs >= 100_000) {
        return `${sign}Rp ${Math.round(abs / 1_000)} rb`;
    }
    return formatRupiah(val);
}

const PERIOD_OPTIONS: Array<{ key: LiveOverviewMetrics['period']; label: string }> = [
    { key: 'today', label: 'Hari Ini' },
    { key: '7d', label: '7 Hari' },
    { key: 'month', label: 'Bulan Ini' },
    { key: '30d', label: '30 Hari' },
];

export default function Overview({ systemStatus, liveMetrics }: OverviewProps) {
    const [activeStageIdx, setActiveStageIdx] = useState(1);
    const [activeSlide, setActiveSlide] = useState(0);
    const [rustStatus, setRustStatus] = useState<RustHealthStatus>(systemStatus.rustEngine);
    const [checkingRust, setCheckingRust] = useState(false);

    const activePeriod = liveMetrics?.period ?? 'month';

    const changePeriod = (nextPeriod: LiveOverviewMetrics['period']) => {
        router.get(
            '/',
            { period: nextPeriod },
            { preserveState: true, preserveScroll: true },
        );
    };

    const refreshRustHealth = async () => {
        setCheckingRust(true);
        try {
            const res = await fetch('/api/system/rust-health', {
                credentials: 'same-origin',
                headers: { Accept: 'application/json' },
            });
            if (res.ok) {
                const json = (await res.json()) as RustHealthStatus;
                setRustStatus(json);
            }
        } finally {
            setCheckingRust(false);
        }
    };

    const grossRev = Number(liveMetrics?.pnl.gross_revenue ?? 0);
    const netRev = Number(liveMetrics?.pnl.net_revenue ?? 0);
    const netCogs = Number(liveMetrics?.pnl.net_cogs ?? 0);
    const grossProfit = Number(liveMetrics?.pnl.gross_profit ?? 0);
    const netProfit = Number(liveMetrics?.pnl.net_profit ?? 0);
    const marginPct = liveMetrics?.pnl.gross_margin_pct ?? 0;

    const cashSales = Number(liveMetrics?.cash_flow.cash_sales ?? 0);
    const qrisSales = Number(liveMetrics?.cash_flow.qris_sales ?? 0);
    const debtSales = Number(liveMetrics?.cash_flow.debt_sales ?? 0);
    const totalPaymentVol = cashSales + qrisSales + debtSales;

    const cashPct = totalPaymentVol > 0 ? Math.round((cashSales / totalPaymentVol) * 100) : 0;
    const qrisPct = totalPaymentVol > 0 ? Math.round((qrisSales / totalPaymentVol) * 100) : 0;
    const debtPct = totalPaymentVol > 0 ? Math.round((debtSales / totalPaymentVol) * 100) : 0;

    const prevNetRev = Number(liveMetrics?.prev_net_revenue ?? 0);
    const revDeltaPct =
        prevNetRev > 0
            ? Math.round(((netRev - prevNetRev) / prevNetRev) * 100)
            : netRev > 0
              ? 100
              : 0;

    const txCount = liveMetrics?.alerts.completed_tx_count ?? 0;
    const txDelta = txCount - (liveMetrics?.prev_tx_count ?? 0);

    const funnelStages = useMemo(() => {
        const base = Math.max(grossRev, 1);
        const h = (val: number, minFloor: number) =>
            grossRev === 0 ? minFloor : Math.max(18, Math.min(95, Math.round((Math.max(0, val) / base) * 92)));

        return [
            {
                key: 'gross',
                label: 'Omzet Kotor',
                displayValue: compactRupiah(grossRev),
                heightPct: h(grossRev, 78),
                detail: `${txCount} struk selesai | Sebelum retur`,
            },
            {
                key: 'net',
                label: 'Omzet Bersih',
                displayValue: compactRupiah(netRev),
                heightPct: h(netRev, 64),
                detail: `Potongan retur: ${formatRupiah(Number(liveMetrics?.pnl.return_revenue_deduction ?? 0))}`,
            },
            {
                key: 'cogs',
                label: 'HPP Terjual',
                displayValue: compactRupiah(netCogs),
                heightPct: h(netCogs, 48),
                detail: `Snapshot Moving Avg 4 desimal | ${liveMetrics?.alerts.unverified_cost_tx_count ?? 0} trx tanpa HPP`,
            },
            {
                key: 'gross_profit',
                label: 'Laba Kotor',
                displayValue: compactRupiah(grossProfit),
                heightPct: h(grossProfit, 34),
                detail: `Margin Kotor ${marginPct.toFixed(1)}% dari Omzet Bersih`,
            },
            {
                key: 'net_profit',
                label: 'Laba Bersih',
                displayValue: compactRupiah(netProfit),
                heightPct: h(netProfit, 24),
                detail: `Setelah biaya (${formatRupiah(Number(liveMetrics?.pnl.expenses ?? 0))}) & rusak (${formatRupiah(Number(liveMetrics?.pnl.stock_damage_loss ?? 0))})`,
            },
        ];
    }, [grossRev, netRev, netCogs, grossProfit, netProfit, marginPct, txCount, liveMetrics]);

    const txDots = useMemo(() => {
        const series = liveMetrics?.daily_series ?? [];
        if (series.length === 0) {
            return [1, 1, 1, 1, 1, 1, 1];
        }
        const last = series.slice(-10);
        const maxTx = Math.max(1, ...last.map((d) => d.tx_count));
        return last.map((d) => Math.max(1, Math.round((d.tx_count / maxTx) * 4)));
    }, [liveMetrics?.daily_series]);

    const insightSlides = [
        {
            badge: 'Status Operasional',
            metric: `${liveMetrics?.products_count ?? 0} SKU`,
            headline:
                (liveMetrics?.low_stock_count ?? 0) > 0
                    ? `${liveMetrics?.low_stock_count} Produk di Bawah Stok Minimum`
                    : 'Stok Katalog & Shift Kasir Siap Berjalan',
            detail: `Nilai aset stok: ${formatRupiah(Number(liveMetrics?.alerts.inventory_asset_value ?? 0))} · Shift aktif: ${liveMetrics?.open_shifts_count ?? 0} kasir.`,
        },
        {
            badge: 'Vision AI & Rust',
            metric: rustStatus.online ? 'ONLINE' : 'FALLBACK',
            headline: liveMetrics?.ai_ready
                ? `AI Nota Aktif (${liveMetrics.ai_model})`
                : 'API Key Vision AI Belum Diisi di Pengaturan',
            detail: rustStatus.online
                ? `Rust Engine v${rustStatus.version ?? '0.1.0'} aktif di :8081 untuk Excel (.xlsx) & kompresi foto nota WebP.`
                : 'Mode parser lokal PHP siap menangani Excel (.xlsx) & ekstraksi langsung.',
        },
        {
            badge: 'Fondasi Sistem',
            metric: `${systemStatus.domainTablesCount}/${systemStatus.domainTablesExpected}`,
            headline: `Database ${systemStatus.databaseDriver.toUpperCase()} Tanpa Redis Aktif`,
            detail: `${systemStatus.usersCount} akun toko · ${systemStatus.unitsCount} satuan · ${systemStatus.categoriesCount} kategori aktif.`,
        },
    ];

    const currentSlide = insightSlides[activeSlide] ?? insightSlides[0];
    const activeStage = funnelStages[activeStageIdx] ?? funnelStages[0];
    const financeQueryUrl = liveMetrics
        ? `/finance?start_date=${liveMetrics.start_date}&end_date=${liveMetrics.end_date}`
        : '/finance';

    return (
        <AppShell>
            <Head title="Overview" />

            {/* Top Page Header + Live Working Period Controls */}
            <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-3">
                    <h1 className="text-[28px] font-medium tracking-[-0.03em] text-foreground md:text-[32px]">
                        Overview
                    </h1>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
                        <Calendar className="h-3.5 w-3.5 text-primary" />
                        <span>{liveMetrics?.period_label ?? 'Bulan Ini'}</span>
                    </span>
                    <button
                        type="button"
                        onClick={() => void refreshRustHealth()}
                        title="Cek ulang koneksi Rust Sidecar"
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
                    >
                        <Link2 className="h-3.5 w-3.5" />
                    </button>
                </div>

                {/* Working Period Switcher + Action Shortcuts */}
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center overflow-hidden rounded-[14px] border border-border bg-card p-1 text-xs shadow-2xs">
                        {PERIOD_OPTIONS.map((opt) => (
                            <button
                                key={opt.key}
                                type="button"
                                onClick={() => changePeriod(opt.key)}
                                className={cn(
                                    'rounded-[10px] px-3 py-1.5 font-semibold transition-all',
                                    activePeriod === opt.key
                                        ? 'bg-nav-active text-nav-active-foreground shadow-2xs'
                                        : 'text-muted-foreground hover:bg-surface-subtle hover:text-foreground',
                                )}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>

                    <Link
                        href="/stock-in"
                        className="inline-flex items-center gap-1.5 rounded-[14px] border border-border bg-card px-3.5 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-surface-subtle"
                    >
                        <PackagePlus className="h-3.5 w-3.5 text-primary" />
                        <span>Stok Masuk</span>
                    </Link>

                    <Link
                        href="/pos"
                        className="inline-flex items-center gap-1.5 rounded-[14px] border border-border bg-nav-active px-4 py-2 text-[13px] font-medium text-nav-active-foreground shadow-sm transition-opacity hover:opacity-90"
                    >
                        <span>Buka Kasir</span>
                        <Plus className="h-3.5 w-3.5" />
                    </Link>
                </div>
            </div>

            {/* Bento Grid Row 1: 8-Col Funnel Chart + 4-Col Volume & Payment Breakdown */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <BentoCard
                    title="Alur Omzet & Laba Toko (Data Riil)"
                    showMoreButton
                    onMoreClick={() => router.visit(financeQueryUrl)}
                    className="flex flex-col justify-between overflow-hidden lg:col-span-8"
                >
                    <div className="relative pt-2">
                        <div className="grid grid-cols-5 gap-2 sm:gap-3">
                            {funnelStages.map((stage, idx) => {
                                const isActive = idx === activeStageIdx;

                                return (
                                    <button
                                        key={stage.key}
                                        type="button"
                                        onClick={() => setActiveStageIdx(idx)}
                                        className={cn(
                                            'group relative flex flex-col justify-between rounded-2xl px-1.5 pt-2 text-left transition-all sm:px-2.5',
                                            isActive
                                                ? 'bg-gradient-to-b from-blue-500/8 via-blue-500/6 to-transparent dark:from-blue-400/12'
                                                : 'hover:bg-surface-subtle/60',
                                        )}
                                    >
                                        <div className="mb-3 space-y-0.5">
                                            <p
                                                className={cn(
                                                    'truncate text-[10px] sm:text-[11px]',
                                                    isActive
                                                        ? 'font-medium text-foreground'
                                                        : 'text-muted-foreground',
                                                )}
                                            >
                                                {stage.label}
                                            </p>
                                            <p
                                                className={cn(
                                                    'truncate text-xs font-medium tabular-nums sm:text-[16px]',
                                                    isActive
                                                        ? 'text-foreground'
                                                        : 'text-muted-foreground/80',
                                                )}
                                            >
                                                {stage.displayValue}
                                            </p>
                                        </div>

                                        <div className="flex h-36 items-end sm:h-44">
                                            <div className="relative flex w-full flex-col items-center">
                                                <span
                                                    className={cn(
                                                        'mb-1.5 h-1 w-5 rounded-full transition-colors',
                                                        isActive ? 'bg-blue-600' : 'bg-blue-400/70',
                                                    )}
                                                />
                                                <div
                                                    className={cn(
                                                        'w-full rounded-t-lg transition-all duration-300',
                                                        isActive
                                                            ? 'bg-funnel-active shadow-[0_6px_20px_rgba(37,99,235,0.3)]'
                                                            : 'bg-hatch-funnel opacity-85 group-hover:opacity-100',
                                                    )}
                                                    style={{
                                                        height: `${Math.round(stage.heightPct * 1.3)}px`,
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>

                        <div className="mt-2 flex justify-center">
                            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card/95 px-3.5 py-1.5 text-xs shadow-[0_6px_20px_rgba(17,19,24,0.08)] backdrop-blur-md">
                                <span className="h-2 w-2 rounded-full bg-blue-600" />
                                <span className="font-semibold text-foreground">
                                    {activeStage.label}:
                                </span>
                                <span className="text-muted-foreground">{activeStage.detail}</span>
                            </div>
                        </div>

                        {/* Frosted AI Nota & Quick Settings Strip */}
                        <div className="frosted-ai-bar mt-4 rounded-2xl border border-blue-200/60 p-3 dark:border-blue-500/20">
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-blue-950/80 dark:text-blue-200">
                                <span className="inline-flex items-center gap-1.5">
                                    <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                                    <span>Pipeline Stok Masuk & Vision AI Nota</span>
                                </span>
                                <div className="flex items-center gap-3">
                                    <Link
                                        href="/settings?tab=ai"
                                        className="inline-flex items-center gap-1 text-blue-700 hover:underline dark:text-blue-300"
                                    >
                                        <Settings className="h-3 w-3" />
                                        <span>Pengaturan AI</span>
                                    </Link>
                                    <Link
                                        href="/stock-in"
                                        className="font-semibold text-blue-700 hover:underline dark:text-blue-300"
                                    >
                                        Buka Stok Masuk →
                                    </Link>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-card px-3.5 py-2.5 text-[13px] text-foreground shadow-2xs">
                                <span>
                                    Model aktif:{' '}
                                    <code className="font-mono text-xs font-semibold text-primary">
                                        {liveMetrics?.ai_model ?? 'gemini-3.5-flash-lite'}
                                    </code>{' '}
                                    — otomatis mendaftarkan produk baru & menandai
                                </span>
                                <Link
                                    href="/stock-in"
                                    className="rounded-md border border-amber-300/80 bg-amber-100/90 px-1.5 py-0.5 text-xs font-medium text-amber-900 hover:opacity-85 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200"
                                >
                                    /konfirmasi-isi-dus
                                </Link>
                                <span>&</span>
                                <Link
                                    href="/stock-in"
                                    className="rounded-md border border-amber-300/80 bg-amber-100/90 px-1.5 py-0.5 text-xs font-medium text-amber-900 hover:opacity-85 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200"
                                >
                                    /cek-harga-jual
                                </Link>
                            </div>
                        </div>
                    </div>
                </BentoCard>

                {/* Right Card: Real Payment Method Breakdown */}
                <BentoCard
                    title="Volume Pembayaran"
                    showMoreButton
                    onMoreClick={() => router.visit(financeQueryUrl)}
                    className="flex flex-col justify-between lg:col-span-4"
                >
                    <div>
                        <div className="mb-6 flex flex-wrap items-center gap-3">
                            <span className="text-[30px] font-medium leading-none tracking-[-0.04em] tabular-nums text-foreground sm:text-[36px]">
                                {formatRupiah(totalPaymentVol)}
                            </span>
                            <DeltaPill
                                label={`${revDeltaPct >= 0 ? '+' : ''}${revDeltaPct}%`}
                                direction={
                                    revDeltaPct > 0 ? 'up' : revDeltaPct < 0 ? 'down' : 'neutral'
                                }
                            />
                        </div>

                        <div className="border-t border-border pt-5">
                            <div className="space-y-5">
                                <HatchedProgressBar
                                    label={`Tunai (${cashPct}%)`}
                                    valueText={formatRupiah(cashSales)}
                                    percent={Math.max(cashSales > 0 ? 6 : 0, cashPct)}
                                    variant="green"
                                />
                                <HatchedProgressBar
                                    label={`QRIS Statis (${qrisPct}%)`}
                                    valueText={formatRupiah(qrisSales)}
                                    percent={Math.max(qrisSales > 0 ? 6 : 0, qrisPct)}
                                    variant="blue"
                                />
                                <HatchedProgressBar
                                    label={`Kasbon / Piutang (${debtPct}%)`}
                                    valueText={formatRupiah(debtSales)}
                                    percent={Math.max(debtSales > 0 ? 6 : 0, debtPct)}
                                    variant="pink"
                                />
                            </div>
                        </div>
                    </div>

                    <div className="mt-5 flex items-center justify-between border-t border-border pt-3 text-xs">
                        <span className="text-muted-foreground">
                            {txCount === 0
                                ? 'Belum ada penjualan pada periode ini'
                                : `${txCount} transaksi selesai`}
                        </span>
                        <Link
                            href={financeQueryUrl}
                            className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                        >
                            <BarChart3 className="h-3.5 w-3.5" />
                            <span>Detail Laba Rugi</span>
                        </Link>
                    </div>
                </BentoCard>
            </div>

            {/* Bento Grid Row 2 */}
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
                <BentoCard
                    title="Margin Kotor"
                    showMoreButton
                    onMoreClick={() => router.visit(financeQueryUrl)}
                    className="lg:col-span-3"
                >
                    <div className="relative flex h-48 flex-col justify-between pt-2">
                        <div className="flex flex-col items-center gap-1">
                            <span className="text-3xl font-semibold tabular-nums text-foreground">
                                {marginPct.toFixed(1)}%
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                                Laba Kotor: {formatRupiah(grossProfit)}
                            </span>
                        </div>

                        <svg
                            viewBox="0 0 220 100"
                            className="h-24 w-full overflow-visible"
                            aria-label="Grafik tren margin"
                        >
                            <defs>
                                <linearGradient id="marginPinkFill" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#EC4899" stopOpacity="0.22" />
                                    <stop offset="100%" stopColor="#EC4899" stopOpacity="0.01" />
                                </linearGradient>
                            </defs>
                            <path
                                d="M 5 75 H 40 V 62 H 75 V 48 H 110 V 54 H 145 V 32 H 180 V 42 H 215 V 95 H 5 Z"
                                fill="url(#marginPinkFill)"
                            />
                            <path
                                d="M 5 75 H 40 V 62 H 75 V 48 H 110 V 54 H 145 V 32 H 180 V 42 H 215"
                                fill="none"
                                stroke="#DB2777"
                                strokeWidth="2.2"
                                strokeLinejoin="round"
                            />
                        </svg>

                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                            <span>Arus Kas Bersih:</span>
                            <span className="font-mono font-semibold text-foreground">
                                {compactRupiah(
                                    Number(liveMetrics?.cash_flow.net_operating_cash_flow ?? 0),
                                )}
                            </span>
                        </div>
                    </div>
                </BentoCard>

                <div className="flex flex-col gap-4 lg:col-span-5">
                    <BentoCard
                        title="Transaksi Selesai"
                        showMoreButton
                        onMoreClick={() => router.visit('/pos')}
                        className="flex-1"
                    >
                        <div className="flex items-end justify-between gap-3">
                            <div>
                                <span className="text-[32px] font-medium leading-none tracking-[-0.04em] tabular-nums text-foreground">
                                    {txCount}
                                </span>
                                <p className="mt-1 text-xs text-muted-foreground">
                                    Retur: {liveMetrics?.alerts.returns_count ?? 0} nota
                                </p>
                            </div>

                            <div className="flex items-end gap-1.5">
                                {txDots.map((height, colIdx) => (
                                    <div key={colIdx} className="flex flex-col gap-1">
                                        {Array.from({ length: height }).map((_, dotIdx) => (
                                            <span
                                                key={dotIdx}
                                                className={cn(
                                                    'h-2 w-2 rounded-full',
                                                    colIdx === txDots.length - 1
                                                        ? 'bg-emerald-500'
                                                        : 'bg-emerald-500/35',
                                                )}
                                            />
                                        ))}
                                    </div>
                                ))}
                            </div>

                            <div className="text-right">
                                <p className="text-[11px] text-muted-foreground">vs periode lalu</p>
                                <p className="text-sm font-semibold tabular-nums text-foreground">
                                    {txDelta >= 0 ? `+${txDelta}` : txDelta}
                                </p>
                            </div>
                        </div>
                    </BentoCard>

                    <BentoCard
                        title="Pelanggan & Saldo Kasbon"
                        showMoreButton
                        onMoreClick={() => router.visit('/kasbon')}
                        className="flex-1"
                    >
                        <div className="flex items-end justify-between gap-3">
                            <div>
                                <span className="text-[32px] font-medium leading-none tracking-[-0.04em] tabular-nums text-foreground">
                                    {liveMetrics?.customers_count ?? 0}
                                </span>
                                <p className="mt-1 text-xs text-muted-foreground">
                                    Pelanggan terdaftar
                                </p>
                            </div>

                            <div className="text-right">
                                <p className="text-[11px] text-muted-foreground">
                                    Total Piutang Aktif
                                </p>
                                <p className="font-mono text-sm font-bold tabular-nums text-pink-600 dark:text-pink-400">
                                    {formatRupiah(liveMetrics?.active_debt_total ?? 0)}
                                </p>
                                <Link
                                    href="/kasbon"
                                    className="text-[11px] font-semibold text-primary hover:underline"
                                >
                                    Kelola Kasbon →
                                </Link>
                            </div>
                        </div>
                    </BentoCard>
                </div>

                {/* 4-Col Signature Luminous Glass Insight Card */}
                <section className="insight-mesh-card relative flex min-h-[260px] flex-col justify-between overflow-hidden rounded-[22px] p-6 text-slate-900 dark:text-white lg:col-span-4">
                    <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/55 blur-2xl dark:bg-sky-400/15"
                    />

                    <div className="relative flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-600/15 bg-white/80 px-3 py-1 text-xs font-medium text-blue-700 shadow-2xs backdrop-blur-md dark:border-white/20 dark:bg-white/10 dark:text-sky-200">
                            <Sparkles className="h-3.5 w-3.5" />
                            <span>{currentSlide.badge}</span>
                        </span>
                        <button
                            type="button"
                            onClick={() => void refreshRustHealth()}
                            disabled={checkingRust}
                            className="inline-flex items-center gap-1 rounded-full border border-slate-900/10 bg-white/75 px-2.5 py-1 text-[11px] font-medium text-slate-700 backdrop-blur-md transition-colors hover:bg-white dark:border-white/20 dark:bg-white/10 dark:text-white/90 dark:hover:bg-white/20"
                        >
                            <RefreshCw
                                className={cn('h-3 w-3', checkingRust && 'animate-spin')}
                            />
                            <span>Cek Rust</span>
                        </button>
                    </div>

                    <div className="relative my-5 space-y-2">
                        <p className="text-[40px] font-medium leading-none tracking-[-0.04em] tabular-nums text-blue-700 dark:text-white">
                            {currentSlide.metric}
                        </p>
                        <h3 className="text-[16px] font-semibold leading-snug text-slate-900 dark:text-white">
                            {currentSlide.headline}
                        </h3>
                        <p className="text-[12.5px] leading-relaxed text-slate-600 dark:text-slate-300">
                            {currentSlide.detail}
                        </p>
                    </div>

                    <div className="relative grid grid-cols-3 gap-2">
                        {insightSlides.map((slide, idx) => (
                            <button
                                key={slide.badge}
                                type="button"
                                aria-label={`Slide ${slide.badge}`}
                                onClick={() => setActiveSlide(idx)}
                                className={cn(
                                    'h-1.5 rounded-full transition-all',
                                    idx === activeSlide
                                        ? 'bg-slate-900 dark:bg-white'
                                        : 'bg-slate-900/15 hover:bg-slate-900/35 dark:bg-white/25 dark:hover:bg-white/50',
                                )}
                            />
                        ))}
                    </div>
                </section>
            </div>

            {/* Bento Row 3: Utang Dagang (Supplier Payables) & Tanggal Jatuh Tempo */}
            {liveMetrics?.payables && (
                <BentoCard
                    title="Utang Dagang (Pembelian Kredit) & Jatuh Tempo"
                    action={
                        <div className="flex flex-wrap items-center gap-3">
                            <Link
                                href="/stock-in"
                                className="text-xs font-semibold text-muted-foreground hover:text-foreground"
                            >
                                + Input Pembelian
                            </Link>
                            <Link
                                href="/finance?tab=payables"
                                className="text-xs font-semibold text-primary hover:underline"
                            >
                                Kelola & Lunasi Utang
                            </Link>
                        </div>
                    }
                    className="mt-4"
                >
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                        {/* Summary KPIs */}
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-5">
                            <div className="rounded-2xl border border-border bg-surface-subtle/60 p-4">
                                <p className="text-xs font-medium text-muted-foreground">
                                    Total Utang Dagang Aktif
                                </p>
                                <p
                                    className={cn(
                                        'mt-1.5 font-mono text-2xl font-bold tracking-[-0.03em] tabular-nums',
                                        liveMetrics.payables.total_unpaid > 0
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : 'text-emerald-700 dark:text-emerald-400',
                                    )}
                                >
                                    {formatRupiah(liveMetrics.payables.total_unpaid)}
                                </p>
                                <p className="mt-1.5 text-[11px] text-muted-foreground">
                                    {liveMetrics.payables.unpaid_count === 0
                                        ? 'Semua nota pembelian lunas'
                                        : `${liveMetrics.payables.unpaid_count} nota pembelian belum lunas`}
                                </p>
                            </div>

                            <div className="rounded-2xl border border-border bg-surface-subtle/60 p-4">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-medium text-muted-foreground">
                                        Jatuh Tempo Terdekat
                                    </p>
                                    <CalendarClock
                                        className={cn(
                                            'h-4 w-4',
                                            liveMetrics.payables.overdue_count > 0
                                                ? 'text-rose-600 dark:text-rose-400'
                                                : 'text-amber-600 dark:text-amber-400',
                                        )}
                                        aria-hidden="true"
                                    />
                                </div>
                                <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-foreground">
                                    {liveMetrics.payables.next_due_date
                                        ? formatIndoDate(liveMetrics.payables.next_due_date)
                                        : 'Tidak ada'}
                                </p>
                                <p className="mt-1.5 truncate text-[11px] text-muted-foreground">
                                    {liveMetrics.payables.overdue_count > 0 ? (
                                        <span className="font-semibold text-rose-600 dark:text-rose-400">
                                            {liveMetrics.payables.overdue_count} nota lewat jatuh tempo ({formatRupiah(liveMetrics.payables.overdue_total)})
                                        </span>
                                    ) : liveMetrics.payables.next_due_supplier ? (
                                        `Supplier: ${liveMetrics.payables.next_due_supplier}`
                                    ) : (
                                        'Belum ada tagihan tempo berjalan'
                                    )}
                                </p>
                            </div>
                        </div>

                        {/* Upcoming Due Dates List */}
                        <div className="lg:col-span-7">
                            {liveMetrics.payables.upcoming.length === 0 ? (
                                <div className="flex h-full min-h-[110px] flex-col items-center justify-center rounded-2xl border border-dashed border-border p-4 text-center">
                                    <CheckCircle2
                                        className="mb-1.5 h-6 w-6 text-emerald-600 dark:text-emerald-400"
                                        aria-hidden="true"
                                    />
                                    <p className="text-xs font-semibold text-foreground">
                                        Tidak ada utang dagang belum lunas
                                    </p>
                                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                                        Pembelian dengan metode Kredit akan otomatis muncul beserta tanggal jatuh temponya di sini.
                                    </p>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {liveMetrics.payables.upcoming.slice(0, 4).map((ap) => {
                                        const dueBadge =
                                            ap.is_overdue && ap.days_until_due !== null
                                                ? `Lewat ${Math.abs(ap.days_until_due)} hari`
                                                : ap.days_until_due === 0
                                                  ? 'Jatuh tempo hari ini'
                                                  : ap.days_until_due !== null
                                                    ? `${ap.days_until_due} hari lagi`
                                                    : 'Tanpa tempo';

                                        return (
                                            <Link
                                                key={ap.id}
                                                href="/finance?tab=payables"
                                                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-surface-subtle/50 px-3.5 py-2.5 transition-colors hover:bg-surface-subtle"
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <span className="truncate text-xs font-bold text-foreground">
                                                            {ap.supplier_name}
                                                        </span>
                                                        <span className="font-mono text-[10px] text-muted-foreground">
                                                            {ap.supplier_invoice_no ?? ap.receipt_number}
                                                        </span>
                                                    </div>
                                                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                                                        Jatuh tempo:{' '}
                                                        <strong className="font-mono text-foreground">
                                                            {formatIndoDate(ap.due_date)}
                                                        </strong>
                                                        {ap.arrived_date
                                                            ? ` · Tiba ${formatIndoDate(ap.arrived_date)}`
                                                            : ''}
                                                    </p>
                                                </div>

                                                <div className="flex items-center gap-2.5 text-right">
                                                    <span
                                                        className={cn(
                                                            'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold',
                                                            ap.is_overdue
                                                                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                                                : ap.days_until_due !== null &&
                                                                    ap.days_until_due <= 7
                                                                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                                                  : 'bg-card text-muted-foreground',
                                                        )}
                                                    >
                                                        {ap.is_overdue && (
                                                            <AlertTriangle
                                                                className="h-3 w-3"
                                                                aria-hidden="true"
                                                            />
                                                        )}
                                                        <span>{dueBadge}</span>
                                                    </span>
                                                    <span className="font-mono text-xs font-bold tabular-nums text-foreground">
                                                        {formatRupiah(Number(ap.remaining_amount))}
                                                    </span>
                                                </div>
                                            </Link>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                </BentoCard>
            )}

            {/* Live System Health Strip */}
            <BentoCard
                title="Kesehatan Sistem & Engine Komputasi"
                action={
                    <Link
                        href="/settings"
                        className="text-xs font-semibold text-primary hover:underline"
                    >
                        Buka Pengaturan →
                    </Link>
                }
                className="mt-4"
            >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="flex items-start gap-3 rounded-2xl bg-surface-subtle p-3.5">
                        <Database className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">Skema Domain</p>
                            <p className="text-sm font-semibold tabular-nums text-foreground">
                                {systemStatus.domainTablesCount} /{' '}
                                {systemStatus.domainTablesExpected} Tabel Aktif
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                                Driver: {systemStatus.databaseDriver}
                            </p>
                        </div>
                    </div>

                    <Link
                        href="/users"
                        className="flex items-start gap-3 rounded-2xl bg-surface-subtle p-3.5 transition-colors hover:bg-surface-subtle/70"
                    >
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                        <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">Tim & Katalog Toko</p>
                            <p className="text-sm font-semibold tabular-nums text-foreground">
                                {systemStatus.usersCount} Akun · {liveMetrics?.products_count ?? 0}{' '}
                                Produk
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                                {systemStatus.unitsCount} satuan · {systemStatus.categoriesCount}{' '}
                                kategori
                            </p>
                        </div>
                    </Link>

                    <div className="flex items-start gap-3 rounded-2xl bg-surface-subtle p-3.5">
                        <Server className="mt-0.5 h-4 w-4 shrink-0 text-pink-600 dark:text-pink-400" />
                        <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">Driver Tanpa Redis</p>
                            <p className="text-sm font-semibold text-foreground">
                                Cache / Queue / Session
                            </p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                                {systemStatus.cacheDriver} / {systemStatus.queueDriver} /{' '}
                                {systemStatus.sessionDriver}
                            </p>
                        </div>
                    </div>

                    <div className="flex items-start gap-3 rounded-2xl bg-surface-subtle p-3.5">
                        {rustStatus.online ? (
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                        )}
                        <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">Rust Sidecar (:8081)</p>
                            <p className="text-sm font-semibold text-foreground">
                                {rustStatus.online ? 'Terhubung (OK)' : 'Mode Fallback PHP'}
                            </p>
                            <p className="truncate text-[11px] text-muted-foreground">
                                {rustStatus.online
                                    ? `v${rustStatus.version} · uptime ${rustStatus.uptime_seconds}s`
                                    : 'Parser lokal aktif'}
                            </p>
                        </div>
                    </div>
                </div>
            </BentoCard>
        </AppShell>
    );
}
