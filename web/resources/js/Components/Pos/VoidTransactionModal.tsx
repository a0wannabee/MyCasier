import { ManagerPinModal } from '@/Components/ManagerPinModal';
import { formatRupiah } from '@/lib/utils';
import type { TransactionReceipt } from '@/types';
import { AlertTriangle, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';

interface VoidTransactionModalProps {
    open: boolean;
    transaction: TransactionReceipt | null;
    onClose: () => void;
    onVoided: (result: {
        transaction: TransactionReceipt;
        updatedStocks: Record<number, string>;
    }) => void;
}

function csrfToken(): string {
    return (
        document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? ''
    );
}

export function VoidTransactionModal({
    open,
    transaction,
    onClose,
    onVoided,
}: VoidTransactionModalProps) {
    const [reason, setReason] = useState('');
    const [pinModalOpen, setPinModalOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (!open || !transaction) {
        return null;
    }

    const executeVoid = async (pin: string) => {
        setSubmitting(true);
        setError(null);
        try {
            const res = await fetch(`/pos/transactions/${transaction.id}/void`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'X-CSRF-TOKEN': csrfToken(),
                },
                body: JSON.stringify({
                    manager_pin: pin,
                    reason: reason.trim(),
                }),
            });

            const json = (await res.json()) as {
                transaction?: TransactionReceipt;
                updated_stocks?: Record<number, string>;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!res.ok || !json.transaction) {
                const firstErr = json.errors ? Object.values(json.errors)[0]?.[0] : null;
                setError(firstErr ?? json.message ?? 'Void transaksi gagal diproses.');
                return;
            }

            setReason('');
            onVoided({
                transaction: json.transaction,
                updatedStocks: json.updated_stocks ?? {},
            });
            onClose();
        } catch {
            setError('Gagal menghubungi server untuk Void transaksi.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div className="bento-card w-full max-w-md p-6">
                <div className="mb-4 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
                            <AlertTriangle className="h-5 w-5" />
                        </span>
                        <div>
                            <h3 className="text-base font-bold text-foreground">
                                Void Transaksi {transaction.invoice_number}
                            </h3>
                            <p className="text-xs text-muted-foreground">
                                Total {formatRupiah(Number(transaction.grand_total))} • Stok & HPP akan direkalkulasi otomatis.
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

                <div className="mb-4 rounded-2xl bg-surface-subtle p-3 text-xs text-muted-foreground">
                    Void hanya berlaku selama <strong>shift asal masih terbuka</strong> (termasuk shift lintas tengah malam). Setelah shift ditutup, gunakan fitur <strong>Retur Penjualan</strong>.
                </div>

                <div className="mb-4">
                    <label className="mb-1.5 block text-xs font-semibold text-foreground">
                        Alasan Pembatalan (Wajib)
                    </label>
                    <textarea
                        rows={2}
                        placeholder="Contoh: Salah input jumlah/item, pelanggan batal beli"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        className="w-full rounded-2xl border border-border bg-surface-subtle px-3.5 py-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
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
                        disabled={submitting}
                        onClick={() => {
                            if (!reason.trim()) {
                                setError('Alasan pembatalan (Void) wajib diisi.');
                                return;
                            }
                            setError(null);
                            setPinModalOpen(true);
                        }}
                        className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-rose-600 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                        <ShieldCheck className="h-4 w-4" />
                        <span>{submitting ? 'Memproses Void...' : 'Otorisasi PIN & Void'}</span>
                    </button>
                </div>
            </div>

            <ManagerPinModal
                open={pinModalOpen}
                title="PIN Manajer — Void Transaksi"
                subtitle={`Konfirmasi pembatalan nota ${transaction.invoice_number}.`}
                requiredPermission="pos.void_approve"
                onClose={() => setPinModalOpen(false)}
                onVerified={(_approver, pin) => {
                    void executeVoid(pin);
                }}
            />
        </div>
    );
}
