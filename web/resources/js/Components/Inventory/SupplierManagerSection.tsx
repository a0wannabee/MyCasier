import { BentoCard } from '@/Components/ui/BentoCard';
import { cn } from '@/lib/utils';
import type { ProductItem, SupplierItem } from '@/types';
import { router, useForm } from '@inertiajs/react';
import {
    Building2,
    Edit3,
    MapPin,
    MessageCircle,
    Package,
    Plus,
    Search,
    Trash2,
    User,
    X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';

interface SupplierManagerSectionProps {
    suppliers: SupplierItem[];
    products?: ProductItem[];
}

function formatWaLink(phone: string): string | null {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8) {
        return null;
    }
    const intl = digits.startsWith('0')
        ? `62${digits.slice(1)}`
        : digits.startsWith('62')
          ? digits
          : `62${digits}`;
    return `https://wa.me/${intl}`;
}

export function SupplierManagerSection({
    suppliers,
    products = [],
}: SupplierManagerSectionProps) {
    const [editingSupplier, setEditingSupplier] = useState<SupplierItem | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCatalogProductId, setSelectedCatalogProductId] = useState('');

    const form = useForm({
        name: '',
        pic_name: '',
        products_supplied: '',
        phone: '',
        address: '',
        notes: '',
    });

    const filteredSuppliers = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) {
            return suppliers;
        }
        return suppliers.filter(
            (s) =>
                s.name.toLowerCase().includes(q) ||
                (s.pic_name ?? '').toLowerCase().includes(q) ||
                (s.products_supplied ?? '').toLowerCase().includes(q) ||
                (s.phone ?? '').toLowerCase().includes(q) ||
                (s.address ?? '').toLowerCase().includes(q),
        );
    }, [suppliers, searchQuery]);

    const startEdit = (sup: SupplierItem) => {
        setEditingSupplier(sup);
        form.clearErrors();
        form.setData({
            name: sup.name,
            pic_name: sup.pic_name ?? '',
            products_supplied: sup.products_supplied ?? '',
            phone: sup.phone ?? '',
            address: sup.address ?? '',
            notes: sup.notes ?? '',
        });
    };

    const cancelEdit = () => {
        setEditingSupplier(null);
        form.clearErrors();
        form.reset();
    };

    const appendCatalogProduct = () => {
        if (!selectedCatalogProductId) return;
        const found = products.find((p) => String(p.id) === selectedCatalogProductId);
        if (!found) return;
        const label = `${found.name} (${found.sku})`;
        const current = form.data.products_supplied.trim();
        const alreadyListed = current.toLowerCase().includes(found.sku.toLowerCase());
        if (!alreadyListed) {
            form.setData(
                'products_supplied',
                current ? `${current}, ${label}` : label,
            );
        }
        setSelectedCatalogProductId('');
    };

    const handleSubmit = (e: FormEvent) => {
        e.preventDefault();
        if (editingSupplier) {
            form.put(`/suppliers/${editingSupplier.id}`, {
                preserveScroll: true,
                onSuccess: () => {
                    setEditingSupplier(null);
                    form.reset();
                },
            });
        } else {
            form.post('/suppliers', {
                preserveScroll: true,
                onSuccess: () => form.reset(),
            });
        }
    };

    return (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left Form Card */}
            <BentoCard
                title={
                    editingSupplier
                        ? `Edit Supplier: ${editingSupplier.name}`
                        : 'Tambah Data Supplier'
                }
                action={
                    editingSupplier ? (
                        <button
                            type="button"
                            onClick={cancelEdit}
                            className="inline-flex h-8 items-center gap-1 rounded-full border border-border px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                        >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Batal</span>
                        </button>
                    ) : undefined
                }
                className="lg:col-span-5"
            >
                <form onSubmit={handleSubmit} className="space-y-3.5">
                    <div>
                        <label
                            htmlFor="sup-name"
                            className="mb-1 block text-xs font-medium text-muted-foreground"
                        >
                            Nama Perusahaan / Supplier
                        </label>
                        <input
                            id="sup-name"
                            type="text"
                            required
                            value={form.data.name}
                            onChange={(e) => form.setData('name', e.target.value)}
                            placeholder="Contoh: PT Sumber Makmur Jaya"
                            className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm text-foreground focus:border-primary focus:bg-card"
                        />
                        {form.errors.name && (
                            <p className="mt-1 text-xs text-rose-600">{form.errors.name}</p>
                        )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label
                                htmlFor="sup-pic"
                                className="mb-1 block text-xs font-medium text-muted-foreground"
                            >
                                Nama PIC / Sales
                            </label>
                            <input
                                id="sup-pic"
                                type="text"
                                value={form.data.pic_name}
                                onChange={(e) => form.setData('pic_name', e.target.value)}
                                placeholder="Contoh: Pak Budi (Sales)"
                                className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm text-foreground focus:border-primary focus:bg-card"
                            />
                        </div>

                        <div>
                            <label
                                htmlFor="sup-phone"
                                className="mb-1 block text-xs font-medium text-muted-foreground"
                            >
                                No. WhatsApp (WA)
                            </label>
                            <input
                                id="sup-phone"
                                type="text"
                                value={form.data.phone}
                                onChange={(e) => form.setData('phone', e.target.value)}
                                placeholder="0812-xxxx-xxxx"
                                className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 font-mono text-sm text-foreground focus:border-primary focus:bg-card"
                            />
                        </div>
                    </div>

                    <div>
                        <label
                            htmlFor="sup-products"
                            className="mb-1 block text-xs font-medium text-muted-foreground"
                        >
                            Produk yang Disuplai
                        </label>
                        {products.length > 0 && (
                            <div className="mb-2 flex items-center gap-1.5">
                                <select
                                    aria-label="Ambil produk dari katalog SKU"
                                    value={selectedCatalogProductId}
                                    onChange={(e) =>
                                        setSelectedCatalogProductId(e.target.value)
                                    }
                                    className="h-10 min-w-0 flex-1 rounded-[12px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary"
                                >
                                    <option value="">
                                        + Ambil produk dari katalog SKU...
                                    </option>
                                    {products.map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.name} ({p.sku})
                                        </option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    disabled={!selectedCatalogProductId}
                                    onClick={appendCatalogProduct}
                                    className="inline-flex h-10 shrink-0 items-center gap-1 rounded-[12px] border border-primary/35 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary/18 disabled:opacity-45"
                                >
                                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Sisipkan</span>
                                </button>
                            </div>
                        )}
                        <textarea
                            id="sup-products"
                            rows={2}
                            value={form.data.products_supplied}
                            onChange={(e) =>
                                form.setData('products_supplied', e.target.value)
                            }
                            placeholder="Contoh: Indomie Goreng, Minyak Goreng 1L, Gula Pasir"
                            className="w-full rounded-[14px] border border-border bg-surface-subtle p-3 text-sm text-foreground focus:border-primary focus:bg-card"
                        />
                    </div>

                    <div>
                        <label
                            htmlFor="sup-address"
                            className="mb-1 block text-xs font-medium text-muted-foreground"
                        >
                            Alamat Perusahaan
                        </label>
                        <textarea
                            id="sup-address"
                            rows={2}
                            value={form.data.address}
                            onChange={(e) => form.setData('address', e.target.value)}
                            placeholder="Jalan, kecamatan, kota..."
                            className="w-full rounded-[14px] border border-border bg-surface-subtle p-3 text-sm text-foreground focus:border-primary focus:bg-card"
                        />
                    </div>

                    <div>
                        <label
                            htmlFor="sup-notes"
                            className="mb-1 block text-xs font-medium text-muted-foreground"
                        >
                            Catatan Tempo / Jadwal Kunjungan (Opsional)
                        </label>
                        <input
                            id="sup-notes"
                            type="text"
                            value={form.data.notes}
                            onChange={(e) => form.setData('notes', e.target.value)}
                            placeholder="Contoh: Tempo 14 hari, kirim tiap Selasa & Jumat"
                            className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm text-foreground focus:border-primary focus:bg-card"
                        />
                    </div>

                    <button
                        type="submit"
                        disabled={form.processing}
                        className="h-11 w-full rounded-full bg-nav-active text-sm font-semibold text-nav-active-foreground shadow-xs hover:opacity-90 disabled:opacity-50"
                    >
                        {form.processing
                            ? 'Menyimpan...'
                            : editingSupplier
                              ? 'Simpan Perubahan Supplier'
                              : 'Simpan Data Supplier'}
                    </button>
                </form>
            </BentoCard>

            {/* Right Directory List Card */}
            <BentoCard
                title={`Daftar Supplier (${filteredSuppliers.length})`}
                className="lg:col-span-7"
            >
                <div className="mb-4 relative">
                    <Search
                        className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                    />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Cari nama perusahaan, PIC/sales, produk, atau no WA..."
                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle pr-4 pl-10 text-sm text-foreground focus:border-primary focus:bg-card"
                    />
                </div>

                {filteredSuppliers.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-border py-10 text-center">
                        <Building2
                            className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50"
                            aria-hidden="true"
                        />
                        <p className="text-sm font-medium text-foreground">
                            {suppliers.length === 0
                                ? 'Belum ada data supplier tersimpan'
                                : 'Tidak ada supplier yang cocok dengan pencarian'}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                            Isi form di sebelah kiri untuk menambahkan perusahaan supplier dan PIC/sales.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {filteredSuppliers.map((sup) => {
                            const waHref = sup.phone ? formatWaLink(sup.phone) : null;
                            const isEditingThis = editingSupplier?.id === sup.id;

                            return (
                                <div
                                    key={sup.id}
                                    className={cn(
                                        'rounded-2xl border p-4 transition-colors',
                                        isEditingThis
                                            ? 'border-primary bg-primary/[0.04]'
                                            : 'border-border bg-surface-subtle/50',
                                    )}
                                >
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0 flex-1 space-y-1.5">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <h4 className="text-sm font-bold text-foreground">
                                                    {sup.name}
                                                </h4>
                                                {sup.pic_name && (
                                                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] font-medium text-foreground">
                                                        <User
                                                            className="h-3 w-3 text-primary"
                                                            aria-hidden="true"
                                                        />
                                                        <span>PIC: {sup.pic_name}</span>
                                                    </span>
                                                )}
                                            </div>

                                            {sup.products_supplied && (
                                                <p className="flex items-start gap-1.5 text-xs text-foreground">
                                                    <Package
                                                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                                                        aria-hidden="true"
                                                    />
                                                    <span>{sup.products_supplied}</span>
                                                </p>
                                            )}

                                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                                                {sup.phone ? (
                                                    waHref ? (
                                                        <a
                                                            href={waHref}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                                                        >
                                                            <MessageCircle
                                                                className="h-3.5 w-3.5"
                                                                aria-hidden="true"
                                                            />
                                                            <span>WA: {sup.phone}</span>
                                                        </a>
                                                    ) : (
                                                        <span className="font-mono">
                                                            WA: {sup.phone}
                                                        </span>
                                                    )
                                                ) : (
                                                    <span>Belum ada No. WA</span>
                                                )}

                                                {sup.address && (
                                                    <span className="inline-flex items-center gap-1">
                                                        <MapPin
                                                            className="h-3.5 w-3.5 shrink-0"
                                                            aria-hidden="true"
                                                        />
                                                        <span>{sup.address}</span>
                                                    </span>
                                                )}
                                            </div>

                                            {sup.notes && (
                                                <p className="text-[11px] text-muted-foreground">
                                                    Catatan: {sup.notes}
                                                </p>
                                            )}
                                        </div>

                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => startEdit(sup)}
                                                aria-label={`Edit supplier ${sup.name}`}
                                                className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
                                            >
                                                <Edit3 className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    router.delete(`/suppliers/${sup.id}`, {
                                                        preserveScroll: true,
                                                    })
                                                }
                                                aria-label={`Hapus supplier ${sup.name}`}
                                                className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                                            >
                                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </BentoCard>
        </div>
    );
}
