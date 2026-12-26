import { cn, csrfFetch, formatRupiah } from '@/lib/utils';
import type { ActiveShiftSummary, ClosedShiftSummary } from '@/types';
import {
    ArrowDownCircle,
    ArrowUpCircle,
    CheckCircle2,
    Clock,
    Lock,
    Unlock,
    Wallet,
    X,
} from 'lucide-react';
import { useEffect, useState } from 'react';

interface ShiftModalProps {
    open: boolean;
    activeShift: ActiveShiftSummary | null;
    initialTab?: 'overview' | 'drawer' | 'close';
    onClose: () => void;
    onShiftOpened: (shift: ActiveShiftSummary) => void;
    onShiftUpdated: (shift: ActiveShiftSummary) => void;
    onShiftClosed: (summary: ClosedShiftSummary) => void;
}

const QUICK_OPENING_CASH = [100000, 200000, 300000, 500000];

export function ShiftModal({
    open,
    activeShift,
    initialTab = 'overview',
    onClose,
    onShiftOpened,
    onShiftUpdated,
    onShiftClosed,
}: ShiftModalProps) {
    const [tab, setTab] = useState<'overview' | 'drawer' | 'close'>(initialTab);

    useEffect(() => {
        if (open) {
            setTab(initialTab);
            setError(null);
        }
    }, [open, initialTab]);
    const [openingCash, setOpeningCash] = useState('200000');

    // Drawer log form
    const [logType, setLogType] = useState<'cash_in' | 'cash_out'>('cash_out');
    const [logAmount, setLogAmount] = useState('');
    const [logReason, setLogReason] = useState('');

    // Blind count close shift form
    const [actualClosingCash, setActualClosingCash] = useState('');
    const [closingNotes, setClosingNotes] = useState('');
    const [closedReport, setClosedReport] = useState<ClosedShiftSummary | null>(null);

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (!open) {
        return null;
    }

    const handleOpenShift = async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await csrfFetch('/pos/shifts/open', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ opening_cash: Number(openingCash) || 0 }),
            });
            const json = (await res.json()) as {
                shift?: ActiveShiftSummary;
                message?: string;
                errors?: Record<string, string[]>;
            };
            if (!res.ok || !json.shift) {
                const firstErr = json.errors ? Object.values(json.errors)[0]?.[0] : null;
                setError(firstErr ?? json.message ?? 'Gagal membuka shift.');
                return;
            }
            setClosedReport(null);
            onShiftOpened(json.shift);
            onClose();
        } catch {
            setError('Gagal terhubung ke server.');
        } finally {
            setLoading(false);
        }
    };

    const handleAddDrawerLog = async () => {
        if (!logAmount || !logReason.trim()) {
            setError('Nominal dan keterangan kas laci wajib diisi.');
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const res = await csrfFetch('/pos/shifts/drawer-log', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    type: logType,
                    amount: Number(logAmount),
                    reason: logReason.trim(),
                }),
            });
            const json = (await res.json()) as {
                shift?: ActiveShiftSummary;
                message?: string;
                errors?: Record<string, string[]>;
            };
            if (!res.ok || !json.shift) {
                const firstErr = json.errors ? Object.values(json.errors)[0]?.[0] : null;
                setError(firstErr ?? json.message ?? 'Gagal mencatat mutasi laci.');
                return;
            }
            setLogAmount('');
            setLogReason('');
            onShiftUpdated(json.shift);
            setTab('overview');
        } catch {
            setError('Gagal terhubung ke server.');
        } finally {
            setLoading(false);
        }
    };

    const handleCloseShift = async () => {
        if (actualClosingCash === '') {
            setError('Masukkan hasil hitung fisik uang tunai di laci.');
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const res = await csrfFetch('/pos/shifts/close', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    actual_closing_cash: Number(actualClosingCash),
                    closing_notes: closingNotes.trim() || null,
                }),
            });
            const json = (await res.json()) as {
                closed_shift?: ClosedShiftSummary;
                message?: string;
                errors?: Record<string, string[]>;
            };
            if (!res.ok || !json.closed_shift) {
                const firstErr = json.errors ? Object.values(json.errors)[0]?.[0] : null;
                setError(firstErr ?? json.message ?? 'Gagal menutup shift.');
                return;
            }
            setClosedReport(json.closed_shift);
            setActualClosingCash('');
            setClosingNotes('');
            onShiftClosed(json.closed_shift);
        } catch {
            setError('Gagal terhubung ke server.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
            <div className="bento-card max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
                <div className="mb-4 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                            {activeShift ? <Clock className="h-5 w-5" /> : <Unlock className="h-5 w-5" />}
                        </span>
                        <div>
                            <h3 className="text-[17px] font-bold text-foreground">
                                {closedReport
                                    ? 'Laporan Penutupan Shift'
                                    : activeShift
                                      ? 'Kelola Shift Kasir Aktif'
                                      : 'Buka Shift Kasir'}
                            </h3>
                            <p className="text-xs text-muted-foreground">
                                {closedReport
                                    ? 'Rekonsiliasi Blind Count selesai & tercatat di Audit Log.'
                                    : activeShift
                                      ? `Kasir: ${activeShift.cashier_name}`
                                      : 'Masukkan modal awal uang tunai (uang kembalian) di laci kasir.'}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            setClosedReport(null);
                            onClose();
                        }}
                        aria-label="Tutup modal shift"
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>

                {error && (
                    <div className="mb-4 rounded-xl bg-rose-500/12 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                        {error}
                    </div>
                )}

                {/* Closed Shift Final Reconciliation Report */}
                {closedReport ? (
                    <div className="space-y-4">
                        <div className="grid grid-cols-3 gap-2.5">
                            <div className="rounded-2xl bg-surface-subtle p-3">
                                <p className="text-[11px] text-muted-foreground">Kas Sistem</p>
                                <p className="mt-1 font-mono text-sm font-bold tabular-nums text-foreground">
                                    {formatRupiah(Number(closedReport.expected_closing_cash))}
                                </p>
                            </div>
                            <div className="rounded-2xl bg-surface-subtle p-3">
                                <p className="text-[11px] text-muted-foreground">Kas Fisik</p>
                                <p className="mt-1 font-mono text-sm font-bold tabular-nums text-foreground">
                                    {formatRupiah(Number(closedReport.actual_closing_cash))}
                                </p>
                            </div>
                            <div
                                className={cn(
                                    'rounded-2xl p-3',
                                    Number(closedReport.cash_difference) === 0
                                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                        : Number(closedReport.cash_difference) > 0
                                          ? 'bg-blue-500/12 text-blue-700 dark:text-blue-300'
                                          : 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
                                )}
                            >
                                <p className="text-[11px] opacity-80">Selisih</p>
                                <p className="mt-1 font-mono text-sm font-bold tabular-nums">
                                    {Number(closedReport.cash_difference) > 0 ? '+' : ''}
                                    {formatRupiah(Number(closedReport.cash_difference))}
                                </p>
                            </div>
                        </div>

                        <div className="space-y-1.5 rounded-2xl border border-border p-3.5 text-xs">
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Modal Awal Laci</span>
                                <span className="font-mono font-semibold tabular-nums">
                                    {formatRupiah(Number(closedReport.breakdown.opening_cash))}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">
                                    Penjualan Tunai ({closedReport.breakdown.completed_count} trx)
                                </span>
                                <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                                    +{formatRupiah(Number(closedReport.breakdown.cash_sales))}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Bayar Kasbon Tunai</span>
                                <span className="font-mono font-semibold tabular-nums">
                                    +{formatRupiah(Number(closedReport.breakdown.cash_debt_payments))}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Kas Masuk Laci</span>
                                <span className="font-mono font-semibold tabular-nums">
                                    +{formatRupiah(Number(closedReport.breakdown.cash_in))}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Kas Keluar (Disetujui) / Refund Tunai</span>
                                <span className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                                    -
                                    {formatRupiah(
                                        Number(closedReport.breakdown.cash_out) +
                                            Number(closedReport.breakdown.cash_refunds),
                                    )}
                                </span>
                            </div>
                            {Number(closedReport.breakdown.pending_cash_out ?? 0) > 0 && (
                                <div className="flex justify-between text-amber-700 dark:text-amber-300">
                                    <span>Kas Keluar Menunggu Approval Manajer</span>
                                    <span className="font-mono font-semibold tabular-nums">
                                        {formatRupiah(Number(closedReport.breakdown.pending_cash_out))}
                                    </span>
                                </div>
                            )}
                            <div className="mt-2 flex justify-between border-t border-border pt-2">
                                <span className="text-muted-foreground">Non-Tunai (QRIS / Kasbon)</span>
                                <span className="font-mono font-semibold tabular-nums">
                                    {formatRupiah(Number(closedReport.breakdown.qris_sales))} /{' '}
                                    {formatRupiah(Number(closedReport.breakdown.debt_sales))}
                                </span>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={() => {
                                setClosedReport(null);
                                onClose();
                            }}
                            className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-nav-active text-sm font-semibold text-nav-active-foreground"
                        >
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Selesai</span>
                        </button>
                    </div>
                ) : !activeShift ? (
                    /* Open New Shift Form */
                    <div className="space-y-4">
                        <div>
                            <label className="mb-1.5 block text-xs font-semibold text-foreground">
                                Modal Awal Laci (Rp)
                            </label>
                            <input
                                type="number"
                                min={0}
                                value={openingCash}
                                onChange={(e) => setOpeningCash(e.target.value)}
                                className="h-12 w-full rounded-2xl border border-border bg-surface-subtle px-4 font-mono text-lg font-bold tabular-nums text-foreground focus:border-primary focus:outline-none"
                            />
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {QUICK_OPENING_CASH.map((val) => (
                                    <button
                                        key={val}
                                        type="button"
                                        onClick={() => setOpeningCash(String(val))}
                                        className="rounded-full border border-border bg-card px-3 py-1 font-mono text-xs font-semibold tabular-nums text-foreground hover:bg-surface-subtle"
                                    >
                                        {formatRupiah(val)}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <button
                            type="button"
                            disabled={loading}
                            onClick={() => void handleOpenShift()}
                            className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-95 disabled:opacity-50"
                        >
                            <Wallet className="h-4 w-4" />
                            <span>{loading ? 'Membuka Shift...' : 'Buka Shift & Mulai Transaksi'}</span>
                        </button>
                    </div>
                ) : (
                    /* Active Shift Management Tabs */
                    <div className="space-y-4">
                        <div className="grid grid-cols-3 gap-1 rounded-full bg-surface-subtle p-1">
                            {(
                                [
                                    ['overview', 'Ringkasan'],
                                    ['drawer', 'Kas Laci'],
                                    ['close', 'Tutup Shift'],
                                ] as const
                            ).map(([key, label]) => (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => {
                                        setError(null);
                                        setTab(key);
                                    }}
                                    className={cn(
                                        'rounded-full py-1.5 text-xs font-semibold transition-all',
                                        tab === key
                                            ? 'bg-nav-active text-nav-active-foreground shadow-xs'
                                            : 'text-muted-foreground hover:text-foreground',
                                    )}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>

                        {tab === 'overview' && (
                            <div className="space-y-3">
                                <div className="grid grid-cols-2 gap-2.5">
                                    <div className="rounded-2xl bg-surface-subtle p-3.5">
                                        <p className="text-[11px] text-muted-foreground">Modal Awal</p>
                                        <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-foreground">
                                            {formatRupiah(Number(activeShift.opening_cash))}
                                        </p>
                                    </div>
                                    <div className="rounded-2xl bg-surface-subtle p-3.5">
                                        <p className="text-[11px] text-muted-foreground">Transaksi Selesai</p>
                                        <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-foreground">
                                            {activeShift.completed_count} struk
                                        </p>
                                    </div>
                                    <div className="rounded-2xl bg-surface-subtle p-3.5">
                                        <p className="text-[11px] text-muted-foreground">Total QRIS Shift</p>
                                        <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-primary">
                                            {formatRupiah(Number(activeShift.qris_sales))}
                                        </p>
                                    </div>
                                    <div className="rounded-2xl bg-surface-subtle p-3.5">
                                        <p className="text-[11px] text-muted-foreground">Total Kasbon Shift</p>
                                        <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-pink-600 dark:text-pink-400">
                                            {formatRupiah(Number(activeShift.debt_sales))}
                                        </p>
                                    </div>
                                </div>

                                <div className="rounded-2xl border border-border p-3 text-xs">
                                    <p className="mb-2 font-semibold text-foreground">
                                        Riwayat Mutasi Kas Laci ({activeShift.drawer_logs.length})
                                    </p>
                                    {activeShift.drawer_logs.length === 0 ? (
                                        <p className="text-muted-foreground">
                                            Belum ada kas masuk / keluar tambahan pada shift ini.
                                        </p>
                                    ) : (
                                        <div className="max-h-36 space-y-1.5 overflow-y-auto">
                                            {activeShift.drawer_logs.map((log) => (
                                                <div
                                                    key={log.id}
                                                    className="flex items-center justify-between gap-2 rounded-xl bg-surface-subtle px-2.5 py-1.5"
                                                >
                                                    <span className="truncate text-foreground">
                                                        {log.reason}
                                                    </span>
                                                    <span
                                                        className={cn(
                                                            'shrink-0 font-mono font-semibold tabular-nums',
                                                            log.type === 'cash_in'
                                                                ? 'text-emerald-600 dark:text-emerald-400'
                                                                : 'text-rose-600 dark:text-rose-400',
                                                        )}
                                                    >
                                                        {log.type === 'cash_in' ? '+' : '-'}
                                                        {formatRupiah(Number(log.amount))}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setError(null);
                                        setTab('close');
                                    }}
                                    className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-rose-500/35 bg-rose-500/10 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-500/18 dark:text-rose-300"
                                >
                                    <Lock className="h-3.5 w-3.5" />
                                    <span>Lanjut Tutup Shift / Tutup Kasir →</span>
                                </button>
                            </div>
                        )}

                        {tab === 'drawer' && (
                            <div className="space-y-3.5">
                                <div className="grid grid-cols-2 gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setLogType('cash_in')}
                                        className={cn(
                                            'flex h-11 items-center justify-center gap-2 rounded-2xl border text-xs font-semibold transition-all',
                                            logType === 'cash_in'
                                                ? 'border-emerald-500 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                                : 'border-border bg-card text-muted-foreground',
                                        )}
                                    >
                                        <ArrowDownCircle className="h-4 w-4" />
                                        <span>Kas Masuk (Tambah)</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setLogType('cash_out')}
                                        className={cn(
                                            'flex h-11 items-center justify-center gap-2 rounded-2xl border text-xs font-semibold transition-all',
                                            logType === 'cash_out'
                                                ? 'border-rose-500 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                                : 'border-border bg-card text-muted-foreground',
                                        )}
                                    >
                                        <ArrowUpCircle className="h-4 w-4" />
                                        <span>Kas Keluar (Ambil)</span>
                                    </button>
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-semibold text-foreground">
                                        Nominal (Rp)
                                    </label>
                                    <input
                                        type="number"
                                        min={1}
                                        placeholder="Contoh: 50000"
                                        value={logAmount}
                                        onChange={(e) => setLogAmount(e.target.value)}
                                        className="h-11 w-full rounded-xl border border-border bg-surface-subtle px-3.5 font-mono text-sm font-semibold tabular-nums text-foreground focus:border-primary focus:outline-none"
                                    />
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-semibold text-foreground">
                                        Keterangan
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="Contoh: Beli galon / setor sebagian ke brankas"
                                        value={logReason}
                                        onChange={(e) => setLogReason(e.target.value)}
                                        className="h-11 w-full rounded-xl border border-border bg-surface-subtle px-3.5 text-sm text-foreground focus:border-primary focus:outline-none"
                                    />
                                </div>

                                <button
                                    type="button"
                                    disabled={loading}
                                    onClick={() => void handleAddDrawerLog()}
                                    className="h-11 w-full rounded-full bg-primary text-sm font-semibold text-primary-foreground hover:opacity-95 disabled:opacity-50"
                                >
                                    {loading ? 'Menyimpan...' : 'Simpan Mutasi Kas Laci'}
                                </button>
                            </div>
                        )}

                        {tab === 'close' && (
                            <div className="space-y-3.5">
                                <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                                    <strong>Mode Blind Count:</strong> Hitung uang tunai fisik di laci saat ini tanpa melihat angka sistem. Selisih akan langsung ditampilkan setelah shift ditutup.
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-semibold text-foreground">
                                        Total Uang Tunai Fisik di Laci Saat Ini (Rp)
                                    </label>
                                    <input
                                        type="number"
                                        min={0}
                                        placeholder="Masukkan total uang fisik (isi 0 jika laci kosong)..."
                                        value={actualClosingCash}
                                        onChange={(e) => setActualClosingCash(e.target.value)}
                                        className="h-12 w-full rounded-2xl border border-border bg-surface-subtle px-4 font-mono text-lg font-bold tabular-nums text-foreground focus:border-primary focus:outline-none"
                                    />
                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setActualClosingCash(
                                                    String(Math.round(Number(activeShift.opening_cash) || 0)),
                                                )
                                            }
                                            className="rounded-full border border-border bg-card px-3 py-1 font-mono text-[11px] font-semibold text-foreground hover:bg-surface-subtle"
                                        >
                                            Sesuai Modal Awal ({formatRupiah(Number(activeShift.opening_cash))})
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setActualClosingCash('0')}
                                            className="rounded-full border border-border bg-card px-3 py-1 font-mono text-[11px] font-semibold text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
                                        >
                                            Rp 0 (Laci Kosong)
                                        </button>
                                    </div>
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-semibold text-foreground">
                                        Catatan Penutupan (Opsional)
                                    </label>
                                    <textarea
                                        rows={2}
                                        placeholder="Contoh: Uang receh lengkap, tidak ada kendala"
                                        value={closingNotes}
                                        onChange={(e) => setClosingNotes(e.target.value)}
                                        className="w-full rounded-2xl border border-border bg-surface-subtle px-3.5 py-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
                                    />
                                </div>

                                <button
                                    type="button"
                                    disabled={loading}
                                    onClick={() => void handleCloseShift()}
                                    className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-rose-600 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                    <Lock className="h-4 w-4" />
                                    <span>{loading ? 'Menutup Shift...' : 'Konfirmasi & Tutup Shift'}</span>
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
