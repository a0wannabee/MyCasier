import { ManagerPinModal } from '@/Components/ManagerPinModal';
import { cn, formatRupiah } from '@/lib/utils';
import type { TransactionReceipt } from '@/types';
import { RotateCcw, ShieldCheck, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

interface ReturnTransactionModalProps {
    open: boolean;
    transaction: TransactionReceipt | null;
    hasOpenShift: boolean;
    onClose: () => void;
    onReturned: (result: {
        transaction: TransactionReceipt;
        updatedStocks: Record<number, string>;
        returnNumber: string;
    }) => void;
}

interface ReturnDraftLine {
    transaction_item_id: number;
    product_name: string;
    unit_code: string;
    orig_qty: number;
    remaining_qty: number;
    line_total: number;
    qty_returned: number;
    restock_condition: 'good_restock' | 'damaged_writeoff';
}

function generateUuid(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

function csrfToken(): string {
    return (
        document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? ''
    );
}

export function ReturnTransactionModal({
    open,
    transaction,
    hasOpenShift,
    onClose,
    onReturned,
}: ReturnTransactionModalProps) {
    const [clientUuid, setClientUuid] = useState(generateUuid);
    const [lines, setLines] = useState<ReturnDraftLine[]>([]);
    const [reason, setReason] = useState('');
    const [monetaryChannel, setMonetaryChannel] = useState<'cash' | 'qris'>('cash');
    const [pinModalOpen, setPinModalOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (open && transaction) {
            setClientUuid(generateUuid());
            setReason('');
            setError(null);
            setLines(
                transaction.items.map((item) => {
                    const orig = Number(item.qty) || 0;
                    const alreadyRet = Number(item.qty_returned ?? 0) || 0;
                    return {
                        transaction_item_id: item.id,
                        product_name: item.product_name,
                        unit_code: item.unit_code,
                        orig_qty: orig,
                        remaining_qty: Math.max(0, Math.round((orig - alreadyRet) * 10000) / 10000),
                        line_total: Number(item.line_total) || 0,
                        qty_returned: 0,
                        restock_condition: 'good_restock',
                    };
                }),
            );

            setMonetaryChannel(hasOpenShift ? 'cash' : 'qris');
        }
    }, [open, transaction, hasOpenShift]);

    const proratedPreview = useMemo(() => {
        if (!transaction) {
            return { totalRefund: 0, taxRefunded: 0, activeCount: 0 };
        }
        const txSubtotal = Number(transaction.subtotal) || 0;
        const txDiscount = Number(transaction.discount_amount) || 0;
        const txTax = Number(transaction.tax_amount) || 0;
        const txGrandTotal = Number(transaction.grand_total) || 0;
        const alreadyRefunded = Number(transaction.total_refunded ?? 0) || 0;
        const cap = Math.max(0, txGrandTotal - alreadyRefunded);

        let sumRefund = 0;
        let sumTax = 0;
        let activeCount = 0;

        for (const l of lines) {
            if (l.qty_returned <= 0 || l.orig_qty <= 0) continue;
            activeCount++;
            const lineSubRet = Math.round(((l.line_total * l.qty_returned) / l.orig_qty) * 100) / 100;
            const discShare = txSubtotal > 0 ? Math.round(((lineSubRet * txDiscount) / txSubtotal) * 100) / 100 : 0;
            const taxShare = txSubtotal > 0 ? Math.round(((lineSubRet * txTax) / txSubtotal) * 100) / 100 : 0;
            sumRefund += Math.max(0, lineSubRet - discShare + taxShare);
            sumTax += taxShare;
        }

        const capped = Math.min(cap, Math.round(sumRefund * 100) / 100);
        return {
            totalRefund: capped,
            taxRefunded: Math.min(capped, Math.round(sumTax * 100) / 100),
            activeCount,
        };
    }, [lines, transaction]);

    if (!open || !transaction) {
        return null;
    }

    // Mandatory Debt-First allocation: cut origin invoice Kasbon FIRST before any Cash/QRIS refund
    const txDebtRemaining = Number(transaction.tx_debt_remaining ?? 0) || 0;
    const mandatoryDebtReduction = Math.min(proratedPreview.totalRefund, txDebtRemaining);
    const monetaryRefundAmount = Math.max(
        0,
        Math.round((proratedPreview.totalRefund - mandatoryDebtReduction) * 100) / 100,
    );

    const executeReturn = async (pin: string) => {
        setSubmitting(true);
        setError(null);

        try {
            const res = await fetch(`/pos/transactions/${transaction.id}/returns`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'X-CSRF-TOKEN': csrfToken(),
                },
                body: JSON.stringify({
                    client_uuid: clientUuid,
                    manager_pin: pin,
                    reason: reason.trim(),
                    refund_cash:
                        monetaryRefundAmount > 0 && monetaryChannel === 'cash'
                            ? monetaryRefundAmount
                            : 0,
                    refund_qris:
                        monetaryRefundAmount > 0 && monetaryChannel === 'qris'
                            ? monetaryRefundAmount
                            : 0,
                    debt_reduction_amount: mandatoryDebtReduction,
                    items: lines
                        .filter((l) => l.qty_returned > 0)
                        .map((l) => ({
                            transaction_item_id: l.transaction_item_id,
                            qty_returned: l.qty_returned,
                            restock_condition: l.restock_condition,
                        })),
                }),
            });

            const json = (await res.json()) as {
                return?: { return_number: string };
                transaction?: TransactionReceipt;
                updated_stocks?: Record<number, string>;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!res.ok || !json.transaction || !json.return) {
                const firstErr = json.errors ? Object.values(json.errors)[0]?.[0] : null;
                setError(firstErr ?? json.message ?? 'Retur penjualan gagal diproses.');
                return;
            }

            onReturned({
                transaction: json.transaction,
                updatedStocks: json.updated_stocks ?? {},
                returnNumber: json.return.return_number,
            });
            onClose();
        } catch {
            setError('Koneksi terputus saat memproses retur. Coba lagi (idempoten aman).');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div className="bento-card max-h-[92vh] w-full max-w-xl overflow-y-auto p-6">
                <div className="mb-4 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                            <RotateCcw className="h-5 w-5" />
                        </span>
                        <div>
                            <h3 className="text-base font-bold text-foreground">
                                Retur Sebagian / Penuh • {transaction.invoice_number}
                            </h3>
                            <p className="text-xs text-muted-foreground">
                                Prorata diskon nota & pajak otomatis. Barang rusak masuk kerugian stok 1x (tanpa double-count).
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground hover:bg-surface-subtle"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>

                {error && (
                    <div className="mb-3 rounded-xl bg-rose-500/12 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                        {error}
                    </div>
                )}

                {/* Item Selection Table */}
                <div className="mb-4 space-y-2.5">
                    {lines.map((line, idx) => (
                        <div
                            key={line.transaction_item_id}
                            className="rounded-2xl border border-border bg-surface-subtle/60 p-3"
                        >
                            <div className="flex items-center justify-between gap-2">
                                <div>
                                    <p className="text-xs font-bold text-foreground">
                                        {line.product_name}
                                    </p>
                                    <p className="text-[11px] text-muted-foreground">
                                        Bisa diretur: maks {line.remaining_qty} {line.unit_code}
                                    </p>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <input
                                        type="number"
                                        min={0}
                                        max={line.remaining_qty}
                                        step="any"
                                        value={line.qty_returned}
                                        disabled={line.remaining_qty <= 0}
                                        onChange={(e) => {
                                            const raw = Math.max(0, Math.min(line.remaining_qty, Number(e.target.value) || 0));
                                            setLines((prev) =>
                                                prev.map((l, i) => (i === idx ? { ...l, qty_returned: raw } : l)),
                                            );
                                        }}
                                        className="h-9 w-20 rounded-xl border border-border bg-card px-2 text-center font-mono text-xs font-bold tabular-nums text-foreground"
                                    />
                                    <button
                                        type="button"
                                        disabled={line.remaining_qty <= 0}
                                        onClick={() =>
                                            setLines((prev) =>
                                                prev.map((l, i) =>
                                                    i === idx ? { ...l, qty_returned: l.remaining_qty } : l,
                                                ),
                                            )
                                        }
                                        className="rounded-lg border border-border bg-card px-2 py-1.5 text-[11px] font-semibold text-foreground hover:bg-surface-subtle disabled:opacity-40"
                                    >
                                        Semua
                                    </button>
                                </div>
                            </div>

                            {line.qty_returned > 0 && (
                                <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setLines((prev) =>
                                                prev.map((l, i) =>
                                                    i === idx ? { ...l, restock_condition: 'good_restock' } : l,
                                                ),
                                            )
                                        }
                                        className={cn(
                                            'rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold',
                                            line.restock_condition === 'good_restock'
                                                ? 'border-emerald-500 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                                : 'border-border bg-card text-muted-foreground',
                                        )}
                                    >
                                        Layak Jual (Kembali ke Stok)
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setLines((prev) =>
                                                prev.map((l, i) =>
                                                    i === idx ? { ...l, restock_condition: 'damaged_writeoff' } : l,
                                                ),
                                            )
                                        }
                                        className={cn(
                                            'rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold',
                                            line.restock_condition === 'damaged_writeoff'
                                                ? 'border-rose-500 bg-rose-500/12 text-rose-800 dark:text-rose-300'
                                                : 'border-border bg-card text-muted-foreground',
                                        )}
                                    >
                                        Rusak / Write-off (Kerugian)
                                    </button>
                                </div>
                            )}
                        </div>
                    ))}
                </div>

                {/* Refund Summary & Channel */}
                <div className="mb-4 rounded-2xl border border-primary/20 bg-primary/[0.05] p-3.5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-foreground">
                            Estimasi Nilai Refund Prorata
                        </span>
                        <span className="font-mono text-lg font-extrabold tabular-nums text-primary">
                            {formatRupiah(proratedPreview.totalRefund)}
                        </span>
                    </div>
                    {proratedPreview.taxRefunded > 0 && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                            Termasuk porsi pajak diretur: {formatRupiah(proratedPreview.taxRefunded)} (dipisahkan dari pengurang omzet).
                        </p>
                    )}

                    {mandatoryDebtReduction > 0 && (
                        <div className="mt-2.5 rounded-xl bg-pink-500/12 px-3 py-2 text-xs font-semibold text-pink-800 dark:text-pink-300">
                            Otomatis potong sisa Kasbon nota ini:{' '}
                            <span className="font-mono font-bold">
                                {formatRupiah(mandatoryDebtReduction)}
                            </span>
                        </div>
                    )}

                    {monetaryRefundAmount > 0 && (
                        <>
                            <p className="mt-2.5 text-[11px] font-semibold text-foreground">
                                Kanal pengembalian dana ({formatRupiah(monetaryRefundAmount)}):
                            </p>
                            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => setMonetaryChannel('cash')}
                                    className={cn(
                                        'rounded-xl border py-2 text-xs font-semibold',
                                        monetaryChannel === 'cash'
                                            ? 'border-primary bg-nav-active text-nav-active-foreground'
                                            : 'border-border bg-card text-muted-foreground',
                                    )}
                                >
                                    Tunai Laci
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setMonetaryChannel('qris')}
                                    className={cn(
                                        'rounded-xl border py-2 text-xs font-semibold',
                                        monetaryChannel === 'qris'
                                            ? 'border-primary bg-nav-active text-nav-active-foreground'
                                            : 'border-border bg-card text-muted-foreground',
                                    )}
                                >
                                    Transfer / QRIS
                                </button>
                            </div>
                            {monetaryChannel === 'cash' && !hasOpenShift && (
                                <p className="mt-2 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                    Shift kasir belum aktif. Buka shift untuk refund tunai dari laci atau pilih Transfer/QRIS.
                                </p>
                            )}
                        </>
                    )}
                </div>

                <div className="mb-4">
                    <label className="mb-1.5 block text-xs font-semibold text-foreground">
                        Alasan Retur (Wajib)
                    </label>
                    <input
                        type="text"
                        placeholder="Contoh: Kemasan bocor / salah ambil varian"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm text-foreground focus:border-primary focus:outline-none"
                    />
                </div>

                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        className="h-11 rounded-full border border-border px-5 text-xs font-semibold text-foreground hover:bg-surface-subtle"
                    >
                        Batal
                    </button>
                    <button
                        type="button"
                        disabled={submitting || proratedPreview.activeCount === 0}
                        onClick={() => {
                            if (!reason.trim()) {
                                setError('Alasan retur wajib diisi.');
                                return;
                            }
                            if (monetaryRefundAmount > 0 && monetaryChannel === 'cash' && !hasOpenShift) {
                                setError('Buka shift kasir terlebih dahulu untuk refund uang tunai dari laci.');
                                return;
                            }
                            setError(null);
                            setPinModalOpen(true);
                        }}
                        className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-primary text-xs font-bold text-primary-foreground hover:opacity-95 disabled:opacity-45"
                    >
                        <ShieldCheck className="h-4 w-4" />
                        <span>
                            {submitting
                                ? 'Memproses Retur...'
                                : `Otorisasi PIN & Retur ${formatRupiah(proratedPreview.totalRefund)}`}
                        </span>
                    </button>
                </div>
            </div>

            <ManagerPinModal
                open={pinModalOpen}
                title="PIN Manajer — Retur Penjualan"
                subtitle={`Setujui retur prorata ${formatRupiah(proratedPreview.totalRefund)} untuk ${transaction.invoice_number}.`}
                requiredPermission="pos.return_approve"
                onClose={() => setPinModalOpen(false)}
                onVerified={(_approver, pin) => {
                    void executeReturn(pin);
                }}
            />
        </div>
    );
}
