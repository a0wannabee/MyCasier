import { AppShell } from '@/Layouts/AppShell';
import { cn, formatRupiah } from '@/lib/utils';
import type { CustomerItem } from '@/types';
import { Head, router, useForm } from '@inertiajs/react';
import {
    AlertTriangle,
    Banknote,
    BookOpen,
    CheckCircle2,
    MessageCircle,
    Plus,
    Search,
    Users,
    X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';

interface DebtPaymentItem {
    id: number;
    amount: string;
    payment_method: string;
    notes: string | null;
    receiver_name: string;
    paid_at: string | null;
}

interface CustomerDebtItem {
    id: number;
    customer_id: number;
    customer_name: string;
    customer_phone: string | null;
    invoice_number: string;
    principal_amount: string;
    paid_amount: string;
    remaining_amount: string;
    due_date: string | null;
    status: 'unpaid' | 'partial' | 'paid' | 'voided' | string;
    approved_over_limit_by: string | null;
    created_at: string | null;
    payments: DebtPaymentItem[];
}

interface RecentPaymentItem extends DebtPaymentItem {
    customer_name: string;
    invoice_number: string;
}

interface KasbonPageProps {
    summary: {
        total_receivables: string;
        debtors_count: number;
        over_limit_count: number;
        customers_count: number;
        has_open_shift: boolean;
        can_manage_limit: boolean;
        default_customer_credit_limit: string;
    };
    customers: CustomerItem[];
    debts: CustomerDebtItem[];
    recentPayments: RecentPaymentItem[];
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

export default function KasbonIndex({
    summary,
    customers,
    debts,
    recentPayments,
}: KasbonPageProps) {
    const [tab, setTab] = useState<'debts' | 'customers' | 'payments'>('debts');
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState<'active' | 'all'>('active');

    // Pay debt modal
    const [payTarget, setPayTarget] = useState<CustomerDebtItem | null>(null);
    const [payUuid, setPayUuid] = useState(generateUuid);
    const [payAmount, setPayAmount] = useState('');
    const [payMethod, setPayMethod] = useState<'cash' | 'qris_static' | 'transfer'>('cash');
    const [payNotes, setPayNotes] = useState('');
    const [payBusy, setPayBusy] = useState(false);
    const [payError, setPayError] = useState<string | null>(null);

    // Add / Edit Customer modal
    const [customerModalOpen, setCustomerModalOpen] = useState(false);
    const [editingCustomer, setEditingCustomer] = useState<CustomerItem | null>(null);

    const customerForm = useForm({
        name: '',
        phone: '',
        address: '',
        is_member: false,
        member_tier: 'Langganan',
        allow_debt: true,
        credit_limit: '500000',
    });

    const openCreateCustomer = () => {
        setEditingCustomer(null);
        customerForm.setData({
            name: '',
            phone: '',
            address: '',
            is_member: false,
            member_tier: 'Langganan',
            allow_debt: true,
            credit_limit: '500000',
        });
        setCustomerModalOpen(true);
    };

    const openEditCustomer = (c: CustomerItem) => {
        setEditingCustomer(c);
        customerForm.setData({
            name: c.name,
            phone: c.phone ?? '',
            address: c.address ?? '',
            is_member: c.is_member,
            member_tier: c.member_tier ?? 'Langganan',
            allow_debt: c.allow_debt,
            credit_limit: String(Number(c.credit_limit)),
        });
        setCustomerModalOpen(true);
    };

    const submitCustomer = (e: FormEvent) => {
        e.preventDefault();
        if (editingCustomer) {
            customerForm.put(`/kasbon/customers/${editingCustomer.id}`, {
                onSuccess: () => setCustomerModalOpen(false),
            });
        } else {
            customerForm.post('/kasbon/customers', {
                onSuccess: () => setCustomerModalOpen(false),
            });
        }
    };

    const openPayModal = (debt: CustomerDebtItem) => {
        setPayTarget(debt);
        setPayUuid(generateUuid());
        setPayAmount(String(Number(debt.remaining_amount)));
        setPayMethod(summary.has_open_shift ? 'cash' : 'transfer');
        setPayNotes('');
        setPayError(null);
    };

    const submitPayment = async () => {
        if (!payTarget || payBusy) return;
        setPayBusy(true);
        setPayError(null);
        try {
            const res = await fetch('/kasbon/payments', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'X-CSRF-TOKEN': csrfToken(),
                },
                body: JSON.stringify({
                    client_uuid: payUuid,
                    customer_debt_id: payTarget.id,
                    amount: Number(payAmount) || 0,
                    payment_method: payMethod,
                    notes: payNotes.trim() || null,
                }),
            });
            const json = (await res.json()) as {
                message?: string;
                errors?: Record<string, string[]>;
            };
            if (!res.ok) {
                const firstErr = json.errors ? Object.values(json.errors)[0]?.[0] : null;
                setPayError(firstErr ?? json.message ?? 'Gagal mencatat pembayaran kasbon.');
                return;
            }
            setPayTarget(null);
            router.reload({ only: ['summary', 'customers', 'debts', 'recentPayments'] });
        } catch {
            setPayError('Koneksi terputus. Klik Bayar lagi — transaksi idempoten aman dari duplikasi.');
        } finally {
            setPayBusy(false);
        }
    };

    const openWhatsAppReminder = (c: CustomerItem) => {
        const balance = Number(c.current_debt_balance);
        const msg = encodeURIComponent(
            `Halo ${c.name}, kami ingin menginformasikan sisa catatan Kasbon Anda saat ini sebesar ${formatRupiah(balance)}. Terima kasih telah berbelanja di toko kami!`,
        );
        const phone = (c.phone ?? '').replace(/[^\d]/g, '');
        const norm = phone.startsWith('0') ? `62${phone.slice(1)}` : phone;
        window.open(norm ? `https://wa.me/${norm}?text=${msg}` : `https://wa.me/?text=${msg}`, '_blank');
    };

    const filteredDebts = useMemo(() => {
        const q = search.trim().toLowerCase();
        return debts.filter((d) => {
            if (statusFilter === 'active' && !['unpaid', 'partial'].includes(d.status)) {
                return false;
            }
            if (!q) return true;
            return (
                d.customer_name.toLowerCase().includes(q) ||
                d.invoice_number.toLowerCase().includes(q)
            );
        });
    }, [debts, search, statusFilter]);

    const filteredCustomers = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return customers;
        return customers.filter(
            (c) =>
                c.name.toLowerCase().includes(q) ||
                c.code.toLowerCase().includes(q) ||
                (c.phone ?? '').toLowerCase().includes(q),
        );
    }, [customers, search]);

    return (
        <AppShell>
            <Head title="Buku Kasbon & Pelanggan" />

            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-[28px]">
                        Buku Kasbon & Pelanggan
                    </h1>
                    <p className="text-xs text-muted-foreground">
                        Pantau piutang pelanggan, cicilan idempoten, plafon kredit, dan pengingat WhatsApp.
                    </p>
                </div>

                <button
                    type="button"
                    onClick={openCreateCustomer}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-nav-active px-4 text-xs font-semibold text-nav-active-foreground shadow-sm hover:opacity-90"
                >
                    <Plus className="h-4 w-4" />
                    <span>Tambah Pelanggan</span>
                </button>
            </div>

            {/* Soft Bento Summary Row */}
            <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="bento-card p-5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-muted-foreground">
                            Total Piutang Aktif
                        </span>
                        <BookOpen className="h-4 w-4 text-pink-600" />
                    </div>
                    <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                        {formatRupiah(Number(summary.total_receivables))}
                    </p>
                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
                        <div className="bg-hatch-pink h-full w-3/4 rounded-full" />
                    </div>
                </div>

                <div className="bento-card p-5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-muted-foreground">
                            Pelanggan Berkasbon
                        </span>
                        <Users className="h-4 w-4 text-primary" />
                    </div>
                    <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                        {summary.debtors_count}{' '}
                        <span className="text-sm font-medium text-muted-foreground">
                            / {summary.customers_count} pelanggan
                        </span>
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                        {summary.has_open_shift
                            ? 'Shift aktif: terima cicilan Tunai, QRIS, & Transfer.'
                            : 'Shift tutup: cicilan QRIS & Transfer tetap tersedia.'}
                    </p>
                </div>

                <div className="bento-card p-5">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-muted-foreground">
                            Melebihi Plafon
                        </span>
                        <AlertTriangle className="h-4 w-4 text-amber-500" />
                    </div>
                    <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                        {summary.over_limit_count}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                        Kasbon di atas plafon otomatis meminta PIN Manajer saat checkout.
                    </p>
                </div>
            </div>

            {/* Filter & Tabs Card */}
            <div className="bento-card p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1 rounded-full bg-surface-subtle p-1">
                        {(
                            [
                                ['debts', `Tagihan Kasbon (${debts.length})`],
                                ['customers', `Pelanggan (${customers.length})`],
                                ['payments', `Riwayat Bayar (${recentPayments.length})`],
                            ] as const
                        ).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() => setTab(key)}
                                className={cn(
                                    'rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all',
                                    tab === key
                                        ? 'bg-nav-active text-nav-active-foreground shadow-xs'
                                        : 'text-muted-foreground hover:text-foreground',
                                )}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {tab === 'debts' && (
                            <div className="flex rounded-full border border-border bg-surface-subtle p-0.5 text-[11px] font-semibold">
                                <button
                                    type="button"
                                    onClick={() => setStatusFilter('active')}
                                    className={cn(
                                        'rounded-full px-3 py-1',
                                        statusFilter === 'active'
                                            ? 'bg-card text-foreground shadow-xs'
                                            : 'text-muted-foreground',
                                    )}
                                >
                                    Belum Lunas
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setStatusFilter('all')}
                                    className={cn(
                                        'rounded-full px-3 py-1',
                                        statusFilter === 'all'
                                            ? 'bg-card text-foreground shadow-xs'
                                            : 'text-muted-foreground',
                                    )}
                                >
                                    Semua
                                </button>
                            </div>
                        )}

                        <div className="relative">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                            <input
                                type="text"
                                placeholder="Cari pelanggan / no. nota..."
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                className="h-9 w-56 rounded-full border border-border bg-surface-subtle pl-8 pr-3 text-xs text-foreground focus:border-primary focus:outline-none"
                            />
                        </div>
                    </div>
                </div>

                {/* TAB 1: DEBTS LIST */}
                {tab === 'debts' && (
                    <div className="space-y-2.5">
                        {filteredDebts.length === 0 ? (
                            <p className="py-10 text-center text-xs text-muted-foreground">
                                Tidak ada catatan kasbon pada filter ini.
                            </p>
                        ) : (
                            filteredDebts.map((debt) => {
                                const principal = Number(debt.principal_amount);
                                const paid = Number(debt.paid_amount);
                                const rem = Number(debt.remaining_amount);
                                const pct = principal > 0 ? Math.min(100, Math.round((paid / principal) * 100)) : 100;

                                return (
                                    <div
                                        key={debt.id}
                                        className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-surface-subtle/50 p-4 sm:flex-row sm:items-center"
                                    >
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="text-sm font-bold text-foreground">
                                                    {debt.customer_name}
                                                </span>
                                                <span className="font-mono text-xs text-muted-foreground">
                                                    {debt.invoice_number}
                                                </span>
                                                <span
                                                    className={cn(
                                                        'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                                                        debt.status === 'paid'
                                                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                                            : debt.status === 'voided'
                                                              ? 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300'
                                                              : 'bg-pink-500/15 text-pink-700 dark:text-pink-300',
                                                    )}
                                                >
                                                    {debt.status}
                                                </span>
                                            </div>

                                            <div className="mt-2 flex flex-wrap items-center gap-4 text-xs">
                                                <span className="text-muted-foreground">
                                                    Pokok:{' '}
                                                    <strong className="font-mono text-foreground">
                                                        {formatRupiah(principal)}
                                                    </strong>
                                                </span>
                                                <span className="text-muted-foreground">
                                                    Terbayar:{' '}
                                                    <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                                                        {formatRupiah(paid)}
                                                    </strong>
                                                </span>
                                                <span className="text-muted-foreground">
                                                    Sisa:{' '}
                                                    <strong className="font-mono text-pink-600 dark:text-pink-400">
                                                        {formatRupiah(rem)}
                                                    </strong>
                                                </span>
                                            </div>

                                            <div className="mt-2 h-2 max-w-xs overflow-hidden rounded-full bg-card">
                                                <div
                                                    className="bg-hatch-green h-full rounded-full"
                                                    style={{ width: `${pct}%` }}
                                                />
                                            </div>
                                        </div>

                                        {['unpaid', 'partial'].includes(debt.status) && (
                                            <button
                                                type="button"
                                                onClick={() => openPayModal(debt)}
                                                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground hover:opacity-95"
                                            >
                                                <Banknote className="h-3.5 w-3.5" />
                                                <span>Bayar / Cicil</span>
                                            </button>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                )}

                {/* TAB 2: CUSTOMERS */}
                {tab === 'customers' && (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {filteredCustomers.map((c) => {
                            const bal = Number(c.current_debt_balance);
                            const lim = Number(c.credit_limit);
                            const pct = lim > 0 ? Math.min(100, Math.round((bal / lim) * 100)) : 0;
                            const over = bal > lim;

                            return (
                                <div
                                    key={c.id}
                                    className="rounded-2xl border border-border bg-surface-subtle/50 p-4"
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <p className="text-sm font-bold text-foreground">
                                                    {c.name}
                                                </p>
                                                {c.is_member && (
                                                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                                        ★ {c.member_tier || 'Member'}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="mt-0.5 text-xs text-muted-foreground">
                                                {c.code} {c.phone ? `• ${c.phone}` : ''}
                                            </p>
                                        </div>

                                        {summary.can_manage_limit && (
                                            <button
                                                type="button"
                                                onClick={() => openEditCustomer(c)}
                                                className="rounded-full border border-border bg-card px-3 py-1 text-[11px] font-semibold text-foreground hover:bg-surface-subtle"
                                            >
                                                Edit
                                            </button>
                                        )}
                                    </div>

                                    <div className="mt-3 flex items-baseline justify-between text-xs">
                                        <span className="text-muted-foreground">Saldo Kasbon</span>
                                        <span className="font-mono font-bold tabular-nums text-foreground">
                                            {formatRupiah(bal)} / {formatRupiah(lim)}
                                        </span>
                                    </div>
                                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-card">
                                        <div
                                            className={cn(
                                                'h-full rounded-full',
                                                over ? 'bg-rose-500' : 'bg-hatch-pink',
                                            )}
                                            style={{ width: `${pct}%` }}
                                        />
                                    </div>

                                    {bal > 0 && (
                                        <div className="mt-3 flex justify-end">
                                            <button
                                                type="button"
                                                onClick={() => openWhatsAppReminder(c)}
                                                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                            >
                                                <MessageCircle className="h-3.5 w-3.5" />
                                                <span>Pengingat WhatsApp</span>
                                            </button>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}

                {/* TAB 3: RECENT PAYMENTS */}
                {tab === 'payments' && (
                    <div className="space-y-2">
                        {recentPayments.length === 0 ? (
                            <p className="py-10 text-center text-xs text-muted-foreground">
                                Belum ada riwayat pembayaran cicilan kasbon.
                            </p>
                        ) : (
                            recentPayments.map((p) => (
                                <div
                                    key={p.id}
                                    className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface-subtle/50 px-4 py-3 text-xs"
                                >
                                    <div>
                                        <p className="font-bold text-foreground">
                                            {p.customer_name}{' '}
                                            <span className="font-mono font-normal text-muted-foreground">
                                                ({p.invoice_number})
                                            </span>
                                        </p>
                                        <p className="mt-0.5 text-muted-foreground">
                                            Via {p.payment_method.toUpperCase()} • Diterima oleh{' '}
                                            {p.receiver_name}
                                            {p.notes ? ` • ${p.notes}` : ''}
                                        </p>
                                    </div>
                                    <span className="font-mono text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                                        +{formatRupiah(Number(p.amount))}
                                    </span>
                                </div>
                            ))
                        )}
                    </div>
                )}
            </div>

            {/* PAY DEBT MODAL */}
            {payTarget && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
                    <div className="bento-card w-full max-w-md p-6">
                        <div className="mb-4 flex items-start justify-between">
                            <div>
                                <h3 className="text-base font-bold text-foreground">
                                    Bayar / Cicil Kasbon
                                </h3>
                                <p className="text-xs text-muted-foreground">
                                    {payTarget.customer_name} • {payTarget.invoice_number}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setPayTarget(null)}
                                className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        {payError && (
                            <div className="mb-3 rounded-xl bg-rose-500/12 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                                {payError}
                            </div>
                        )}

                        <div className="mb-4 rounded-2xl bg-surface-subtle p-3 text-xs">
                            Sisa tagihan nota ini:{' '}
                            <strong className="font-mono text-sm text-foreground">
                                {formatRupiah(Number(payTarget.remaining_amount))}
                            </strong>
                        </div>

                        <div className="space-y-3">
                            <div>
                                <label className="mb-1 block text-xs font-semibold text-foreground">
                                    Nominal Pembayaran (Rp)
                                </label>
                                <input
                                    type="number"
                                    min={1}
                                    max={Number(payTarget.remaining_amount)}
                                    value={payAmount}
                                    onChange={(e) => setPayAmount(e.target.value)}
                                    className="h-11 w-full rounded-xl border border-border bg-surface-subtle px-3.5 font-mono text-base font-bold tabular-nums text-foreground"
                                />
                            </div>

                            <div>
                                <label className="mb-1 block text-xs font-semibold text-foreground">
                                    Metode Pembayaran
                                </label>
                                <div className="grid grid-cols-3 gap-1.5">
                                    {(
                                        [
                                            ['cash', 'Tunai'],
                                            ['qris_static', 'QRIS'],
                                            ['transfer', 'Transfer'],
                                        ] as const
                                    ).map(([k, lbl]) => (
                                        <button
                                            key={k}
                                            type="button"
                                            onClick={() => setPayMethod(k)}
                                            className={cn(
                                                'rounded-xl border py-2 text-xs font-semibold',
                                                payMethod === k
                                                    ? 'border-primary bg-nav-active text-nav-active-foreground'
                                                    : 'border-border bg-card text-muted-foreground',
                                            )}
                                        >
                                            {lbl}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div>
                                <label className="mb-1 block text-xs font-semibold text-foreground">
                                    Catatan (Opsional)
                                </label>
                                <input
                                    type="text"
                                    placeholder="Contoh: Cicilan tahap 1"
                                    value={payNotes}
                                    onChange={(e) => setPayNotes(e.target.value)}
                                    className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm text-foreground"
                                />
                            </div>
                        </div>

                        <button
                            type="button"
                            disabled={payBusy}
                            onClick={() => void submitPayment()}
                            className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary text-xs font-bold text-primary-foreground hover:opacity-95 disabled:opacity-50"
                        >
                            <CheckCircle2 className="h-4 w-4" />
                            <span>{payBusy ? 'Menyimpan...' : 'Catat Pembayaran Kasbon'}</span>
                        </button>
                    </div>
                </div>
            )}

            {/* CUSTOMER CREATE / EDIT MODAL */}
            {customerModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
                    <form
                        onSubmit={submitCustomer}
                        className="bento-card w-full max-w-md space-y-3.5 p-6"
                    >
                        <div className="flex items-center justify-between">
                            <h3 className="text-base font-bold text-foreground">
                                {editingCustomer ? 'Edit Pelanggan' : 'Tambah Pelanggan Baru'}
                            </h3>
                            <button
                                type="button"
                                onClick={() => setCustomerModalOpen(false)}
                                className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Nama Pelanggan</label>
                            <input
                                type="text"
                                required
                                value={customerForm.data.name}
                                onChange={(e) => customerForm.setData('name', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div className={!summary.can_manage_limit ? 'col-span-2' : ''}>
                                <label className="mb-1 block text-xs font-semibold">No. WhatsApp</label>
                                <input
                                    type="text"
                                    value={customerForm.data.phone}
                                    onChange={(e) => customerForm.setData('phone', e.target.value)}
                                    className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                                />
                            </div>
                            {summary.can_manage_limit && (
                                <div>
                                    <label className="mb-1 block text-xs font-semibold">Plafon Kasbon (Rp)</label>
                                    <input
                                        type="number"
                                        min={0}
                                        required
                                        value={customerForm.data.credit_limit}
                                        onChange={(e) => customerForm.setData('credit_limit', e.target.value)}
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-sm font-semibold"
                                    />
                                </div>
                            )}
                        </div>

                        {!summary.can_manage_limit && (
                            <p className="rounded-xl bg-surface-subtle px-3 py-2 text-[11px] text-muted-foreground">
                                Plafon kasbon awal otomatis mengikuti pengaturan toko ({formatRupiah(Number(summary.default_customer_credit_limit))}). Pengubahan plafon hanya dapat dilakukan Manajer / Super Admin.
                            </p>
                        )}

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Alamat</label>
                            <input
                                type="text"
                                value={customerForm.data.address}
                                onChange={(e) => customerForm.setData('address', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                            />
                        </div>

                        {summary.can_manage_limit && (
                            <div className="flex items-center gap-4 pt-1 text-xs font-medium">
                                <label className="flex items-center gap-2">
                                    <input
                                        type="checkbox"
                                        checked={customerForm.data.allow_debt}
                                        onChange={(e) => customerForm.setData('allow_debt', e.target.checked)}
                                        className="h-4 w-4 accent-primary"
                                    />
                                    <span>Izinkan Kasbon</span>
                                </label>
                                <label className="flex items-center gap-2">
                                    <input
                                        type="checkbox"
                                        checked={customerForm.data.is_member}
                                        onChange={(e) => customerForm.setData('is_member', e.target.checked)}
                                        className="h-4 w-4 accent-primary"
                                    />
                                    <span>Member Harga Khusus</span>
                                </label>
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={customerForm.processing}
                            className="h-11 w-full rounded-full bg-primary text-xs font-bold text-primary-foreground hover:opacity-95 disabled:opacity-50"
                        >
                            {customerForm.processing ? 'Menyimpan...' : 'Simpan Pelanggan'}
                        </button>
                    </form>
                </div>
            )}
        </AppShell>
    );
}
