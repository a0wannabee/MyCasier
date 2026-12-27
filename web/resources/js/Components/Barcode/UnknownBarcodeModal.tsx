import { inspectBarcode } from '@/lib/barcode';
import { cn, csrfFetch, formatRupiah } from '@/lib/utils';
import type {
    InactiveBarcodeItem,
    ProductItem,
    UnitItem,
} from '@/types';
import {
    AlertTriangle,
    Barcode,
    Check,
    Link2,
    Lock,
    PackagePlus,
    Power,
    Search,
    X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';

export interface UnknownBarcodeModalProps {
    open: boolean;
    scannedBarcode: string | null;
    context: 'pos' | 'stock_in';
    products: ProductItem[];
    inactiveHit: InactiveBarcodeItem | null;
    canManageProducts: boolean;
    categories?: Array<{ id: number; name: string }>;
    units?: UnitItem[];
    onClose: () => void;
    onProductLinked: (
        updatedProduct: ProductItem,
        targetUnitId: number,
        releasedInactiveBarcode?: string | null,
    ) => void;
    onProductReactivated: (
        reactivatedProduct: ProductItem,
        targetUnitId: number,
        barcode: string,
    ) => void;
    onProductQuickCreated?: (
        createdProduct: ProductItem,
        createdUnitId: number,
    ) => void;
}

export function UnknownBarcodeModal({
    open,
    scannedBarcode,
    context,
    products,
    inactiveHit,
    canManageProducts,
    categories = [],
    units = [],
    onClose,
    onProductLinked,
    onProductReactivated,
    onProductQuickCreated,
}: UnknownBarcodeModalProps) {
    const [activeTab, setActiveTab] = useState<'link' | 'create'>('link');
    const [searchText, setSearchText] = useState('');
    const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
    const [selectedUnitId, setSelectedUnitId] = useState<number | null>(null);
    const [managerPin, setManagerPin] = useState('');
    const [needsPinPrompt, setNeedsPinPrompt] = useState(!canManageProducts);
    const [submitting, setSubmitting] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    // Quick-create state (Stock-In only)
    const [newName, setNewName] = useState('');
    const [newCategoryId, setNewCategoryId] = useState<string>('');
    const [scannedUnitType, setScannedUnitType] = useState<'base' | 'packaging'>('base');
    const [baseUnitId, setBaseUnitId] = useState<number>(units[0]?.id ?? 1);
    const [packagingUnitId, setPackagingUnitId] = useState<number>(
        units.find((u) => u.code === 'dus' || u.code === 'pack')?.id ?? units[0]?.id ?? 1,
    );
    const [packagingConversion, setPackagingConversion] = useState('12');
    const [baseSellPrice, setBaseSellPrice] = useState('0');

    useEffect(() => {
        if (open) {
            setActiveTab('link');
            setSearchText('');
            setSelectedProductId(null);
            setSelectedUnitId(null);
            setManagerPin('');
            setNeedsPinPrompt(!canManageProducts);
            setErrorMsg(null);
            setNewName('');
            setNewCategoryId(categories[0]?.id ? String(categories[0].id) : '');
            const pcs = units.find((u) => u.code === 'pcs') ?? units[0];
            if (pcs) {
                setBaseUnitId(pcs.id);
            }
            const pack =
                units.find((u) => u.code === 'dus' || u.code === 'pack') ??
                units.find((u) => u.id !== pcs?.id) ??
                pcs;
            if (pack) {
                setPackagingUnitId(pack.id);
            }
            setScannedUnitType('base');
            setPackagingConversion('12');
            setBaseSellPrice('0');
        }
    }, [open, scannedBarcode, canManageProducts, categories, units]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    const inspection = useMemo(
        () => inspectBarcode(scannedBarcode),
        [scannedBarcode],
    );

    const filteredProducts = useMemo(() => {
        const q = searchText.trim().toLowerCase();
        if (!q) {
            return products.slice(0, 12);
        }
        return products
            .filter(
                (p) =>
                    p.name.toLowerCase().includes(q) ||
                    p.sku.toLowerCase().includes(q),
            )
            .slice(0, 16);
    }, [products, searchText]);

    const selectedProduct = useMemo(
        () => products.find((p) => p.id === selectedProductId) ?? null,
        [products, selectedProductId],
    );

    const selectedUnit = useMemo(
        () =>
            selectedProduct?.units.find((u) => u.id === selectedUnitId) ?? null,
        [selectedProduct, selectedUnitId],
    );

    if (!open || !scannedBarcode) {
        return null;
    }

    const handleSelectProduct = (prod: ProductItem) => {
        setSelectedProductId(prod.id);
        const emptyBarcodeUnit = prod.units.find((u) => !u.barcode && u.id);
        const fallbackUnit =
            prod.units.find((u) => u.is_base && u.id) ?? prod.units[0];
        setSelectedUnitId(emptyBarcodeUnit?.id ?? fallbackUnit?.id ?? null);
        setErrorMsg(null);
    };

    const handleReactivateInactive = async () => {
        if (!inactiveHit || submitting) {
            return;
        }
        if (needsPinPrompt && managerPin.trim().length < 4) {
            setErrorMsg('Masukkan 6 digit PIN Manajer terlebih dahulu.');
            return;
        }

        setSubmitting(true);
        setErrorMsg(null);
        try {
            const res = await csrfFetch(
                `/products/${inactiveHit.product_id}/reactivate`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        manager_pin: needsPinPrompt ? managerPin.trim() : undefined,
                    }),
                },
            );
            const json = (await res.json()) as {
                product?: ProductItem;
                message?: string;
                requires_pin?: boolean;
                errors?: Record<string, string[]>;
            };

            if (!res.ok || !json.product) {
                if (json.requires_pin) {
                    setNeedsPinPrompt(true);
                }
                const firstErr = json.errors
                    ? Object.values(json.errors)[0]?.[0]
                    : null;
                setErrorMsg(
                    firstErr ?? json.message ?? 'Gagal mengaktifkan produk lama.',
                );
                return;
            }

            onProductReactivated(
                json.product,
                inactiveHit.product_unit_id,
                inactiveHit.barcode,
            );
        } catch {
            setErrorMsg('Koneksi gagal saat mengaktifkan produk.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleLinkSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!selectedUnitId || submitting) {
            return;
        }
        if (needsPinPrompt && managerPin.trim().length < 4) {
            setErrorMsg('Masukkan 6 digit PIN Manajer untuk menyimpan barcode.');
            return;
        }

        setSubmitting(true);
        setErrorMsg(null);
        try {
            const res = await csrfFetch(
                `/products/units/${selectedUnitId}/link-barcode`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        barcode: scannedBarcode,
                        manager_pin: needsPinPrompt ? managerPin.trim() : undefined,
                    }),
                },
            );
            const json = (await res.json()) as {
                product?: ProductItem;
                released_inactive_barcode?: string | null;
                requires_pin?: boolean;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!res.ok || !json.product) {
                if (json.requires_pin) {
                    setNeedsPinPrompt(true);
                }
                const firstErr = json.errors
                    ? Object.values(json.errors)[0]?.[0]
                    : null;
                setErrorMsg(
                    firstErr ?? json.message ?? 'Gagal menautkan barcode.',
                );
                return;
            }

            onProductLinked(
                json.product,
                selectedUnitId,
                json.released_inactive_barcode ?? null,
            );
        } catch {
            setErrorMsg('Koneksi gagal saat menautkan barcode.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleQuickCreateSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!onProductQuickCreated || !newName.trim() || submitting) {
            return;
        }

        setSubmitting(true);
        setErrorMsg(null);
        try {
            const isPack =
                scannedUnitType === 'packaging' && packagingUnitId !== baseUnitId;
            const convNum = Math.max(1, Number(packagingConversion) || 1);
            const baseSellNum = Math.max(0, Number(baseSellPrice) || 0);

            const res = await csrfFetch('/stock-in/quick-product', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: newName.trim(),
                    category_id: newCategoryId ? Number(newCategoryId) : null,
                    base_unit_id: baseUnitId,
                    base_sell_price: baseSellNum,
                    barcode: isPack ? null : scannedBarcode,
                    packaging_unit_id: isPack ? packagingUnitId : null,
                    packaging_conversion: isPack ? convNum : null,
                    packaging_sell_price: isPack
                        ? Math.round(baseSellNum * convNum)
                        : null,
                    packaging_barcode: isPack ? scannedBarcode : null,
                }),
            });

            const json = (await res.json()) as {
                product?: ProductItem;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!res.ok || !json.product) {
                const firstErr = json.errors
                    ? Object.values(json.errors)[0]?.[0]
                    : null;
                setErrorMsg(
                    firstErr ?? json.message ?? 'Gagal membuat produk baru.',
                );
                return;
            }

            const targetUnit =
                json.product.units.find((u) =>
                    isPack ? !u.is_base : u.is_base,
                ) ?? json.product.units[0];

            onProductQuickCreated(json.product, targetUnit?.id ?? 0);
        } catch {
            setErrorMsg('Koneksi gagal saat membuat produk baru.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="unknown-barcode-modal-title"
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-2 backdrop-blur-xs sm:items-center sm:p-4"
        >
            <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-[22px] border border-border bg-card shadow-xl">
                {/* Header */}
                <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
                    <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-amber-500/15 text-amber-600 dark:text-amber-400">
                            <Barcode className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div>
                            <h3
                                id="unknown-barcode-modal-title"
                                className="text-base font-bold text-foreground"
                            >
                                {inactiveHit
                                    ? 'Barcode Milik Produk Nonaktif'
                                    : 'Barcode Belum Terdaftar'}
                            </h3>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                <span className="rounded-lg bg-surface-subtle px-2 py-0.5 font-mono text-xs font-bold text-primary">
                                    {scannedBarcode}
                                </span>
                                <span className="text-[11px] uppercase text-muted-foreground">
                                    {inspection.format}
                                    {inspection.wasUpca ? ' (UPC-A ke EAN-13)' : ''}
                                </span>
                            </div>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Tutup dialog barcode"
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-border text-muted-foreground hover:text-foreground"
                    >
                        <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                </div>

                {/* Body */}
                <div className="flex-1 space-y-4 overflow-y-auto p-5">
                    {inspection.warning && (
                        <div className="flex items-start gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>{inspection.warning}</span>
                        </div>
                    )}

                    {/* Inactive Product Detection Banner & 1-Click Reactivate */}
                    {inactiveHit && (
                        <div className="space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
                            <div>
                                <p className="text-xs font-bold text-amber-950 dark:text-amber-200">
                                    Terikat pada Produk Nonaktif:
                                </p>
                                <p className="mt-0.5 text-sm font-bold text-foreground">
                                    {inactiveHit.product_name}{' '}
                                    <span className="font-mono text-xs font-semibold text-muted-foreground">
                                        ({inactiveHit.unit_code.toUpperCase()} •{' '}
                                        {formatRupiah(Number(inactiveHit.sell_price))})
                                    </span>
                                </p>
                            </div>

                            <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleReactivateInactive()}
                                className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-emerald-600 px-4 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
                            >
                                <Power className="h-3.5 w-3.5" />
                                <span>
                                    Aktifkan Kembali "{inactiveHit.product_name}" &{' '}
                                    {context === 'pos'
                                        ? 'Masukkan ke Keranjang (+1)'
                                        : 'Masukkan ke Nota'}
                                </span>
                            </button>

                            <p className="text-[11px] text-muted-foreground">
                                Atau pilih produk aktif di bawah untuk <strong>memindahkan</strong>{' '}
                                barcode ini (otomatis melepas dari produk lama & tercatat di Audit Log).
                            </p>
                        </div>
                    )}

                    {/* Mode Switcher Tabs in Stock-In */}
                    {context === 'stock_in' && (
                        <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-surface-subtle p-1">
                            <button
                                type="button"
                                onClick={() => {
                                    setActiveTab('link');
                                    setErrorMsg(null);
                                }}
                                className={cn(
                                    'flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition-all',
                                    activeTab === 'link'
                                        ? 'bg-card text-foreground shadow-xs'
                                        : 'text-muted-foreground hover:text-foreground',
                                )}
                            >
                                <Link2 className="h-3.5 w-3.5" />
                                <span>Tautkan Produk Lama</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setActiveTab('create');
                                    setErrorMsg(null);
                                }}
                                className={cn(
                                    'flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition-all',
                                    activeTab === 'create'
                                        ? 'bg-card text-foreground shadow-xs'
                                        : 'text-muted-foreground hover:text-foreground',
                                )}
                            >
                                <PackagePlus className="h-3.5 w-3.5" />
                                <span>Buat Produk Baru</span>
                            </button>
                        </div>
                    )}

                    {errorMsg && (
                        <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                            {errorMsg}
                        </div>
                    )}

                    {activeTab === 'link' ? (
                        <form onSubmit={(e) => void handleLinkSubmit(e)} className="space-y-3.5">
                            <div>
                                <label className="mb-1 block text-xs font-semibold text-foreground">
                                    1. Cari Produk yang Sudah Ada di Katalog
                                </label>
                                <div className="relative">
                                    <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                                    <input
                                        type="text"
                                        autoFocus
                                        value={searchText}
                                        onChange={(e) => setSearchText(e.target.value)}
                                        placeholder="Ketik nama produk atau SKU..."
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle pr-3 pl-10 text-xs font-medium text-foreground focus:border-primary focus:bg-card focus:outline-none"
                                    />
                                </div>

                                <div className="mt-2 max-h-44 space-y-1 overflow-y-auto rounded-2xl border border-border bg-surface-subtle/50 p-1.5">
                                    {filteredProducts.length === 0 ? (
                                        <p className="py-5 text-center text-xs text-muted-foreground">
                                            Tidak ada produk cocok dengan "{searchText}".
                                        </p>
                                    ) : (
                                        filteredProducts.map((prod) => {
                                            const active = prod.id === selectedProductId;
                                            return (
                                                <button
                                                    key={prod.id}
                                                    type="button"
                                                    onClick={() => handleSelectProduct(prod)}
                                                    className={cn(
                                                        'flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition-colors',
                                                        active
                                                            ? 'bg-primary text-primary-foreground font-bold'
                                                            : 'hover:bg-card text-foreground',
                                                    )}
                                                >
                                                    <span className="truncate">{prod.name}</span>
                                                    <span
                                                        className={cn(
                                                            'ml-2 shrink-0 font-mono text-[10px]',
                                                            active
                                                                ? 'text-primary-foreground/85'
                                                                : 'text-muted-foreground',
                                                        )}
                                                    >
                                                        {prod.sku}
                                                    </span>
                                                </button>
                                            );
                                        })
                                    )}
                                </div>
                            </div>

                            {selectedProduct && (
                                <div>
                                    <label className="mb-1.5 block text-xs font-semibold text-foreground">
                                        2. Pilih Satuan Kemasan untuk Barcode Ini
                                    </label>
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                        {selectedProduct.units.map((u) => {
                                            if (!u.id) return null;
                                            const active = u.id === selectedUnitId;
                                            return (
                                                <button
                                                    key={u.id}
                                                    type="button"
                                                    onClick={() => setSelectedUnitId(u.id!)}
                                                    className={cn(
                                                        'flex flex-col items-start rounded-2xl border p-3 text-left transition-all',
                                                        active
                                                            ? 'border-primary bg-primary/10 ring-1 ring-primary/30'
                                                            : 'border-border bg-card hover:bg-surface-subtle',
                                                    )}
                                                >
                                                    <div className="flex w-full items-center justify-between">
                                                        <span className="text-xs font-bold uppercase text-foreground">
                                                            {u.unit_name ?? u.unit_code}
                                                        </span>
                                                        <span className="font-mono text-xs font-semibold text-primary">
                                                            {formatRupiah(Number(u.sell_price))}
                                                        </span>
                                                    </div>
                                                    <span className="mt-1 font-mono text-[10px] text-muted-foreground">
                                                        {u.barcode
                                                            ? `Timpa barcode lama: ${u.barcode}`
                                                            : 'Belum ada barcode (Kosong)'}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>

                                    {selectedUnit?.barcode && (
                                        <p className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                                            Satuan ini sebelumnya memakai barcode{' '}
                                            <strong className="font-mono">
                                                {selectedUnit.barcode}
                                            </strong>{' '}
                                            dan akan diperbarui ke{' '}
                                            <strong className="font-mono">{scannedBarcode}</strong>.
                                        </p>
                                    )}
                                </div>
                            )}

                            {needsPinPrompt && (
                                <div>
                                    <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-foreground">
                                        <Lock className="h-3.5 w-3.5 text-amber-500" />
                                        <span>PIN Otorisasi Manajer (6 Digit)</span>
                                    </label>
                                    <input
                                        type="password"
                                        inputMode="numeric"
                                        maxLength={6}
                                        value={managerPin}
                                        onChange={(e) =>
                                            setManagerPin(e.target.value.replace(/\D/g, ''))
                                        }
                                        placeholder="••••••"
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-center font-mono text-base tracking-widest focus:border-primary focus:outline-none"
                                    />
                                </div>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="h-11 rounded-full border border-border px-4 text-xs font-semibold text-muted-foreground hover:text-foreground"
                                >
                                    Batal
                                </button>
                                <button
                                    type="submit"
                                    disabled={!selectedUnitId || submitting}
                                    className="inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-45"
                                >
                                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>
                                        {submitting
                                            ? 'Menyimpan...'
                                            : context === 'pos'
                                              ? 'Tautkan & +1 ke Keranjang'
                                              : 'Tautkan & Masukkan ke Nota'}
                                    </span>
                                </button>
                            </div>
                        </form>
                    ) : (
                        <form
                            onSubmit={(e) => void handleQuickCreateSubmit(e)}
                            className="space-y-3.5"
                        >
                            <div>
                                <label className="mb-1 block text-xs font-semibold text-foreground">
                                    Nama Produk Baru
                                </label>
                                <input
                                    type="text"
                                    required
                                    autoFocus
                                    value={newName}
                                    onChange={(e) => setNewName(e.target.value)}
                                    placeholder="Contoh: Kopi Kapal Api Special 65g"
                                    className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-xs font-medium text-foreground focus:border-primary focus:bg-card focus:outline-none"
                                />
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <div>
                                    <label className="mb-1 block text-xs font-semibold text-foreground">
                                        Kategori
                                    </label>
                                    <select
                                        value={newCategoryId}
                                        onChange={(e) => setNewCategoryId(e.target.value)}
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
                                    >
                                        <option value="">Tanpa Kategori</option>
                                        {categories.map((c) => (
                                            <option key={c.id} value={c.id}>
                                                {c.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-semibold text-foreground">
                                        Satuan Dasar (Eceran)
                                    </label>
                                    <select
                                        value={baseUnitId}
                                        onChange={(e) => setBaseUnitId(Number(e.target.value))}
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
                                    >
                                        {units.map((u) => (
                                            <option key={u.id} value={u.id}>
                                                {u.name} ({u.code})
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            <div>
                                <label className="mb-1.5 block text-xs font-semibold text-foreground">
                                    Barcode {scannedBarcode} Ini Tertempel di Kemasan Apa?
                                </label>
                                <div className="grid grid-cols-2 gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setScannedUnitType('base')}
                                        className={cn(
                                            'rounded-2xl border p-2.5 text-left text-xs transition-all',
                                            scannedUnitType === 'base'
                                                ? 'border-primary bg-primary/10 font-bold text-foreground'
                                                : 'border-border bg-card text-muted-foreground',
                                        )}
                                    >
                                        Satuan Dasar (Eceran)
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setScannedUnitType('packaging')}
                                        className={cn(
                                            'rounded-2xl border p-2.5 text-left text-xs transition-all',
                                            scannedUnitType === 'packaging'
                                                ? 'border-primary bg-primary/10 font-bold text-foreground'
                                                : 'border-border bg-card text-muted-foreground',
                                        )}
                                    >
                                        Kemasan Besar (Dus / Pack / Rtg)
                                    </button>
                                </div>
                            </div>

                            {scannedUnitType === 'packaging' && (
                                <div className="grid grid-cols-2 gap-3 rounded-2xl border border-border bg-surface-subtle p-3">
                                    <div>
                                        <label className="mb-1 block text-[11px] font-semibold text-foreground">
                                            Satuan Kemasan
                                        </label>
                                        <select
                                            value={packagingUnitId}
                                            onChange={(e) =>
                                                setPackagingUnitId(Number(e.target.value))
                                            }
                                            className="h-9 w-full rounded-xl border border-border bg-card px-2.5 text-xs"
                                        >
                                            {units
                                                .filter((u) => u.id !== baseUnitId)
                                                .map((u) => (
                                                    <option key={u.id} value={u.id}>
                                                        {u.name} ({u.code})
                                                    </option>
                                                ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="mb-1 block text-[11px] font-semibold text-foreground">
                                            Isi per Kemasan
                                        </label>
                                        <input
                                            type="number"
                                            min="2"
                                            step="any"
                                            value={packagingConversion}
                                            onChange={(e) =>
                                                setPackagingConversion(e.target.value)
                                            }
                                            className="h-9 w-full rounded-xl border border-border bg-card px-2.5 font-mono text-xs"
                                        />
                                    </div>
                                </div>
                            )}

                            <div>
                                <label className="mb-1 block text-xs font-semibold text-foreground">
                                    Harga Jual Eceran Awal (Rp, bisa dikonfirmasi ulang di baris nota)
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={baseSellPrice}
                                    onChange={(e) => setBaseSellPrice(e.target.value)}
                                    placeholder="0"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3 font-mono text-xs font-semibold focus:border-primary focus:bg-card"
                                />
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="h-11 rounded-full border border-border px-4 text-xs font-semibold text-muted-foreground hover:text-foreground"
                                >
                                    Batal
                                </button>
                                <button
                                    type="submit"
                                    disabled={!newName.trim() || submitting}
                                    className="inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-45"
                                >
                                    <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>
                                        {submitting
                                            ? 'Membuat...'
                                            : 'Buat Produk & Masukkan ke Nota'}
                                    </span>
                                </button>
                            </div>
                        </form>
                    )}
                </div>
            </div>
        </div>
    );
}
