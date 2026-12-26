import { ManagerPinModal } from '@/Components/ManagerPinModal';
import { QrisFullscreenModal } from '@/Components/Pos/QrisFullscreenModal';
import { cn, csrfFetch, formatRupiah } from '@/lib/utils';
import type {
    ActiveShiftSummary,
    CustomerItem,
    QrisConfig,
    TransactionReceipt,
} from '@/types';
import type { CartItem } from '@/stores/useCartStore';
import {
    AlertTriangle,
    Banknote,
    BookOpen,
    CheckCircle2,
    Layers,
    Maximize2,
    QrCode,
    ShieldCheck,
    UserPlus,
    X,
} from 'lucide-react';
import { useEffect, useState } from 'react';

type PaymentTab = 'cash' | 'qris_static' | 'debt' | 'split';

interface PosCheckoutSheetProps {
    open: boolean;
    clientUuid: string;
    items: CartItem[];
    subtotal: number;
    headerDiscount: number;
    taxAmount: number;
    canManualDiscount?: boolean;
    grandTotal: number;
    customers: CustomerItem[];
    selectedCustomerId: number | null;
    qrisConfig: QrisConfig;
    onSelectCustomer: (id: number | null) => void;
    onCustomerCreated: (customer: CustomerItem) => void;
    onChangeHeaderDiscount: (amount: number) => void;
    onClose: () => void;
    onCheckoutSuccess: (result: {
        transaction: TransactionReceipt;
        idempotentReplay: boolean;
        updatedStocks: Record<number, string>;
        updatedCustomer: { id: number; current_debt_balance: string } | null;
        shift: ActiveShiftSummary | null;
    }) => void;
}

const QUICK_CASH_NOTES = [10000, 20000, 50000, 100000];

export function PosCheckoutSheet({
    open,
    clientUuid,
    items,
    subtotal,
    headerDiscount,
    taxAmount,
    canManualDiscount = false,
    grandTotal,
    customers,
    selectedCustomerId,
    qrisConfig,
    onSelectCustomer,
    onCustomerCreated,
    onChangeHeaderDiscount,
    onClose,
    onCheckoutSuccess,
}: PosCheckoutSheetProps) {
    const [method, setMethod] = useState<PaymentTab>('cash');
    const [cashReceived, setCashReceived] = useState<string>('');
    const [qrisBuyerNote, setQrisBuyerNote] = useState('');
    const [qrisConfirmed, setQrisConfirmed] = useState(false);

    // Split payment inputs
    const [splitCash, setSplitCash] = useState<string>('0');
    const [splitCashReceived, setSplitCashReceived] = useState<string>('0');
    const [splitQris, setSplitQris] = useState<string>('0');
    const [splitDebt, setSplitDebt] = useState<string>('0');

    // Quick add customer inline
    const [showQuickCustomer, setShowQuickCustomer] = useState(false);
    const [newCustName, setNewCustName] = useState('');
    const [newCustPhone, setNewCustPhone] = useState('');
    const [newCustLimit, setNewCustLimit] = useState('500000');

    // Manager PIN for over-limit Kasbon
    const [pinModalOpen, setPinModalOpen] = useState(false);
    const [qrisZoomOpen, setQrisZoomOpen] = useState(false);
    const [approvedPin, setApprovedPin] = useState<string | null>(null);
    const [approverName, setApproverName] = useState<string | null>(null);

    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (open) {
            setCashReceived(String(grandTotal));
            setSplitCash(String(grandTotal));
            setSplitCashReceived(String(grandTotal));
            setSplitQris('0');
            setSplitDebt('0');
            setQrisConfirmed(false);
            setQrisBuyerNote('');
            setApprovedPin(null);
            setApproverName(null);
            setError(null);
        }
    }, [open, grandTotal]);

    if (!open) {
        return null;
    }

    const selectedCustomer =
        customers.find((c) => c.id === selectedCustomerId) ?? null;

    const paidCashVal =
        method === 'cash'
            ? grandTotal
            : method === 'split'
              ? Math.max(0, Number(splitCash) || 0)
              : 0;

    const cashReceivedVal =
        method === 'cash'
            ? Math.max(0, Number(cashReceived) || 0)
            : method === 'split'
              ? Math.max(paidCashVal, Number(splitCashReceived) || paidCashVal)
              : 0;

    const paidQrisVal =
        method === 'qris_static'
            ? grandTotal
            : method === 'split'
              ? Math.max(0, Number(splitQris) || 0)
              : 0;

    const debtAmountVal =
        method === 'debt'
            ? grandTotal
            : method === 'split'
              ? Math.max(0, Number(splitDebt) || 0)
              : 0;

    const changeAmount = Math.max(0, cashReceivedVal - paidCashVal);
    const splitSum = paidCashVal + paidQrisVal + debtAmountVal;
    const splitRemaining = grandTotal - splitSum;

    const currentDebt = selectedCustomer ? Number(selectedCustomer.current_debt_balance) : 0;
    const creditLimit = selectedCustomer ? Number(selectedCustomer.credit_limit) : 0;
    const projectedDebt = currentDebt + debtAmountVal;
    const isOverCreditLimit =
        debtAmountVal > 0 && selectedCustomer !== null && projectedDebt > creditLimit;
    const creditUsagePct =
        creditLimit > 0 ? Math.min(100, Math.round((projectedDebt / creditLimit) * 100)) : 100;

    const handleQuickCreateCustomer = async () => {
        if (!newCustName.trim()) {
            setError('Nama pelanggan baru wajib diisi.');
            return;
        }
        setError(null);
        try {
            const res = await csrfFetch('/pos/customers/quick', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    name: newCustName.trim(),
                    phone: newCustPhone.trim() || null,
                    credit_limit: Number(newCustLimit) || 500000,
                }),
            });
            const json = (await res.json()) as {
                customer?: CustomerItem;
                message?: string;
            };
            if (!res.ok || !json.customer) {
                setError(json.message ?? 'Gagal menambah pelanggan.');
                return;
            }
            onCustomerCreated(json.customer);
            onSelectCustomer(json.customer.id);
            setNewCustName('');
            setNewCustPhone('');
            setShowQuickCustomer(false);
        } catch {
            setError('Gagal menghubungi server saat menambah pelanggan.');
        }
    };

    const submitCheckout = async (overridePin?: string) => {
        setError(null);

        if (method === 'cash' && cashReceivedVal < grandTotal) {
            setError('Uang tunai yang diterima masih kurang dari total belanja.');
            return;
        }

        if (method === 'qris_static' && !qrisConfirmed) {
            setError('Konfirmasi terlebih dahulu bahwa dana QRIS telah masuk.');
            return;
        }

        if (method === 'split' && Math.abs(splitRemaining) > 0.01) {
            setError('Jumlah Split (Tunai + QRIS + Kasbon) harus sama persis dengan Grand Total.');
            return;
        }

        if (debtAmountVal > 0 && !selectedCustomer) {
            setError('Pilih pelanggan terlebih dahulu untuk pembayaran Kasbon.');
            return;
        }

        const pinToSend = overridePin ?? approvedPin;
        if (isOverCreditLimit && !pinToSend) {
            setPinModalOpen(true);
            return;
        }

        setSubmitting(true);
        try {
            const res = await csrfFetch('/pos/checkout', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    client_uuid: clientUuid,
                    customer_id: selectedCustomerId,
                    discount_amount: canManualDiscount ? headerDiscount : 0,
                    rounding_amount: 0,
                    payment_method: method,
                    paid_cash: paidCashVal,
                    cash_received: cashReceivedVal,
                    paid_qris: paidQrisVal,
                    qris_buyer_note: qrisBuyerNote.trim() || null,
                    debt_amount: debtAmountVal,
                    manager_pin: pinToSend ?? undefined,
                    items: items.map((item) => ({
                        product_id: item.productId,
                        product_unit_id: item.productUnitId,
                        qty: item.qty,
                        discount_amount: item.discountAmount,
                    })),
                }),
            });

            const json = (await res.json()) as {
                transaction?: TransactionReceipt;
                idempotent_replay?: boolean;
                updated_stocks?: Record<number, string>;
                updated_customer?: { id: number; current_debt_balance: string } | null;
                shift?: ActiveShiftSummary | null;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!res.ok || !json.transaction) {
                const firstErr = json.errors ? Object.values(json.errors)[0]?.[0] : null;
                setError(firstErr ?? json.message ?? 'Checkout gagal diproses.');
                return;
            }

            onCheckoutSuccess({
                transaction: json.transaction,
                idempotentReplay: Boolean(json.idempotent_replay),
                updatedStocks: json.updated_stocks ?? {},
                updatedCustomer: json.updated_customer ?? null,
                shift: json.shift ?? null,
            });
        } catch {
            setError(
                'Koneksi terputus. Klik "Selesaikan Pembayaran" lagi — kunci idempoten terjaga sehingga transaksi tidak akan ganda.',
            );
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-xs sm:items-center sm:p-4">
            <div className="bento-card max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-b-none p-5 sm:rounded-[22px] sm:p-6">
                {/* Header */}
                <div className="mb-4 flex items-center justify-between gap-3">
                    <div>
                        <h3 className="text-lg font-bold text-foreground">Pembayaran Kasir</h3>
                        <p className="font-mono text-[11px] text-muted-foreground">
                            Idempotency Key: {clientUuid.slice(0, 8)}...
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Tutup pembayaran"
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-border text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>

                {/* Grand Total Display */}
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface-subtle px-4 py-3.5">
                    <div>
                        <p className="text-xs font-medium text-muted-foreground">
                            Total Tagihan ({items.length} baris)
                        </p>
                        <p className="font-mono text-2xl font-extrabold tabular-nums text-foreground">
                            {formatRupiah(grandTotal)}
                        </p>
                    </div>

                    {canManualDiscount ? (
                        <div className="flex items-center gap-2">
                            <label className="text-[11px] font-medium text-muted-foreground">
                                Diskon Nota
                            </label>
                            <input
                                type="number"
                                min={0}
                                max={subtotal}
                                value={headerDiscount}
                                onChange={(e) => onChangeHeaderDiscount(Number(e.target.value) || 0)}
                                className="h-9 w-28 rounded-xl border border-border bg-card px-2.5 text-right font-mono text-xs font-semibold tabular-nums text-foreground focus:border-primary focus:outline-none"
                            />
                        </div>
                    ) : (
                        taxAmount > 0 && (
                            <span className="text-xs font-medium text-muted-foreground">
                                Termasuk Pajak: {formatRupiah(taxAmount)}
                            </span>
                        )
                    )}
                </div>

                {/* 4 Payment Method Pills */}
                <div className="mb-4 grid grid-cols-4 gap-1.5 rounded-2xl bg-surface-subtle p-1">
                    {(
                        [
                            ['cash', 'Tunai', Banknote],
                            ['qris_static', 'QRIS', QrCode],
                            ['debt', 'Kasbon', BookOpen],
                            ['split', 'Split', Layers],
                        ] as const
                    ).map(([key, label, Icon]) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => {
                                setMethod(key);
                                setError(null);
                            }}
                            className={cn(
                                'flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-all',
                                method === key
                                    ? 'bg-nav-active text-nav-active-foreground shadow-xs'
                                    : 'text-muted-foreground hover:text-foreground',
                            )}
                        >
                            <Icon className="h-3.5 w-3.5" />
                            <span>{label}</span>
                        </button>
                    ))}
                </div>

                {error && (
                    <div className="mb-4 rounded-xl bg-rose-500/12 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                        {error}
                    </div>
                )}

                {/* CASH TAB */}
                {method === 'cash' && (
                    <div className="space-y-3.5">
                        <div>
                            <label className="mb-1.5 block text-xs font-semibold text-foreground">
                                Uang Tunai Diterima (Rp)
                            </label>
                            <input
                                type="number"
                                min={0}
                                value={cashReceived}
                                onChange={(e) => setCashReceived(e.target.value)}
                                className="h-12 w-full rounded-2xl border border-border bg-surface-subtle px-4 font-mono text-xl font-bold tabular-nums text-foreground focus:border-primary focus:outline-none"
                            />
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => setCashReceived(String(grandTotal))}
                                    className="rounded-full bg-primary/12 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary hover:text-primary-foreground"
                                >
                                    Uang Pas ({formatRupiah(grandTotal)})
                                </button>
                                {QUICK_CASH_NOTES.map((note) => (
                                    <button
                                        key={note}
                                        type="button"
                                        onClick={() => setCashReceived(String(note))}
                                        className="rounded-full border border-border bg-card px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-foreground hover:bg-surface-subtle"
                                    >
                                        {formatRupiah(note)}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="flex items-center justify-between rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3">
                            <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                                Kembalian Pelanggan
                            </span>
                            <span className="font-mono text-xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-300">
                                {formatRupiah(changeAmount)}
                            </span>
                        </div>
                    </div>
                )}

                {/* QRIS STATIC TAB */}
                {method === 'qris_static' && (
                    <div className="space-y-3.5">
                        {/* Mandatory Pure-White High-Contrast QR Frame */}
                        <div className="flex flex-col items-center rounded-2xl border border-border bg-white p-4 text-[#111318] shadow-xs">
                            <span className="text-[11px] font-bold uppercase tracking-widest text-blue-700">
                                QRIS STATIS MERCHANT
                            </span>
                            <p className="mt-0.5 text-sm font-bold">{qrisConfig.merchant_name}</p>
                            <p className="font-mono text-[10px] text-zinc-500">
                                NMID: {qrisConfig.nmid}
                            </p>

                            <button
                                type="button"
                                onClick={() => setQrisZoomOpen(true)}
                                title="Klik untuk memperbesar QRIS layar penuh"
                                className="group relative my-3 flex h-44 w-44 items-center justify-center rounded-xl border-2 border-dashed border-zinc-300 bg-zinc-50 transition-all hover:border-blue-500"
                            >
                                {qrisConfig.image_url ? (
                                    <img
                                        src={qrisConfig.image_url}
                                        alt="QRIS Statis Toko"
                                        className="h-full w-full object-contain p-1"
                                    />
                                ) : (
                                    <div className="flex flex-col items-center text-zinc-500">
                                        <QrCode className="h-14 w-14 text-zinc-800" />
                                        <span className="mt-1 text-[10px] font-medium">
                                            Scan Stand QR Toko
                                        </span>
                                    </div>
                                )}
                            </button>

                            <p className="font-mono text-base font-extrabold tabular-nums">
                                Tagih: {formatRupiah(grandTotal)}
                            </p>

                            <button
                                type="button"
                                onClick={() => setQrisZoomOpen(true)}
                                className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-blue-700"
                            >
                                <Maximize2 className="h-3.5 w-3.5" />
                                <span>Tampilkan QRIS Saja (Zoom Layar Penuh)</span>
                            </button>
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold text-foreground">
                                Catatan Pembeli / Nama Pengirim QRIS (Opsional)
                            </label>
                            <input
                                type="text"
                                placeholder="Contoh: BCA a.n. Budi / DANA 0812..."
                                value={qrisBuyerNote}
                                onChange={(e) => setQrisBuyerNote(e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm text-foreground focus:border-primary focus:outline-none"
                            />
                        </div>

                        <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-primary/25 bg-primary/[0.06] p-3">
                            <input
                                type="checkbox"
                                checked={qrisConfirmed}
                                onChange={(e) => setQrisConfirmed(e.target.checked)}
                                className="h-4 w-4 accent-primary"
                            />
                            <span className="text-xs font-semibold text-foreground">
                                Saya sudah memeriksa bukti transfer / notifikasi merchant dan dana{' '}
                                {formatRupiah(grandTotal)} masuk.
                            </span>
                        </label>
                    </div>
                )}

                {/* KASBON TAB OR CUSTOMER PICKER IN SPLIT */}
                {(method === 'debt' || method === 'split') && (
                    <div className="space-y-3">
                        {method === 'split' && (
                            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                                <div>
                                    <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                                        Bayar Tunai
                                    </label>
                                    <input
                                        type="number"
                                        min={0}
                                        value={splitCash}
                                        onChange={(e) => {
                                            setSplitCash(e.target.value);
                                            setSplitCashReceived(e.target.value);
                                        }}
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-sm font-semibold tabular-nums text-foreground"
                                    />
                                </div>
                                <div>
                                    <div className="mb-1 flex items-center justify-between">
                                        <label className="block text-[11px] font-semibold text-muted-foreground">
                                            Bayar QRIS
                                        </label>
                                        {Number(splitQris) > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => setQrisZoomOpen(true)}
                                                className="text-[10px] font-bold text-primary hover:underline"
                                            >
                                                Zoom QRIS
                                            </button>
                                        )}
                                    </div>
                                    <input
                                        type="number"
                                        min={0}
                                        value={splitQris}
                                        onChange={(e) => setSplitQris(e.target.value)}
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-sm font-semibold tabular-nums text-foreground"
                                    />
                                </div>
                                <div>
                                    <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                                        Masuk Kasbon
                                    </label>
                                    <input
                                        type="number"
                                        min={0}
                                        value={splitDebt}
                                        onChange={(e) => setSplitDebt(e.target.value)}
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-sm font-semibold tabular-nums text-foreground"
                                    />
                                </div>
                            </div>
                        )}

                        {method === 'split' && (
                            <div
                                className={cn(
                                    'flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold',
                                    Math.abs(splitRemaining) < 0.01
                                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-amber-500/12 text-amber-800 dark:text-amber-300',
                                )}
                            >
                                <span>
                                    {Math.abs(splitRemaining) < 0.01
                                        ? 'Komposisi Split pas dengan Grand Total'
                                        : splitRemaining > 0
                                          ? `Sisa belum teralokasi: ${formatRupiah(splitRemaining)}`
                                          : `Kelebihan alokasi: ${formatRupiah(Math.abs(splitRemaining))}`}
                                </span>
                                {splitRemaining > 0 && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setSplitDebt(String((Number(splitDebt) || 0) + splitRemaining))
                                        }
                                        className="underline"
                                    >
                                        + ke Kasbon
                                    </button>
                                )}
                            </div>
                        )}

                        {(method === 'debt' || debtAmountVal > 0) && (
                            <div className="space-y-2.5 rounded-2xl border border-border p-3.5">
                                <div className="flex items-center justify-between">
                                    <label className="text-xs font-semibold text-foreground">
                                        Pelanggan Kasbon
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => setShowQuickCustomer((p) => !p)}
                                        className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                                    >
                                        <UserPlus className="h-3.5 w-3.5" />
                                        <span>+ Pelanggan Baru</span>
                                    </button>
                                </div>

                                <select
                                    value={selectedCustomerId ?? ''}
                                    onChange={(e) => {
                                        onSelectCustomer(e.target.value ? Number(e.target.value) : null);
                                        setApprovedPin(null);
                                        setApproverName(null);
                                    }}
                                    className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm text-foreground focus:border-primary focus:outline-none"
                                >
                                    <option value="">-- Pilih Pelanggan --</option>
                                    {customers
                                        .filter((c) => c.allow_debt)
                                        .map((c) => (
                                            <option key={c.id} value={c.id}>
                                                {c.name} (Utang: {formatRupiah(Number(c.current_debt_balance))} / Plafon{' '}
                                                {formatRupiah(Number(c.credit_limit))})
                                            </option>
                                        ))}
                                </select>

                                {showQuickCustomer && (
                                    <div className="space-y-2 rounded-xl bg-surface-subtle p-3">
                                        <input
                                            type="text"
                                            placeholder="Nama pelanggan..."
                                            value={newCustName}
                                            onChange={(e) => setNewCustName(e.target.value)}
                                            className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs text-foreground"
                                        />
                                        <div className="grid grid-cols-2 gap-2">
                                            <input
                                                type="text"
                                                placeholder="No. WA (opsional)"
                                                value={newCustPhone}
                                                onChange={(e) => setNewCustPhone(e.target.value)}
                                                className="h-9 rounded-lg border border-border bg-card px-2.5 text-xs text-foreground"
                                            />
                                            <input
                                                type="number"
                                                placeholder="Plafon Rp"
                                                value={newCustLimit}
                                                onChange={(e) => setNewCustLimit(e.target.value)}
                                                className="h-9 rounded-lg border border-border bg-card px-2.5 font-mono text-xs text-foreground"
                                            />
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => void handleQuickCreateCustomer()}
                                            className="h-8 w-full rounded-lg bg-primary text-xs font-semibold text-primary-foreground"
                                        >
                                            Simpan & Pilih Pelanggan
                                        </button>
                                    </div>
                                )}

                                {selectedCustomer && (
                                    <div className="space-y-2 pt-1">
                                        <div className="flex justify-between text-xs">
                                            <span className="text-muted-foreground">
                                                Proyeksi Saldo Kasbon
                                            </span>
                                            <span className="font-mono font-bold tabular-nums text-foreground">
                                                {formatRupiah(projectedDebt)} / {formatRupiah(creditLimit)}
                                            </span>
                                        </div>
                                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                                            <div
                                                className={cn(
                                                    'h-full rounded-full transition-all',
                                                    isOverCreditLimit ? 'bg-rose-500' : 'bg-hatch-pink',
                                                )}
                                                style={{ width: `${creditUsagePct}%` }}
                                            />
                                        </div>

                                        {isOverCreditLimit && (
                                            <div className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/12 p-2.5 text-xs text-amber-800 dark:text-amber-200">
                                                <div className="flex items-start gap-2">
                                                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                                                    <span>
                                                        {approverName
                                                            ? `Melebihi plafon — Disetujui via PIN oleh ${approverName}.`
                                                            : 'Melebihi plafon kasbon! Membutuhkan otorisasi 6-digit PIN Manajer.'}
                                                    </span>
                                                </div>
                                                {!approverName && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setPinModalOpen(true)}
                                                        className="shrink-0 rounded-full bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                                                    >
                                                        Input PIN
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* Submit CTA */}
                <div className="mt-5 flex items-center gap-2.5">
                    <button
                        type="button"
                        onClick={onClose}
                        className="h-12 rounded-full border border-border bg-card px-5 text-sm font-semibold text-foreground hover:bg-surface-subtle"
                    >
                        Batal
                    </button>
                    <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void submitCheckout()}
                        className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-primary text-sm font-bold text-primary-foreground shadow-sm transition-opacity hover:opacity-95 disabled:opacity-50"
                    >
                        {isOverCreditLimit && !approvedPin ? (
                            <>
                                <ShieldCheck className="h-4 w-4" />
                                <span>Otorisasi PIN & Selesaikan</span>
                            </>
                        ) : (
                            <>
                                <CheckCircle2 className="h-4 w-4" />
                                <span>
                                    {submitting
                                        ? 'Memproses Transaksi...'
                                        : `Selesaikan Pembayaran • ${formatRupiah(grandTotal)}`}
                                </span>
                            </>
                        )}
                    </button>
                </div>
            </div>

            <ManagerPinModal
                open={pinModalOpen}
                title="Otorisasi Over-Limit Kasbon"
                subtitle={`Total kasbon ${selectedCustomer?.name ?? ''} akan melampaui plafon ${formatRupiah(creditLimit)}.`}
                requiredPermission="pos.override_debt_limit"
                onClose={() => setPinModalOpen(false)}
                onVerified={(approver, pin) => {
                    setApprovedPin(pin);
                    setApproverName(approver.name);
                    void submitCheckout(pin);
                }}
            />

            <QrisFullscreenModal
                open={qrisZoomOpen}
                qrisConfig={qrisConfig}
                amount={method === 'split' ? Number(splitQris) || grandTotal : grandTotal}
                onClose={() => setQrisZoomOpen(false)}
            />
        </div>
    );
}
