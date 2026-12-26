import { AppShell } from '@/Layouts/AppShell';
import { formatReceiptPlainText } from '@/lib/escposEncoder';
import { cn } from '@/lib/utils';
import type { ReceiptConfig, TransactionReceipt } from '@/types';
import { Head, router, useForm } from '@inertiajs/react';
import {
    CheckCircle2,
    DatabaseBackup,
    Palette,
    Printer,
    QrCode,
    Shield,
    Sparkles,
    Store,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';

interface SettingsPageProps {
    storeProfile: {
        id: number;
        code: string;
        name: string;
        address: string;
        phone: string;
        timezone: string;
    };
    branding: {
        accent_preset: string;
        primary_hex: string;
        default_theme: string;
    };
    receipt: {
        paper_width_mm: number;
        header_lines: string[];
        footer_lines: string[];
        show_cashier_name: boolean;
        show_customer_total_debt: boolean;
        auto_kick_drawer_on_cash: boolean;
    };
    inventoryRules: {
        block_zero_cost_sale: boolean;
        sell_price_rounding_step: number;
        default_customer_credit_limit: number;
        tax_rate_percent?: number;
    };
    qris: {
        merchant_name: string;
        nmid: string;
        image_url: string | null;
    };
    aiVision: {
        provider: string;
        model: string;
        has_api_key: boolean;
    };
    roles: Array<{
        id: number;
        slug: string;
        name: string;
        is_system: boolean;
        permission_ids: number[];
    }>;
    permissions: Array<{
        id: number;
        slug: string;
        module: string;
        description: string;
    }>;
}

const ACCENT_PRESETS = [
    { key: 'royal_cobalt', name: 'Royal Cobalt', hex: '#2563EB' },
    { key: 'emerald_mart', name: 'Emerald Mart', hex: '#16A34A' },
    { key: 'berry_retail', name: 'Berry Retail', hex: '#DB2777' },
    { key: 'amber_gold', name: 'Amber Gold', hex: '#D97706' },
];

const DEMO_PREVIEW_TX: TransactionReceipt = {
    id: 0,
    client_uuid: '00000000-0000-0000-0000-000000000000',
    invoice_number: 'INV-20261226-0001',
    status: 'completed',
    transacted_at: new Date().toISOString(),
    cashier_name: 'Pegawai Kasir',
    customer: {
        id: 1,
        code: 'CUST-001',
        name: 'Bu Sari',
        phone: null,
        is_member: true,
        current_debt_balance: '25000.00',
    },
    subtotal: '22000.00',
    discount_amount: '0.00',
    tax_amount: '0.00',
    rounding_amount: '0.00',
    grand_total: '22000.00',
    payment_method: 'cash',
    paid_cash: '22000.00',
    cash_received: '50000.00',
    change_amount: '28000.00',
    paid_qris: '0.00',
    qris_buyer_note: null,
    debt_amount: '0.00',
    items: [
        {
            id: 1,
            product_id: 1,
            product_name: 'Indomie Goreng Original',
            unit_code: 'pcs',
            qty: '2.0000',
            unit_sell_price: '3500.00',
            is_member_price: false,
            discount_amount: '0.00',
            line_total: '7000.00',
        },
        {
            id: 2,
            product_id: 2,
            product_name: 'Beras Ramos Super Curah',
            unit_code: 'kg',
            qty: '1.0000',
            unit_sell_price: '15000.00',
            is_member_price: false,
            discount_amount: '0.00',
            line_total: '15000.00',
        },
    ],
};

export default function AdminSettings({
    storeProfile,
    branding,
    receipt,
    inventoryRules,
    qris,
    aiVision,
    roles,
    permissions,
}: SettingsPageProps) {
    const [tab, setTab] = useState<'store' | 'receipt' | 'rules' | 'ai' | 'rbac'>('store');
    const [rbacDraft, setRbacDraft] = useState<Record<number, number[]>>(() => {
        const map: Record<number, number[]> = {};
        for (const r of roles) {
            map[r.id] = [...r.permission_ids];
        }
        return map;
    });

    const profileForm = useForm({
        name: storeProfile.name,
        address: storeProfile.address,
        phone: storeProfile.phone,
        timezone: storeProfile.timezone,
        accent_preset: branding.accent_preset,
        primary_hex: branding.primary_hex,
        default_theme: branding.default_theme,
    });

    const receiptForm = useForm({
        paper_width_mm: receipt.paper_width_mm,
        header_text: receipt.header_lines.join('\n'),
        footer_text: receipt.footer_lines.join('\n'),
        show_cashier_name: receipt.show_cashier_name,
        show_customer_total_debt: receipt.show_customer_total_debt,
        auto_kick_drawer_on_cash: receipt.auto_kick_drawer_on_cash,
    });

    const rulesForm = useForm({
        block_zero_cost_sale: inventoryRules.block_zero_cost_sale,
        sell_price_rounding_step: inventoryRules.sell_price_rounding_step,
        default_customer_credit_limit: inventoryRules.default_customer_credit_limit,
        tax_rate_percent: inventoryRules.tax_rate_percent ?? 0,
    });

    const qrisForm = useForm<{
        merchant_name: string;
        nmid: string;
        qris_image: File | null;
    }>({
        merchant_name: qris.merchant_name,
        nmid: qris.nmid,
        qris_image: null,
    });

    const aiForm = useForm({
        provider: aiVision.provider,
        model: aiVision.model,
        api_key: '',
        clear_api_key: false,
    });

    const previewReceiptText = useMemo(() => {
        const cfg: ReceiptConfig = {
            store_name: profileForm.data.name,
            store_address: profileForm.data.address,
            store_phone: profileForm.data.phone,
            paper_width_mm: Number(receiptForm.data.paper_width_mm),
            header_lines: receiptForm.data.header_text
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean),
            footer_lines: receiptForm.data.footer_text
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean),
            show_cashier_name: receiptForm.data.show_cashier_name,
            show_customer_total_debt: receiptForm.data.show_customer_total_debt,
            auto_kick_drawer_on_cash: receiptForm.data.auto_kick_drawer_on_cash,
        };
        return formatReceiptPlainText(DEMO_PREVIEW_TX, cfg, cfg.paper_width_mm);
    }, [profileForm.data, receiptForm.data]);

    const toggleRolePermission = (roleId: number, permId: number) => {
        setRbacDraft((prev) => {
            const current = prev[roleId] ?? [];
            const exists = current.includes(permId);
            return {
                ...prev,
                [roleId]: exists
                    ? current.filter((id) => id !== permId)
                    : [...current, permId],
            };
        });
    };

    const saveRbacRole = (roleId: number) => {
        router.put(
            '/settings/rbac',
            { role_id: roleId, permission_ids: rbacDraft[roleId] ?? [] },
            { preserveScroll: true },
        );
    };

    return (
        <AppShell>
            <Head title="Pengaturan Super Admin" />

            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-[28px]">
                        Pengaturan Super Admin
                    </h1>
                    <p className="text-xs text-muted-foreground">
                        Kelola profil toko, format struk 58/80mm, aturan HPP, QRIS Statis, Vision AI, RBAC, & Backup 1-Klik tanpa coding.
                    </p>
                </div>

                <a
                    href="/settings/backup-download"
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-nav-active px-4 text-xs font-semibold text-nav-active-foreground hover:opacity-90"
                >
                    <DatabaseBackup className="h-4 w-4" />
                    <span>Backup Data (1-Klik JSON)</span>
                </a>
            </div>

            {/* Settings Tabs */}
            <div className="mb-5 flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                    [
                        ['store', 'Profil & Tema', Store],
                        ['receipt', 'Struk Thermal', Printer],
                        ['rules', 'HPP & QRIS Statis', QrCode],
                        ['ai', 'Vision AI Nota', Sparkles],
                        ['rbac', 'Matriks RBAC', Shield],
                    ] as const
                ).map(([key, label, Icon]) => (
                    <button
                        key={key}
                        type="button"
                        onClick={() => setTab(key)}
                        className={cn(
                            'inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition-all',
                            tab === key
                                ? 'bg-nav-active text-nav-active-foreground shadow-sm'
                                : 'border border-border bg-card text-muted-foreground hover:text-foreground',
                        )}
                    >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                    </button>
                ))}
            </div>

            {/* TAB 1: STORE PROFILE & BRANDING */}
            {tab === 'store' && (
                <form
                    onSubmit={(e: FormEvent) => {
                        e.preventDefault();
                        profileForm.put('/settings/profile', { preserveScroll: true });
                    }}
                    className="bento-card max-w-2xl space-y-4 p-6"
                >
                    <div className="flex items-center gap-2">
                        <Palette className="h-4.5 w-4.5 text-primary" />
                        <h2 className="text-base font-bold text-foreground">
                            Identitas Toko & Warna Aksen
                        </h2>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label className="mb-1 block text-xs font-semibold">Nama Toko</label>
                            <input
                                type="text"
                                required
                                value={profileForm.data.name}
                                onChange={(e) => profileForm.setData('name', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                            />
                        </div>
                        <div>
                            <label className="mb-1 block text-xs font-semibold">Nomor Telepon / WA</label>
                            <input
                                type="text"
                                value={profileForm.data.phone}
                                onChange={(e) => profileForm.setData('phone', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                            />
                        </div>
                    </div>

                    <div>
                        <label className="mb-1 block text-xs font-semibold">Alamat Toko (Tampil di Struk)</label>
                        <input
                            type="text"
                            value={profileForm.data.address}
                            onChange={(e) => profileForm.setData('address', e.target.value)}
                            className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                        />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label className="mb-1 block text-xs font-semibold">Zona Waktu Toko (Cutoff Laporan)</label>
                            <select
                                value={profileForm.data.timezone}
                                onChange={(e) => profileForm.setData('timezone', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-xs"
                            >
                                <option value="Asia/Jakarta">WIB — Asia/Jakarta</option>
                                <option value="Asia/Makassar">WITA — Asia/Makassar</option>
                                <option value="Asia/Jayapura">WIT — Asia/Jayapura</option>
                            </select>
                        </div>
                        <div>
                            <label className="mb-1 block text-xs font-semibold">Preset Warna Aksen</label>
                            <div className="flex flex-wrap gap-2 pt-1">
                                {ACCENT_PRESETS.map((p) => (
                                    <button
                                        key={p.key}
                                        type="button"
                                        onClick={() => {
                                            profileForm.setData('accent_preset', p.key);
                                            profileForm.setData('primary_hex', p.hex);
                                        }}
                                        className={cn(
                                            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold',
                                            profileForm.data.accent_preset === p.key
                                                ? 'border-foreground bg-surface-subtle text-foreground'
                                                : 'border-border text-muted-foreground',
                                        )}
                                    >
                                        <span
                                            className="h-3 w-3 rounded-full"
                                            style={{ backgroundColor: p.hex }}
                                        />
                                        <span>{p.name}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    <button
                        type="submit"
                        disabled={profileForm.processing}
                        className="h-11 rounded-full bg-primary px-6 text-xs font-bold text-primary-foreground hover:opacity-95 disabled:opacity-50"
                    >
                        Simpan Profil Toko
                    </button>
                </form>
            )}

            {/* TAB 2: RECEIPT SETTINGS + LIVE MONOSPACE PREVIEW */}
            {tab === 'receipt' && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.15fr_1fr]">
                    <form
                        onSubmit={(e: FormEvent) => {
                            e.preventDefault();
                            receiptForm.put('/settings/receipt', { preserveScroll: true });
                        }}
                        className="bento-card space-y-4 p-6"
                    >
                        <h2 className="text-base font-bold text-foreground">
                            Format Struk Thermal Offline (ESC/POS)
                        </h2>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Lebar Kertas Default</label>
                            <div className="grid grid-cols-2 gap-2">
                                {([58, 80] as const).map((w) => (
                                    <button
                                        key={w}
                                        type="button"
                                        onClick={() => receiptForm.setData('paper_width_mm', w)}
                                        className={cn(
                                            'h-10 rounded-xl border text-xs font-bold',
                                            receiptForm.data.paper_width_mm === w
                                                ? 'border-primary bg-nav-active text-nav-active-foreground'
                                                : 'border-border bg-surface-subtle text-muted-foreground',
                                        )}
                                    >
                                        {w} mm ({w === 58 ? '32 kolom' : '48 kolom'})
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">
                                Baris Header Struk (1 baris per enter)
                            </label>
                            <textarea
                                rows={2}
                                value={receiptForm.data.header_text}
                                onChange={(e) => receiptForm.setData('header_text', e.target.value)}
                                className="w-full rounded-xl border border-border bg-surface-subtle p-3 font-mono text-xs"
                            />
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">
                                Baris Footer Struk (Ucapan terima kasih / info retur)
                            </label>
                            <textarea
                                rows={2}
                                value={receiptForm.data.footer_text}
                                onChange={(e) => receiptForm.setData('footer_text', e.target.value)}
                                className="w-full rounded-xl border border-border bg-surface-subtle p-3 font-mono text-xs"
                            />
                        </div>

                        <div className="space-y-2 text-xs font-medium">
                            <label className="flex items-center gap-2">
                                <input
                                    type="checkbox"
                                    checked={receiptForm.data.show_cashier_name}
                                    onChange={(e) => receiptForm.setData('show_cashier_name', e.target.checked)}
                                    className="h-4 w-4 accent-primary"
                                />
                                <span>Tampilkan nama kasir pada struk</span>
                            </label>
                            <label className="flex items-center gap-2">
                                <input
                                    type="checkbox"
                                    checked={receiptForm.data.show_customer_total_debt}
                                    onChange={(e) =>
                                        receiptForm.setData('show_customer_total_debt', e.target.checked)
                                    }
                                    className="h-4 w-4 accent-primary"
                                />
                                <span>Tampilkan total sisa kasbon pelanggan di bawah struk</span>
                            </label>
                            <label className="flex items-center gap-2">
                                <input
                                    type="checkbox"
                                    checked={receiptForm.data.auto_kick_drawer_on_cash}
                                    onChange={(e) =>
                                        receiptForm.setData('auto_kick_drawer_on_cash', e.target.checked)
                                    }
                                    className="h-4 w-4 accent-primary"
                                />
                                <span>Kirim sinyal buka laci kasir (ESC p) otomatis saat bayar Tunai</span>
                            </label>
                        </div>

                        <button
                            type="submit"
                            disabled={receiptForm.processing}
                            className="h-11 rounded-full bg-primary px-6 text-xs font-bold text-primary-foreground"
                        >
                            Simpan Format Struk
                        </button>
                    </form>

                    {/* Live Preview */}
                    <div className="bento-card flex flex-col items-center p-6">
                        <p className="mb-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                            Pratinjau Live ({receiptForm.data.paper_width_mm}mm)
                        </p>
                        <div className="w-full max-w-[340px] rounded-xl bg-white p-4 text-[#111318] shadow-sm ring-1 ring-black/10">
                            <pre className="whitespace-pre-wrap font-mono text-[11px] leading-[1.45]">
                                {previewReceiptText}
                            </pre>
                        </div>
                    </div>
                </div>
            )}

            {/* TAB 3: INVENTORY RULES & STATIC QRIS */}
            {tab === 'rules' && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    <form
                        onSubmit={(e: FormEvent) => {
                            e.preventDefault();
                            rulesForm.put('/settings/inventory-rules', { preserveScroll: true });
                        }}
                        className="bento-card space-y-4 p-6"
                    >
                        <h2 className="text-base font-bold text-foreground">
                            Aturan HPP & Saran Pembulatan Harga Jual
                        </h2>

                        <label className="flex items-start gap-2.5 rounded-2xl border border-border bg-surface-subtle p-3.5 text-xs">
                            <input
                                type="checkbox"
                                checked={rulesForm.data.block_zero_cost_sale}
                                onChange={(e) => rulesForm.setData('block_zero_cost_sale', e.target.checked)}
                                className="mt-0.5 h-4 w-4 accent-primary"
                            />
                            <span>
                                <strong>Aktifkan Zero-Cost Sale Guard (Disarankan):</strong> Blokir checkout jika produk belum punya HPP (`avg_cost = 0` & `last_buy_cost = 0`) agar tidak memunculkan laba palsu 100%.
                            </span>
                        </label>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">
                                Kelipatan Saran Pembulatan Harga Jual di Stok Masuk
                            </label>
                            <select
                                value={rulesForm.data.sell_price_rounding_step}
                                onChange={(e) =>
                                    rulesForm.setData('sell_price_rounding_step', Number(e.target.value))
                                }
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-xs font-semibold"
                            >
                                <option value={100}>Rp 100</option>
                                <option value={500}>Rp 500 (Default ritel Indonesia)</option>
                                <option value={1000}>Rp 1.000</option>
                            </select>
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">
                                Plafon Kasbon Awal Pelanggan Baru (Rp)
                            </label>
                            <input
                                type="number"
                                min={0}
                                value={rulesForm.data.default_customer_credit_limit}
                                onChange={(e) =>
                                    rulesForm.setData('default_customer_credit_limit', Number(e.target.value) || 0)
                                }
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-xs font-semibold"
                            />
                            <p className="mt-1 text-[11px] text-muted-foreground">
                                Nilai default (disarankan Rp 0) saat kasir menambahkan pelanggan baru; ubah plafon per pelanggan tetap wajib Manajer/Super Admin.
                            </p>
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">
                                Tarif Pajak Penjualan Server-Side (%)
                            </label>
                            <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.01"
                                value={rulesForm.data.tax_rate_percent}
                                onChange={(e) =>
                                    rulesForm.setData('tax_rate_percent', Number(e.target.value) || 0)
                                }
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-xs font-semibold"
                            />
                            <p className="mt-1 text-[11px] text-muted-foreground">
                                Dihitung 100% di server (0% = tanpa pajak). Browser kasir tidak dapat mengubah nilai pajak.
                            </p>
                        </div>

                        <button
                            type="submit"
                            disabled={rulesForm.processing}
                            className="h-11 rounded-full bg-primary px-6 text-xs font-bold text-primary-foreground"
                        >
                            Simpan Aturan Inventori
                        </button>
                    </form>

                    <form
                        onSubmit={(e: FormEvent) => {
                            e.preventDefault();
                            qrisForm.post('/settings/qris', {
                                preserveScroll: true,
                                forceFormData: true,
                            });
                        }}
                        className="bento-card space-y-4 p-6"
                    >
                        <h2 className="text-base font-bold text-foreground">
                            Konfigurasi QRIS Statis Merchant
                        </h2>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">Nama Merchant QRIS</label>
                            <input
                                type="text"
                                required
                                value={qrisForm.data.merchant_name}
                                onChange={(e) => qrisForm.setData('merchant_name', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm"
                            />
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">NMID Merchant</label>
                            <input
                                type="text"
                                required
                                value={qrisForm.data.nmid}
                                onChange={(e) => qrisForm.setData('nmid', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-xs"
                            />
                        </div>

                        <div>
                            <label className="mb-1 block text-xs font-semibold">
                                Upload Gambar QRIS Statis (PNG/JPG, maks 4MB)
                            </label>
                            <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => qrisForm.setData('qris_image', e.target.files?.[0] ?? null)}
                                className="w-full rounded-xl border border-border bg-surface-subtle p-2 text-xs"
                            />
                        </div>

                        {qris.image_url && (
                            <div className="inline-flex flex-col items-center rounded-xl bg-white p-3 ring-1 ring-black/10">
                                <img src={qris.image_url} alt="QRIS Toko" className="h-28 w-28 object-contain" />
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={qrisForm.processing}
                            className="h-11 rounded-full bg-primary px-6 text-xs font-bold text-primary-foreground"
                        >
                            Simpan QRIS Statis
                        </button>
                    </form>
                </div>
            )}

            {/* TAB 4: VISION AI SETTINGS */}
            {tab === 'ai' && (
                <form
                    onSubmit={(e: FormEvent) => {
                        e.preventDefault();
                        aiForm.put('/settings/ai-vision', {
                            preserveScroll: true,
                            onSuccess: () => aiForm.setData('api_key', ''),
                        });
                    }}
                    className="bento-card max-w-xl space-y-4 p-6"
                >
                    <div className="flex items-center justify-between">
                        <h2 className="text-base font-bold text-foreground">
                            Konfigurasi Vision AI Pembaca Nota
                        </h2>
                        {aiVision.has_api_key ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                API Key Terenkripsi Aktif
                            </span>
                        ) : (
                            <span className="rounded-full bg-amber-500/15 px-3 py-1 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                                Mode Simulasi (Belum ada API Key)
                            </span>
                        )}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="mb-1 block text-xs font-semibold">Provider AI</label>
                            <select
                                value={aiForm.data.provider}
                                onChange={(e) => aiForm.setData('provider', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-xs font-semibold"
                            >
                                <option value="gemini">Google Gemini (Disarankan)</option>
                                <option value="openai">OpenAI Vision</option>
                            </select>
                        </div>
                        <div>
                            <label className="mb-1 block text-xs font-semibold">Model Vision</label>
                            <input
                                type="text"
                                required
                                value={aiForm.data.model}
                                onChange={(e) => aiForm.setData('model', e.target.value)}
                                className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-xs"
                            />
                        </div>
                    </div>

                    <div>
                        <label className="mb-1 block text-xs font-semibold">
                            API Key Baru (Disimpan Terenkripsi AES-256)
                        </label>
                        <input
                            type="password"
                            placeholder={
                                aiVision.has_api_key
                                    ? 'Kosongkan untuk mempertahankan API Key saat ini...'
                                    : 'Tempel Gemini / OpenAI API Key Anda...'
                            }
                            value={aiForm.data.api_key}
                            onChange={(e) => aiForm.setData('api_key', e.target.value)}
                            className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 font-mono text-xs"
                        />
                    </div>

                    {aiVision.has_api_key && (
                        <label className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400">
                            <input
                                type="checkbox"
                                checked={aiForm.data.clear_api_key}
                                onChange={(e) => aiForm.setData('clear_api_key', e.target.checked)}
                                className="h-4 w-4 accent-rose-600"
                            />
                            <span>Hapus API Key tersimpan (kembali ke mode simulasi)</span>
                        </label>
                    )}

                    <button
                        type="submit"
                        disabled={aiForm.processing}
                        className="h-11 rounded-full bg-primary px-6 text-xs font-bold text-primary-foreground"
                    >
                        Simpan Konfigurasi AI
                    </button>
                </form>
            )}

            {/* TAB 5: DYNAMIC RBAC MATRIX */}
            {tab === 'rbac' && (
                <div className="bento-card overflow-x-auto p-6">
                    <h2 className="mb-1 text-base font-bold text-foreground">
                        Matriks Hak Akses Dinamis (RBAC)
                    </h2>
                    <p className="mb-4 text-xs text-muted-foreground">
                        Atur izin Manajer & Pegawai tanpa coding. Setiap perubahan otomatis tercatat di Audit Log.
                    </p>

                    <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                        <thead>
                            <tr className="border-b border-border text-muted-foreground">
                                <th className="py-2.5 pr-4 font-semibold">Izin & Modul</th>
                                {roles.map((r) => (
                                    <th key={r.id} className="px-3 py-2.5 text-center font-semibold">
                                        {r.name}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/70">
                            {permissions.map((perm) => (
                                <tr key={perm.id}>
                                    <td className="py-3 pr-4">
                                        <p className="font-mono font-bold text-foreground">{perm.slug}</p>
                                        <p className="text-[11px] text-muted-foreground">
                                            [{perm.module}] {perm.description}
                                        </p>
                                    </td>
                                    {roles.map((role) => {
                                        const isSuper = role.slug === 'super_admin';
                                        const checked =
                                            isSuper || (rbacDraft[role.id] ?? []).includes(perm.id);
                                        return (
                                            <td key={role.id} className="px-3 py-3 text-center">
                                                <input
                                                    type="checkbox"
                                                    disabled={isSuper}
                                                    checked={checked}
                                                    onChange={() => toggleRolePermission(role.id, perm.id)}
                                                    className="h-4 w-4 accent-primary disabled:opacity-60"
                                                />
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                        <tfoot>
                            <tr className="border-t border-border">
                                <td className="pt-4 text-[11px] text-muted-foreground">
                                    Simpan perubahan per role:
                                </td>
                                {roles.map((role) => (
                                    <td key={role.id} className="px-3 pt-4 text-center">
                                        {role.slug === 'super_admin' ? (
                                            <span className="text-[11px] text-muted-foreground">Terkunci Penuh</span>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => saveRbacRole(role.id)}
                                                className="rounded-full bg-primary px-3.5 py-1.5 text-[11px] font-bold text-primary-foreground hover:opacity-95"
                                            >
                                                Simpan {role.name}
                                            </button>
                                        )}
                                    </td>
                                ))}
                            </tr>
                        </tfoot>
                    </table>
                </div>
            )}
        </AppShell>
    );
}
