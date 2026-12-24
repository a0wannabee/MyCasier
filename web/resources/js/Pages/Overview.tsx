import { BentoCard } from '@/Components/ui/BentoCard';
import { DeltaPill } from '@/Components/ui/DeltaPill';
import { HatchedProgressBar } from '@/Components/ui/HatchedProgressBar';
import { AppShell } from '@/Layouts/AppShell';
import { cn, formatRupiah } from '@/lib/utils';
import type { RustHealthStatus, SystemStatus } from '@/types';
import { Head, Link } from '@inertiajs/react';
import {
    Calendar,
    CheckCircle2,
    ChevronDown,
    Database,
    Link2,
    Plus,
    RefreshCw,
    Server,
    Sparkles,
    XCircle,
} from 'lucide-react';
import { useState } from 'react';

interface OverviewProps {
    systemStatus: SystemStatus;
}

interface FunnelStage {
    key: string;
    label: string;
    displayValue: string;
    heightPct: number;
    detail: string;
}

const FUNNEL_STAGES: FunnelStage[] = [
    {
        key: 'gross',
        label: 'Omzet Kotor',
        displayValue: 'Rp 45,2 jt',
        heightPct: 92,
        detail: '1.284 struk | Sebelum diskon & retur',
    },
    {
        key: 'net',
        label: 'Omzet Bersih',
        displayValue: 'Rp 41,5 jt',
        heightPct: 74,
        detail: 'Retur excl. pajak: Rp 1,1 jt | Margin 21,4%',
    },
    {
        key: 'cogs',
        label: 'HPP Terjual',
        displayValue: 'Rp 32,6 jt',
        heightPct: 58,
        detail: 'Snapshot Moving Avg 4 desimal | 0 item tanpa HPP',
    },
    {
        key: 'gross_profit',
        label: 'Laba Kotor',
        displayValue: 'Rp 8,9 jt',
        heightPct: 40,
        detail: 'Laba Kotor 21,4% dari Omzet Bersih',
    },
    {
        key: 'net_profit',
        label: 'Laba Bersih',
        displayValue: 'Rp 6,4 jt',
        heightPct: 26,
        detail: 'Setelah biaya operasional & stok rusak',
    },
];

const TRANSACTION_DOTS = [1, 2, 1, 2, 4, 2, 1, 2, 1, 1];
const CUSTOMER_DOTS = [1, 1, 2, 1, 2, 4, 1, 2, 1, 1];

export default function Overview({ systemStatus }: OverviewProps) {
    const [activeStageIdx, setActiveStageIdx] = useState(2);
    const [activeSlide, setActiveSlide] = useState(0);
    const [rustStatus, setRustStatus] = useState<RustHealthStatus>(
        systemStatus.rustEngine,
    );
    const [checkingRust, setCheckingRust] = useState(false);

    const refreshRustHealth = async () => {
        setCheckingRust(true);
        try {
            const res = await fetch('/api/system/rust-health', {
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

    const insightSlides = [
        {
            badge: 'Fondasi Hari 1',
            metric: `${systemStatus.domainTablesCount}/${systemStatus.domainTablesExpected}`,
            headline: 'Tabel Domain PostgreSQL & Seeders Aktif',
            detail: `Driver ${systemStatus.databaseDriver.toUpperCase()} (tanpa Redis: cache/queue/session = ${systemStatus.cacheDriver}), ${systemStatus.rolesCount} role, ${systemStatus.permissionsCount} izin, ${systemStatus.unitsCount} satuan.`,
        },
        {
            badge: 'Rust Sidecar',
            metric: rustStatus.online ? 'ONLINE' : 'STANDBY',
            headline: rustStatus.online
                ? `Axum v${rustStatus.version ?? '0.1.0'} terhubung di :8081`
                : 'Rust Engine siap diaktifkan via Docker / Cargo',
            detail: rustStatus.online
                ? 'Constant-time X-Internal-Token terverifikasi. Siap untuk Excel (Hari 3) & Vision AI (Hari 4).'
                : rustStatus.error ??
                  'Jalankan docker compose -f docker-compose.dev.yml up -d atau cargo run di folder rust-engine.',
        },
        {
            badge: 'Insight Toko',
            metric: '75%',
            headline: 'Rasio Pembayaran Tunai & QRIS Terkendali',
            detail: 'Preview desain Soft Bento v1.5 dengan font self-hosted, arsir diagonal, dan 3 viewport responsif.',
        },
    ];

    const currentSlide = insightSlides[activeSlide];
    const activeStage = FUNNEL_STAGES[activeStageIdx];

    return (
        <AppShell>
            <Head title="Overview" />

            {/* Top Page Header + Filter Pills (Matches Reference) */}
            <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-center gap-3">
                    <h1 className="text-[28px] font-medium tracking-[-0.03em] text-foreground md:text-[32px]">
                        Overview
                    </h1>
                    <button
                        type="button"
                        onClick={refreshRustHealth}
                        title="Cek ulang koneksi Rust Sidecar"
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
                    >
                        <Link2 className="h-3.5 w-3.5" />
                    </button>
                </div>

                {/* Filter Controls Pill Group */}
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center overflow-hidden rounded-[14px] border border-border bg-card text-[13px] shadow-2xs">
                        <button
                            type="button"
                            className="flex items-center gap-2 px-3 py-2 font-medium text-foreground transition-colors hover:bg-surface-subtle"
                        >
                            <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                            <span>01 Des – 24 Des</span>
                            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                        </button>
                        <span className="hidden bg-surface-subtle px-2.5 py-2 text-xs text-muted-foreground sm:inline">
                            dibanding
                        </span>
                        <button
                            type="button"
                            className="hidden items-center gap-2 px-3 py-2 font-medium text-foreground transition-colors hover:bg-surface-subtle sm:flex"
                        >
                            <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                            <span>01 Nov – 30 Nov</span>
                            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                        </button>
                    </div>

                    <button
                        type="button"
                        className="flex items-center gap-1.5 rounded-[14px] border border-border bg-surface-subtle px-3.5 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-card"
                    >
                        <span>Harian</span>
                        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>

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
                {/* Main Funnel / Alur Keuangan Card (8 Cols) */}
                <BentoCard
                    title="Alur Omzet & Laba Toko"
                    showMoreButton
                    className="flex flex-col justify-between overflow-hidden lg:col-span-8"
                >
                    <div className="relative pt-2">
                        {/* Interactive 5-Column Hatched Funnel */}
                        <div className="grid grid-cols-5 gap-2 sm:gap-3">
                            {FUNNEL_STAGES.map((stage, idx) => {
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
                                                    'truncate text-xs font-medium tabular-nums sm:text-[17px]',
                                                    isActive
                                                        ? 'text-foreground'
                                                        : 'text-muted-foreground/80',
                                                )}
                                            >
                                                {stage.displayValue}
                                            </p>
                                        </div>

                                        {/* Bar Column */}
                                        <div className="flex h-36 items-end sm:h-44">
                                            <div className="relative flex w-full flex-col items-center">
                                                {/* Small top pill cap (Reference detail) */}
                                                <span
                                                    className={cn(
                                                        'mb-1.5 h-1 w-5 rounded-full transition-colors',
                                                        isActive
                                                            ? 'bg-blue-600'
                                                            : 'bg-blue-400/70',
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

                        {/* Floating Glass Tooltip for Active Bar */}
                        <div className="mt-2 flex justify-center">
                            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card/95 px-3.5 py-1.5 text-xs shadow-[0_6px_20px_rgba(17,19,24,0.08)] backdrop-blur-md">
                                <span className="h-2 w-2 rounded-full bg-blue-600" />
                                <span className="font-semibold text-foreground">
                                    {activeStage.label}:
                                </span>
                                <span className="text-muted-foreground">
                                    {activeStage.detail}
                                </span>
                            </div>
                        </div>

                        {/* Signature Frosted AI Nota Strip (Reference Bottom Banner) */}
                        <div className="frosted-ai-bar mt-4 rounded-2xl border border-blue-200/60 p-3 dark:border-blue-500/20">
                            <div className="mb-2 flex items-center justify-between text-xs font-medium text-blue-950/80 dark:text-blue-200">
                                <span className="inline-flex items-center gap-1.5">
                                    <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                                    <span>Ringkasan Pipeline Stok & AI Nota Supplier</span>
                                </span>
                                <Link
                                    href="/stock-in"
                                    className="text-blue-700 hover:underline dark:text-blue-300"
                                >
                                    Buka Stok Masuk
                                </Link>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-card px-3.5 py-2.5 text-[13px] text-foreground shadow-2xs">
                                <span>
                                    Foto nota supplier akan diekstrak oleh Rust Sidecar (
                                    <code className="font-mono text-xs">gemini-3.8-flash</code>) lalu
                                    menandai
                                </span>
                                <span className="rounded-md border border-amber-300/80 bg-amber-100/90 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200">
                                    /konfirmasi-isi-dus
                                </span>
                                <span>&</span>
                                <span className="rounded-md border border-amber-300/80 bg-amber-100/90 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200">
                                    /cek-harga-jual
                                </span>
                            </div>
                        </div>
                    </div>
                </BentoCard>

                {/* Right Card: Gross Volume / Metode Bayar Arsir Diagonal (4 Cols) */}
                <BentoCard
                    title="Volume Penjualan"
                    showMoreButton
                    className="flex flex-col justify-between lg:col-span-4"
                >
                    <div>
                        <div className="mb-6 flex flex-wrap items-center gap-3">
                            <span className="text-[32px] font-medium leading-none tracking-[-0.04em] tabular-nums text-foreground sm:text-[38px]">
                                {formatRupiah(41540000)}
                            </span>
                            <DeltaPill label="15%" direction="up" />
                        </div>

                        <div className="border-t border-border pt-5">
                            <div className="space-y-5">
                                <HatchedProgressBar
                                    label="Tunai (Cash)"
                                    valueText={formatRupiah(26800000)}
                                    percent={65}
                                    variant="green"
                                />
                                <HatchedProgressBar
                                    label="QRIS Statis"
                                    valueText={formatRupiah(10400000)}
                                    percent={25}
                                    variant="blue"
                                />
                                <HatchedProgressBar
                                    label="Kasbon / Piutang"
                                    valueText={formatRupiah(4340000)}
                                    percent={15}
                                    variant="pink"
                                />
                            </div>
                        </div>
                    </div>

                    <p className="mt-5 text-[11.5px] text-muted-foreground">
                        * Angka di atas adalah data pratinjau desain Hari 1. Data transaksi riil
                        terhubung pada Hari 5–7.
                    </p>
                </BentoCard>
            </div>

            {/* Bento Grid Row 2: 3-Col Margin Step Chart + 5-Col Dot-Matrix Cards + 4-Col Gradient Insight Card */}
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
                {/* 3-Col Step-Line Margin Card (Matches Retention Reference) */}
                <BentoCard title="Margin Harian" showMoreButton className="lg:col-span-3">
                    <div className="relative flex h-48 flex-col justify-between pt-4">
                        <div className="flex justify-center">
                            <DeltaPill label="21,4%" direction="neutral" />
                        </div>

                        <svg
                            viewBox="0 0 220 120"
                            className="h-32 w-full overflow-visible"
                            aria-label="Grafik tren margin harian"
                        >
                            <defs>
                                <linearGradient id="marginPinkFill" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#EC4899" stopOpacity="0.22" />
                                    <stop offset="100%" stopColor="#EC4899" stopOpacity="0.01" />
                                </linearGradient>
                            </defs>
                            <path
                                d="M 5 85 H 35 V 68 H 65 V 46 H 95 V 55 H 125 V 24 H 155 V 38 H 185 V 72 H 215 V 115 H 5 Z"
                                fill="url(#marginPinkFill)"
                            />
                            <path
                                d="M 5 85 H 35 V 68 H 65 V 46 H 95 V 55 H 125 V 24 H 155 V 38 H 185 V 72 H 215"
                                fill="none"
                                stroke="#DB2777"
                                strokeWidth="2.2"
                                strokeLinejoin="round"
                            />
                            <circle cx="125" cy="24" r="3.5" fill="#DB2777" />
                        </svg>

                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                            <span>Sen</span>
                            <span>Sel</span>
                            <span>Rab</span>
                            <span>Kam</span>
                            <span>Jum</span>
                            <span>Sab</span>
                        </div>
                    </div>
                </BentoCard>

                {/* 5-Col Stacked Dot-Matrix Cards (Transactions & Customers/Kasbon) */}
                <div className="flex flex-col gap-4 lg:col-span-5">
                    <BentoCard title="Transaksi" showMoreButton className="flex-1">
                        <div className="flex items-end justify-between gap-3">
                            <span className="text-[32px] font-medium leading-none tracking-[-0.04em] tabular-nums text-foreground">
                                1.284
                            </span>

                            <div className="flex flex-col items-center gap-2">
                                <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground shadow-2xs">
                                    Puncak: Sab
                                </span>
                                <div className="flex items-end gap-1.5">
                                    {TRANSACTION_DOTS.map((height, colIdx) => (
                                        <div key={colIdx} className="flex flex-col gap-1">
                                            {Array.from({ length: height }).map((_, dotIdx) => (
                                                <span
                                                    key={dotIdx}
                                                    className={cn(
                                                        'h-2 w-2 rounded-full',
                                                        colIdx === 4
                                                            ? 'bg-emerald-500'
                                                            : 'bg-emerald-500/35',
                                                    )}
                                                />
                                            ))}
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className="text-right">
                                <p className="text-[11px] text-muted-foreground">vs lalu</p>
                                <p className="text-sm font-semibold tabular-nums text-foreground">
                                    +142
                                </p>
                            </div>
                        </div>
                    </BentoCard>

                    <BentoCard title="Pelanggan & Kasbon" showMoreButton className="flex-1">
                        <div className="flex items-end justify-between gap-3">
                            <span className="text-[32px] font-medium leading-none tracking-[-0.04em] tabular-nums text-foreground">
                                186
                            </span>

                            <div className="flex flex-col items-center gap-2">
                                <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground shadow-2xs">
                                    Tertinggi: Kam
                                </span>
                                <div className="flex items-end gap-1.5">
                                    {CUSTOMER_DOTS.map((height, colIdx) => (
                                        <div key={colIdx} className="flex flex-col gap-1">
                                            {Array.from({ length: height }).map((_, dotIdx) => (
                                                <span
                                                    key={dotIdx}
                                                    className={cn(
                                                        'h-2 w-2 rounded-full',
                                                        colIdx === 5
                                                            ? 'bg-blue-600'
                                                            : 'bg-blue-500/35',
                                                    )}
                                                />
                                            ))}
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className="text-right">
                                <p className="text-[11px] text-muted-foreground">vs lalu</p>
                                <p className="text-sm font-semibold tabular-nums text-foreground">
                                    +24
                                </p>
                            </div>
                        </div>
                    </BentoCard>
                </div>

                {/* 4-Col Signature Luminous Glass Insight Card (Light & Dark Optimized) */}
                <section className="insight-mesh-card relative flex min-h-[260px] flex-col justify-between overflow-hidden rounded-[22px] p-6 text-slate-900 dark:text-white lg:col-span-4">
                    {/* Subtle geometric glass highlight ribbon */}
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
                            onClick={refreshRustHealth}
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
                        <p className="text-[44px] font-medium leading-none tracking-[-0.04em] tabular-nums text-blue-700 dark:text-white">
                            {currentSlide.metric}
                        </p>
                        <h3 className="text-[16px] font-semibold leading-snug text-slate-900 dark:text-white">
                            {currentSlide.headline}
                        </h3>
                        <p className="text-[12.5px] leading-relaxed text-slate-600 dark:text-slate-300">
                            {currentSlide.detail}
                        </p>
                    </div>

                    {/* Interactive Slide Bars */}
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

            {/* Day-1 Live System Verification Strip */}
            <BentoCard
                title="Status Fondasi Hari 1 (Live Backend & Sidecar Check)"
                className="mt-4"
            >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="flex items-start gap-3 rounded-2xl bg-surface-subtle p-3.5">
                        <Database className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">Skema Domain</p>
                            <p className="text-sm font-semibold tabular-nums text-foreground">
                                {systemStatus.domainTablesCount} /{' '}
                                {systemStatus.domainTablesExpected} Tabel Terpasang
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                                Driver aktif: {systemStatus.databaseDriver}
                            </p>
                        </div>
                    </div>

                    <div className="flex items-start gap-3 rounded-2xl bg-surface-subtle p-3.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                        <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">Seeder Awal</p>
                            <p className="text-sm font-semibold tabular-nums text-foreground">
                                {systemStatus.rolesCount} Role · {systemStatus.permissionsCount}{' '}
                                Izin
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                                {systemStatus.usersCount} akun demo · {systemStatus.unitsCount}{' '}
                                satuan · {systemStatus.categoriesCount} kategori
                            </p>
                        </div>
                    </div>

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
                                {rustStatus.online ? 'Terhubung (OK)' : 'Belum Dijalankan'}
                            </p>
                            <p className="truncate text-[11px] text-muted-foreground">
                                {rustStatus.online
                                    ? `v${rustStatus.version} · uptime ${rustStatus.uptime_seconds}s`
                                    : 'Jalankan rust-engine / Docker dev'}
                            </p>
                        </div>
                    </div>
                </div>
            </BentoCard>
        </AppShell>
    );
}
