import { BarcodeCameraModal } from '@/Components/Barcode/BarcodeCameraModal';
import {
    BarcodeLabelPrintModal,
    type BarcodeLabelTarget,
} from '@/Components/Barcode/BarcodeLabelPrintModal';
import { BentoCard } from '@/Components/ui/BentoCard';
import { useBarcodeScanner } from '@/hooks/useBarcodeScanner';
import { AppShell } from '@/Layouts/AppShell';
import { inspectBarcode, normalizeBarcode } from '@/lib/barcode';
import { playScanSuccessBeep } from '@/lib/scannerSound';
import { cn, csrfFetch, formatCost, formatQty, formatRupiah } from '@/lib/utils';
import type {
    CategoryItem,
    InactiveBarcodeItem,
    ProductItem,
    ProductUnitItem,
    SharedPageProps,
    SupplierItem,
    UnitItem,
} from '@/types';
import { Head, router, useForm, usePage } from '@inertiajs/react';
import {
    AlertTriangle,
    Box,
    Camera,
    Download,
    Edit3,
    Layers,
    Pin,
    Plus,
    Printer,
    Scale,
    Search,
    Tag,
    Trash2,
    Truck,
    X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';

interface ProductsIndexProps {
    products: ProductItem[];
    inactiveBarcodes?: InactiveBarcodeItem[];
    categories: CategoryItem[];
    units: UnitItem[];
    suppliers: SupplierItem[];
    filters: {
        search: string;
        category_id: number | null;
        pinned_only: boolean;
    };
}

type CatalogTab = 'products' | 'categories' | 'units' | 'suppliers';

export default function ProductsIndex({
    products,
    inactiveBarcodes = [],
    categories,
    units,
    suppliers,
    filters,
}: ProductsIndexProps) {
    const { auth, store } = usePage<SharedPageProps>().props;
    const canViewCost = Boolean(auth.user?.canViewCost);

    const [activeTab, setActiveTab] = useState<CatalogTab>('products');
    const [searchText, setSearchText] = useState(filters.search);
    const [selectedCategory, setSelectedCategory] = useState<string>(
        filters.category_id ? String(filters.category_id) : '',
    );
    const [pinnedOnly, setPinnedOnly] = useState(filters.pinned_only);

    // Product Modal State
    const [productModalOpen, setProductModalOpen] = useState(false);
    const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
    const [cameraUnitRowIndex, setCameraUnitRowIndex] = useState<number | null>(null);
    const [generatingUnitRowIndex, setGeneratingUnitRowIndex] = useState<number | null>(null);
    const [barcodeGenError, setBarcodeGenError] = useState<string | null>(null);
    const [labelPrintTarget, setLabelPrintTarget] = useState<BarcodeLabelTarget | null>(null);

    const defaultUnitId = units[0]?.id ?? 1;

    const productForm = useForm<{
        sku: string;
        name: string;
        category_id: string;
        base_unit_id: number;
        min_stock_qty: string;
        initial_buy_cost: string;
        is_pinned_pos: boolean;
        allow_negative_stock: boolean;
        is_active: boolean;
        release_inactive_barcodes: boolean;
        units: ProductUnitItem[];
    }>({
        sku: '',
        name: '',
        category_id: '',
        base_unit_id: defaultUnitId,
        min_stock_qty: '5',
        initial_buy_cost: '',
        is_pinned_pos: false,
        allow_negative_stock: false,
        is_active: true,
        release_inactive_barcodes: false,
        units: [
            {
                unit_id: defaultUnitId,
                is_base: true,
                conversion_factor: '1',
                barcode: '',
                sell_price: '0',
                is_default_pos_unit: true,
            },
        ],
    });

    // Quick inline forms for Category, Unit, Supplier
    const categoryForm = useForm({ name: '', color_hex: '#2563EB', sort_order: 0 });
    const unitForm = useForm({ code: '', name: '', allow_decimal: false });
    const supplierForm = useForm({ name: '', phone: '', address: '', notes: '' });

    const applyFilters = (next?: {
        search?: string;
        category_id?: string;
        pinned_only?: boolean;
    }) => {
        const s = next?.search ?? searchText;
        const c = next?.category_id ?? selectedCategory;
        const p = next?.pinned_only ?? pinnedOnly;

        router.get(
            '/products',
            {
                search: s || undefined,
                category_id: c || undefined,
                pinned_only: p ? 1 : undefined,
            },
            { preserveState: true, replace: true },
        );
    };

    const openCreateProduct = () => {
        setEditingProduct(null);
        setBarcodeGenError(null);
        productForm.clearErrors();
        productForm.setData({
            sku: '',
            name: '',
            category_id: categories[0]?.id ? String(categories[0].id) : '',
            base_unit_id: defaultUnitId,
            min_stock_qty: '5',
            initial_buy_cost: '',
            is_pinned_pos: false,
            allow_negative_stock: false,
            is_active: true,
            release_inactive_barcodes: false,
            units: [
                {
                    unit_id: defaultUnitId,
                    is_base: true,
                    conversion_factor: '1',
                    barcode: '',
                    sell_price: '',
                    is_default_pos_unit: true,
                },
            ],
        });
        setProductModalOpen(true);
    };

    const openEditProduct = (product: ProductItem) => {
        setEditingProduct(product);
        setBarcodeGenError(null);
        productForm.clearErrors();
        productForm.setData({
            sku: product.sku,
            name: product.name,
            category_id: product.category_id ? String(product.category_id) : '',
            base_unit_id: product.base_unit_id,
            min_stock_qty: String(Number(product.min_stock_qty)),
            initial_buy_cost:
                canViewCost && product.last_buy_cost !== undefined
                    ? String(Number(product.last_buy_cost))
                    : '',
            is_pinned_pos: product.is_pinned_pos,
            allow_negative_stock: product.allow_negative_stock,
            is_active: product.is_active,
            release_inactive_barcodes: false,
            units: product.units.map((u) => ({
                id: u.id,
                unit_id: u.unit_id,
                is_base: u.is_base,
                conversion_factor: String(Number(u.conversion_factor)),
                barcode: u.barcode ?? '',
                sell_price: String(Number(u.sell_price)),
                is_default_pos_unit: u.is_default_pos_unit,
            })),
        });
        setProductModalOpen(true);
    };

    const handleBaseUnitChange = (newBaseUnitId: number) => {
        const updatedUnits = productForm.data.units.map((row) =>
            row.is_base
                ? { ...row, unit_id: newBaseUnitId, conversion_factor: '1' }
                : row,
        );
        productForm.setData({
            ...productForm.data,
            base_unit_id: newBaseUnitId,
            units: updatedUnits,
        });
    };

    const addPackagingUnitRow = () => {
        const usedIds = new Set(productForm.data.units.map((u) => u.unit_id));
        const available = units.find((u) => !usedIds.has(u.id));
        if (!available) {
            return;
        }
        productForm.setData('units', [
            ...productForm.data.units,
            {
                unit_id: available.id,
                is_base: false,
                conversion_factor: '10',
                barcode: '',
                sell_price: '',
                is_default_pos_unit: false,
            },
        ]);
    };

    const updateUnitRow = (index: number, patch: Partial<ProductUnitItem>) => {
        const next = productForm.data.units.map((row, idx) => {
            if (patch.is_default_pos_unit) {
                return idx === index
                    ? { ...row, ...patch, is_default_pos_unit: true }
                    : { ...row, is_default_pos_unit: false };
            }
            return idx === index ? { ...row, ...patch } : row;
        });
        productForm.setData('units', next);
    };

    const removeUnitRow = (index: number) => {
        const next = productForm.data.units.filter((_, idx) => idx !== index);
        productForm.setData('units', next);
    };

    const submitProduct = (e: FormEvent) => {
        e.preventDefault();
        const payloadTransform = (data: typeof productForm.data) => ({
            ...data,
            category_id: data.category_id ? Number(data.category_id) : null,
            initial_buy_cost:
                canViewCost && data.initial_buy_cost !== ''
                    ? data.initial_buy_cost
                    : null,
        });

        productForm.transform(payloadTransform);

        if (editingProduct) {
            productForm.put(`/products/${editingProduct.id}`, {
                onSuccess: () => setProductModalOpen(false),
            });
        } else {
            productForm.post('/products', {
                onSuccess: () => setProductModalOpen(false),
            });
        }
    };

    const submitCategory = (e: FormEvent) => {
        e.preventDefault();
        categoryForm.post('/categories', {
            onSuccess: () => categoryForm.reset('name'),
        });
    };

    const submitUnit = (e: FormEvent) => {
        e.preventDefault();
        unitForm.post('/units', {
            onSuccess: () => unitForm.reset(),
        });
    };

    const submitSupplier = (e: FormEvent) => {
        e.preventDefault();
        supplierForm.post('/suppliers', {
            onSuccess: () => supplierForm.reset(),
        });
    };

    const baseUnitObj = units.find((u) => u.id === productForm.data.base_unit_id);

    // Real-time barcode ownership map across store (active + inactive products)
    const storeBarcodeOwners = useMemo(() => {
        const map = new Map<
            string,
            {
                productId: number;
                productName: string;
                unitName: string;
                isInactive: boolean;
            }
        >();
        for (const p of products) {
            for (const u of p.units) {
                const norm = normalizeBarcode(u.barcode);
                if (norm) {
                    map.set(norm, {
                        productId: p.id,
                        productName: p.name,
                        unitName: u.unit_name ?? u.unit_code ?? 'Satuan',
                        isInactive: !p.is_active,
                    });
                }
            }
        }
        for (const ib of inactiveBarcodes) {
            const norm = normalizeBarcode(ib.barcode);
            if (norm && !map.has(norm)) {
                map.set(norm, {
                    productId: ib.product_id,
                    productName: ib.product_name,
                    unitName: ib.unit_name || ib.unit_code,
                    isInactive: true,
                });
            }
        }
        return map;
    }, [products, inactiveBarcodes]);

    useBarcodeScanner({
        enabled:
            activeTab === 'products' &&
            !productModalOpen &&
            cameraUnitRowIndex === null &&
            labelPrintTarget === null,
        onScan: (normalizedCode) => {
            playScanSuccessBeep();
            setSearchText(normalizedCode);
            applyFilters({ search: normalizedCode });
        },
    });

    const handleGenerateInternalBarcode = async (rowIndex: number) => {
        const row = productForm.data.units[rowIndex];
        if (!row || generatingUnitRowIndex !== null) return;

        const unitObj = units.find((u) => u.id === row.unit_id);
        if (unitObj?.allow_decimal) {
            setBarcodeGenError(
                `Satuan "${unitObj.name}" (${unitObj.code}) adalah barang curah/desimal dan tidak boleh memakai barcode internal.`,
            );
            return;
        }

        setBarcodeGenError(null);
        setGeneratingUnitRowIndex(rowIndex);
        try {
            const excludeBarcodes = productForm.data.units
                .map((u) => u.barcode)
                .filter((b): b is string => Boolean(b && b.trim()));

            const res = await csrfFetch('/products/generate-internal-barcode', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    unit_id: row.unit_id,
                    exclude_barcodes: excludeBarcodes,
                }),
            });

            const json = (await res.json()) as {
                barcode?: string;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!res.ok || !json.barcode) {
                const firstErr = json.errors
                    ? Object.values(json.errors)[0]?.[0]
                    : null;
                setBarcodeGenError(
                    firstErr ?? json.message ?? 'Gagal membuat barcode internal.',
                );
                return;
            }

            updateUnitRow(rowIndex, { barcode: json.barcode });
            playScanSuccessBeep();
        } catch {
            setBarcodeGenError('Koneksi gagal saat membuat barcode internal.');
        } finally {
            setGeneratingUnitRowIndex(null);
        }
    };

    return (
        <AppShell>
            <Head title="Katalog Produk" />

            {/* Header Row */}
            <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-[28px] font-medium tracking-[-0.03em] text-foreground md:text-[32px]">
                        Katalog & Multi-Satuan
                    </h1>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                        Kelola produk, konversi satuan per barang, barcode unik toko, kategori &
                        supplier.
                    </p>
                </div>

                {activeTab === 'products' && (
                    <div className="flex flex-wrap items-center gap-2">
                        <a
                            href="/products/export-excel"
                            className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground shadow-2xs transition-colors hover:bg-surface-subtle sm:text-sm"
                        >
                            <Download className="h-4 w-4 text-primary" />
                            <span>Export Excel (.xlsx)</span>
                        </a>
                        <button
                            type="button"
                            onClick={openCreateProduct}
                            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-nav-active px-5 text-sm font-medium text-nav-active-foreground shadow-sm transition-opacity hover:opacity-90"
                        >
                            <Plus className="h-4 w-4" />
                            <span>Tambah Produk</span>
                        </button>
                    </div>
                )}
            </div>

            {/* Sub-Navigation Pills */}
            <div className="mb-5 flex items-center gap-2 overflow-x-auto pb-1">
                {[
                    { key: 'products' as const, label: `Produk (${products.length})`, icon: Box },
                    { key: 'categories' as const, label: `Kategori (${categories.length})`, icon: Tag },
                    { key: 'units' as const, label: `Satuan (${units.length})`, icon: Scale },
                    { key: 'suppliers' as const, label: `Supplier (${suppliers.length})`, icon: Truck },
                ].map((tab) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.key;
                    return (
                        <button
                            key={tab.key}
                            type="button"
                            onClick={() => setActiveTab(tab.key)}
                            className={cn(
                                'inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-full border px-4 text-xs font-medium transition-all sm:text-[13px]',
                                active
                                    ? 'border-transparent bg-nav-active text-nav-active-foreground shadow-sm'
                                    : 'border-border bg-card text-muted-foreground hover:bg-surface-subtle hover:text-foreground',
                            )}
                        >
                            <Icon className="h-3.5 w-3.5" />
                            <span>{tab.label}</span>
                        </button>
                    );
                })}
            </div>

            {/* TAB 1: PRODUCTS LIST */}
            {activeTab === 'products' && (
                <div className="space-y-4">
                    {/* Filter Bar Card */}
                    <BentoCard className="p-4">
                        <div className="flex flex-col gap-3 md:flex-row md:items-center">
                            <div className="relative flex-1">
                                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                                <input
                                    type="text"
                                    value={searchText}
                                    onChange={(e) => {
                                        setSearchText(e.target.value);
                                        applyFilters({ search: e.target.value });
                                    }}
                                    placeholder="Cari nama produk, SKU, atau scan barcode..."
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle pl-10 pr-4 text-sm text-foreground outline-none transition-colors focus:border-primary focus:bg-card"
                                />
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                <select
                                    value={selectedCategory}
                                    onChange={(e) => {
                                        setSelectedCategory(e.target.value);
                                        applyFilters({ category_id: e.target.value });
                                    }}
                                    className="h-11 rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm text-foreground outline-none focus:border-primary"
                                >
                                    <option value="">Semua Kategori</option>
                                    {categories.map((cat) => (
                                        <option key={cat.id} value={cat.id}>
                                            {cat.name}
                                        </option>
                                    ))}
                                </select>

                                <button
                                    type="button"
                                    onClick={() => {
                                        const next = !pinnedOnly;
                                        setPinnedOnly(next);
                                        applyFilters({ pinned_only: next });
                                    }}
                                    className={cn(
                                        'inline-flex h-11 items-center gap-1.5 rounded-[14px] border px-3.5 text-sm font-medium transition-colors',
                                        pinnedOnly
                                            ? 'border-primary/30 bg-primary/12 text-primary'
                                            : 'border-border bg-surface-subtle text-muted-foreground hover:text-foreground',
                                    )}
                                >
                                    <Pin className="h-3.5 w-3.5" />
                                    <span>Pinned POS</span>
                                </button>
                            </div>
                        </div>
                    </BentoCard>

                    {/* Desktop Table View */}
                    <BentoCard className="hidden overflow-hidden p-0 md:block">
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm">
                                <thead>
                                    <tr className="border-b border-border bg-surface-subtle/60 text-xs font-medium text-muted-foreground">
                                        <th className="px-5 py-3.5">Produk & SKU</th>
                                        <th className="px-4 py-3.5">Kategori</th>
                                        <th className="px-4 py-3.5">Stok Dasar</th>
                                        <th className="px-4 py-3.5">Multi-Satuan & Harga Jual</th>
                                        {canViewCost && (
                                            <th className="px-4 py-3.5">HPP / Modal</th>
                                        )}
                                        <th className="px-5 py-3.5 text-right">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-border">
                                    {products.length === 0 ? (
                                        <tr>
                                            <td
                                                colSpan={canViewCost ? 6 : 5}
                                                className="px-6 py-12 text-center text-sm text-muted-foreground"
                                            >
                                                Belum ada produk sesuai filter. Klik &ldquo;Tambah
                                                Produk&rdquo; untuk memulai.
                                            </td>
                                        </tr>
                                    ) : (
                                        products.map((product) => (
                                            <tr
                                                key={product.id}
                                                className={cn(
                                                    'transition-colors hover:bg-surface-subtle/40',
                                                    !product.is_active && 'opacity-55',
                                                )}
                                            >
                                                <td className="px-5 py-4">
                                                    <div className="flex items-center gap-2">
                                                        <span className="font-semibold text-foreground">
                                                            {product.name}
                                                        </span>
                                                        {product.is_pinned_pos && (
                                                            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/12 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                                                                <Pin className="h-2.5 w-2.5" />
                                                                POS
                                                            </span>
                                                        )}
                                                    </div>
                                                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                                                        {product.sku}
                                                    </p>
                                                </td>

                                                <td className="px-4 py-4">
                                                    {product.category ? (
                                                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-2.5 py-1 text-xs font-medium text-foreground">
                                                            <span
                                                                className="h-2 w-2 rounded-full"
                                                                style={{
                                                                    backgroundColor:
                                                                        product.category
                                                                            .color_hex ?? '#2563EB',
                                                                }}
                                                            />
                                                            {product.category.name}
                                                        </span>
                                                    ) : (
                                                        <span className="text-xs text-muted-foreground">
                                                            —
                                                        </span>
                                                    )}
                                                </td>

                                                <td className="px-4 py-4 font-semibold tabular-nums text-foreground">
                                                    {formatQty(
                                                        Number(product.stock_qty),
                                                        product.base_unit?.code ?? '',
                                                    )}
                                                    {product.base_unit?.allow_decimal && (
                                                        <span className="ml-1.5 rounded bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                                                            Desimal
                                                        </span>
                                                    )}
                                                </td>

                                                <td className="px-4 py-4">
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {product.units.map((u) => (
                                                            <span
                                                                key={`${product.id}-${u.unit_id}`}
                                                                className={cn(
                                                                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs tabular-nums',
                                                                    u.is_base
                                                                        ? 'border-blue-500/25 bg-blue-500/8 text-foreground'
                                                                        : 'border-border bg-surface-subtle text-foreground',
                                                                )}
                                                            >
                                                                <span className="font-medium">
                                                                    {u.unit_code}
                                                                    {!u.is_base &&
                                                                        ` (${Number(u.conversion_factor)})`}
                                                                </span>
                                                                <span className="text-muted-foreground">
                                                                    ·
                                                                </span>
                                                                <span className="font-semibold">
                                                                    {formatRupiah(
                                                                        Number(u.sell_price),
                                                                    )}
                                                                </span>
                                                                {u.barcode && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() =>
                                                                            setLabelPrintTarget({
                                                                                productName:
                                                                                    product.name,
                                                                                sku: product.sku,
                                                                                unitCode:
                                                                                    u.unit_code ??
                                                                                    'pcs',
                                                                                barcode: u.barcode!,
                                                                                sellPrice: Number(
                                                                                    u.sell_price,
                                                                                ),
                                                                                storeName:
                                                                                    store?.name ??
                                                                                    null,
                                                                            })
                                                                        }
                                                                        title={`Cetak label barcode ${u.barcode}`}
                                                                        className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary hover:bg-primary/20"
                                                                    >
                                                                        <Printer className="h-2.5 w-2.5" />
                                                                        <span>Label</span>
                                                                    </button>
                                                                )}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </td>

                                                {canViewCost && (
                                                    <td className="px-4 py-4 tabular-nums">
                                                        <p className="font-semibold text-foreground">
                                                            {formatCost(
                                                                Number(product.avg_cost ?? 0),
                                                            )}
                                                        </p>
                                                        <p className="text-[11px] text-muted-foreground">
                                                            Akhir:{' '}
                                                            {formatCost(
                                                                Number(product.last_buy_cost ?? 0),
                                                            )}
                                                        </p>
                                                    </td>
                                                )}

                                                <td className="px-5 py-4 text-right">
                                                    <div className="inline-flex items-center gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                router.post(
                                                                    `/products/${product.id}/toggle-pin`,
                                                                    {},
                                                                    { preserveScroll: true },
                                                                )
                                                            }
                                                            title="Sematkan ke layar depan Kasir"
                                                            className={cn(
                                                                'flex h-9 w-9 items-center justify-center rounded-full border transition-colors',
                                                                product.is_pinned_pos
                                                                    ? 'border-primary/30 bg-primary/12 text-primary'
                                                                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                                                            )}
                                                        >
                                                            <Pin className="h-4 w-4" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => openEditProduct(product)}
                                                            title="Edit produk"
                                                            className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
                                                        >
                                                            <Edit3 className="h-4 w-4" />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </BentoCard>

                    {/* Mobile Stacked Bento Cards (< 768px — Zero Horizontal Scroll) */}
                    <div className="space-y-3 md:hidden">
                        {products.length === 0 ? (
                            <BentoCard className="py-10 text-center text-sm text-muted-foreground">
                                Belum ada produk sesuai filter.
                            </BentoCard>
                        ) : (
                            products.map((product) => (
                                <BentoCard key={product.id} className="p-4">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-1.5">
                                                <h3 className="truncate text-[15px] font-semibold text-foreground">
                                                    {product.name}
                                                </h3>
                                                {product.is_pinned_pos && (
                                                    <Pin className="h-3.5 w-3.5 shrink-0 text-primary" />
                                                )}
                                            </div>
                                            <p className="font-mono text-xs text-muted-foreground">
                                                {product.sku}
                                            </p>
                                        </div>
                                        <span className="shrink-0 rounded-full bg-surface-subtle px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">
                                            {formatQty(
                                                Number(product.stock_qty),
                                                product.base_unit?.code ?? '',
                                            )}
                                        </span>
                                    </div>

                                    <div className="mt-3 flex flex-wrap gap-1.5">
                                        {product.units.map((u) => (
                                            <span
                                                key={u.unit_id}
                                                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-2.5 py-1 text-xs tabular-nums"
                                            >
                                                <span>
                                                    {u.unit_code}
                                                    {!u.is_base &&
                                                        ` (${Number(u.conversion_factor)})`}
                                                    :{' '}
                                                    <strong>
                                                        {formatRupiah(Number(u.sell_price))}
                                                    </strong>
                                                </span>
                                                {u.barcode && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setLabelPrintTarget({
                                                                productName: product.name,
                                                                sku: product.sku,
                                                                unitCode: u.unit_code ?? 'pcs',
                                                                barcode: u.barcode!,
                                                                sellPrice: Number(u.sell_price),
                                                                storeName: store?.name ?? null,
                                                            })
                                                        }
                                                        className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] font-bold text-primary"
                                                    >
                                                        Label
                                                    </button>
                                                )}
                                            </span>
                                        ))}
                                    </div>

                                    <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
                                        {canViewCost ? (
                                            <span className="text-xs tabular-nums text-muted-foreground">
                                                HPP:{' '}
                                                <strong className="text-foreground">
                                                    {formatCost(Number(product.avg_cost ?? 0))}
                                                </strong>
                                            </span>
                                        ) : (
                                            <span className="text-xs text-muted-foreground">
                                                {product.category?.name ?? 'Tanpa Kategori'}
                                            </span>
                                        )}

                                        <div className="flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    router.post(
                                                        `/products/${product.id}/toggle-pin`,
                                                        {},
                                                        { preserveScroll: true },
                                                    )
                                                }
                                                className="inline-flex h-10 items-center gap-1 rounded-full border border-border px-3 text-xs font-medium text-foreground"
                                            >
                                                <Pin className="h-3.5 w-3.5" />
                                                <span>{product.is_pinned_pos ? 'Lepas' : 'Pin'}</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => openEditProduct(product)}
                                                className="inline-flex h-10 items-center gap-1 rounded-full bg-nav-active px-3.5 text-xs font-medium text-nav-active-foreground"
                                            >
                                                <Edit3 className="h-3.5 w-3.5" />
                                                <span>Edit</span>
                                            </button>
                                        </div>
                                    </div>
                                </BentoCard>
                            ))
                        )}
                    </div>
                </div>
            )}

            {/* TAB 2: CATEGORIES */}
            {activeTab === 'categories' && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                    <BentoCard title="Tambah Kategori" className="lg:col-span-4">
                        <form onSubmit={submitCategory} className="space-y-3">
                            <div>
                                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                    Nama Kategori
                                </label>
                                <input
                                    type="text"
                                    required
                                    value={categoryForm.data.name}
                                    onChange={(e) => categoryForm.setData('name', e.target.value)}
                                    placeholder="Misal: Snack & Biskuit"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary focus:bg-card"
                                />
                                {categoryForm.errors.name && (
                                    <p className="mt-1 text-xs text-rose-600">
                                        {categoryForm.errors.name}
                                    </p>
                                )}
                            </div>
                            <div className="flex items-center gap-3">
                                <div className="flex-1">
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Warna Badge
                                    </label>
                                    <input
                                        type="color"
                                        value={categoryForm.data.color_hex}
                                        onChange={(e) =>
                                            categoryForm.setData('color_hex', e.target.value)
                                        }
                                        className="h-11 w-full cursor-pointer rounded-[14px] border border-border bg-surface-subtle p-1"
                                    />
                                </div>
                                <div className="w-24">
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Urutan
                                    </label>
                                    <input
                                        type="number"
                                        min={0}
                                        value={categoryForm.data.sort_order}
                                        onChange={(e) =>
                                            categoryForm.setData(
                                                'sort_order',
                                                Number(e.target.value),
                                            )
                                        }
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3 text-sm tabular-nums outline-none focus:border-primary"
                                    />
                                </div>
                            </div>
                            <button
                                type="submit"
                                disabled={categoryForm.processing}
                                className="h-11 w-full rounded-full bg-nav-active text-sm font-medium text-nav-active-foreground hover:opacity-90"
                            >
                                Simpan Kategori
                            </button>
                        </form>
                    </BentoCard>

                    <BentoCard title="Daftar Kategori" className="lg:col-span-8">
                        <div className="divide-y divide-border">
                            {categories.map((cat) => (
                                <div
                                    key={cat.id}
                                    className="flex items-center justify-between gap-3 py-3"
                                >
                                    <div className="flex items-center gap-2.5">
                                        <span
                                            className="h-3.5 w-3.5 rounded-full"
                                            style={{ backgroundColor: cat.color_hex ?? '#2563EB' }}
                                        />
                                        <span className="font-medium text-foreground">
                                            {cat.name}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            router.delete(`/categories/${cat.id}`, {
                                                preserveScroll: true,
                                            })
                                        }
                                        aria-label={`Hapus ${cat.name}`}
                                        className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </BentoCard>
                </div>
            )}

            {/* TAB 3: UNITS */}
            {activeTab === 'units' && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                    <BentoCard title="Tambah Satuan" className="lg:col-span-4">
                        <form onSubmit={submitUnit} className="space-y-3">
                            <div>
                                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                    Kode Singkat (tampil di struk)
                                </label>
                                <input
                                    type="text"
                                    required
                                    value={unitForm.data.code}
                                    onChange={(e) => unitForm.setData('code', e.target.value)}
                                    placeholder="Misal: bal, slop, btl"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 font-mono text-sm outline-none focus:border-primary focus:bg-card"
                                />
                                {unitForm.errors.code && (
                                    <p className="mt-1 text-xs text-rose-600">
                                        {unitForm.errors.code}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                    Nama Lengkap Satuan
                                </label>
                                <input
                                    type="text"
                                    required
                                    value={unitForm.data.name}
                                    onChange={(e) => unitForm.setData('name', e.target.value)}
                                    placeholder="Misal: Bal Besar"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary focus:bg-card"
                                />
                            </div>
                            <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-border bg-surface-subtle px-3.5 py-3 text-xs text-foreground">
                                <input
                                    type="checkbox"
                                    checked={unitForm.data.allow_decimal}
                                    onChange={(e) =>
                                        unitForm.setData('allow_decimal', e.target.checked)
                                    }
                                    className="h-4 w-4 accent-primary"
                                />
                                <span>Izinkan kuantitas pecahan desimal (misal 0,5 kg)</span>
                            </label>
                            <button
                                type="submit"
                                disabled={unitForm.processing}
                                className="h-11 w-full rounded-full bg-nav-active text-sm font-medium text-nav-active-foreground hover:opacity-90"
                            >
                                Simpan Satuan
                            </button>
                        </form>
                    </BentoCard>

                    <BentoCard title="Daftar Satuan Toko" className="lg:col-span-8">
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            {units.map((u) => (
                                <div
                                    key={u.id}
                                    className="flex items-center justify-between rounded-2xl border border-border bg-surface-subtle/60 px-4 py-3"
                                >
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span className="font-mono text-sm font-semibold text-foreground">
                                                {u.code}
                                            </span>
                                            {u.allow_decimal && (
                                                <span className="rounded-full bg-sky-500/12 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                                                    Desimal
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-xs text-muted-foreground">{u.name}</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            router.delete(`/units/${u.id}`, {
                                                preserveScroll: true,
                                            })
                                        }
                                        aria-label={`Hapus satuan ${u.code}`}
                                        className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </BentoCard>
                </div>
            )}

            {/* TAB 4: SUPPLIERS */}
            {activeTab === 'suppliers' && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                    <BentoCard title="Tambah Supplier" className="lg:col-span-4">
                        <form onSubmit={submitSupplier} className="space-y-3">
                            <div>
                                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                    Nama Agen / Supplier
                                </label>
                                <input
                                    type="text"
                                    required
                                    value={supplierForm.data.name}
                                    onChange={(e) => supplierForm.setData('name', e.target.value)}
                                    placeholder="Misal: Grosir Sumber Rejeki"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary focus:bg-card"
                                />
                            </div>
                            <div>
                                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                    No. Telepon / WhatsApp
                                </label>
                                <input
                                    type="text"
                                    value={supplierForm.data.phone}
                                    onChange={(e) => supplierForm.setData('phone', e.target.value)}
                                    placeholder="0812-xxxx-xxxx"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary focus:bg-card"
                                />
                            </div>
                            <div>
                                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                    Alamat
                                </label>
                                <textarea
                                    rows={2}
                                    value={supplierForm.data.address}
                                    onChange={(e) =>
                                        supplierForm.setData('address', e.target.value)
                                    }
                                    className="w-full rounded-[14px] border border-border bg-surface-subtle p-3 text-sm outline-none focus:border-primary focus:bg-card"
                                />
                            </div>
                            <button
                                type="submit"
                                disabled={supplierForm.processing}
                                className="h-11 w-full rounded-full bg-nav-active text-sm font-medium text-nav-active-foreground hover:opacity-90"
                            >
                                Simpan Supplier
                            </button>
                        </form>
                    </BentoCard>

                    <BentoCard title="Daftar Supplier" className="lg:col-span-8">
                        <div className="divide-y divide-border">
                            {suppliers.length === 0 ? (
                                <p className="py-8 text-center text-sm text-muted-foreground">
                                    Belum ada data supplier.
                                </p>
                            ) : (
                                suppliers.map((sup) => (
                                    <div
                                        key={sup.id}
                                        className="flex items-start justify-between gap-3 py-3.5"
                                    >
                                        <div>
                                            <p className="font-semibold text-foreground">
                                                {sup.name}
                                            </p>
                                            <p className="text-xs text-muted-foreground">
                                                {sup.phone || 'Tanpa telepon'}
                                                {sup.address ? ` · ${sup.address}` : ''}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                router.delete(`/suppliers/${sup.id}`, {
                                                    preserveScroll: true,
                                                })
                                            }
                                            className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </button>
                                    </div>
                                ))
                            )}
                        </div>
                    </BentoCard>
                </div>
            )}

            {/* MODAL CREATE / EDIT PRODUCT + MULTI-UNIT CONVERSIONS */}
            {productModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/45 p-3 backdrop-blur-xs sm:p-5">
                    <div className="bento-card my-auto max-h-[92vh] w-full max-w-3xl overflow-y-auto p-5 sm:p-7">
                        <div className="mb-5 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5">
                                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                                    <Layers className="h-5 w-5" />
                                </span>
                                <div>
                                    <h2 className="text-lg font-semibold text-foreground">
                                        {editingProduct
                                            ? `Edit Produk: ${editingProduct.name}`
                                            : 'Tambah Produk Multi-Satuan'}
                                    </h2>
                                    <p className="text-xs text-muted-foreground">
                                        Atur satuan dasar dan variasi kemasan (isi per dus/pack
                                        khusus produk ini).
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setProductModalOpen(false)}
                                className="flex h-9 w-9 items-center justify-center rounded-full border border-border text-muted-foreground hover:bg-surface-subtle"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <form onSubmit={submitProduct} className="space-y-5">
                            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Kode SKU (Unik per Toko)
                                    </label>
                                    <input
                                        type="text"
                                        required
                                        value={productForm.data.sku}
                                        onChange={(e) =>
                                            productForm.setData('sku', e.target.value)
                                        }
                                        placeholder="IDM-GRG-01"
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 font-mono text-sm uppercase outline-none focus:border-primary focus:bg-card"
                                    />
                                    {productForm.errors.sku && (
                                        <p className="mt-1 text-xs text-rose-600">
                                            {productForm.errors.sku}
                                        </p>
                                    )}
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Nama Produk
                                    </label>
                                    <input
                                        type="text"
                                        required
                                        value={productForm.data.name}
                                        onChange={(e) =>
                                            productForm.setData('name', e.target.value)
                                        }
                                        placeholder="Indomie Goreng Original"
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary focus:bg-card"
                                    />
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Kategori
                                    </label>
                                    <select
                                        value={productForm.data.category_id}
                                        onChange={(e) =>
                                            productForm.setData('category_id', e.target.value)
                                        }
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary"
                                    >
                                        <option value="">Tanpa Kategori</option>
                                        {categories.map((cat) => (
                                            <option key={cat.id} value={cat.id}>
                                                {cat.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Satuan Dasar (Penyimpanan Stok)
                                    </label>
                                    <select
                                        value={productForm.data.base_unit_id}
                                        onChange={(e) =>
                                            handleBaseUnitChange(Number(e.target.value))
                                        }
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary"
                                    >
                                        {units.map((u) => (
                                            <option key={u.id} value={u.id}>
                                                {u.code} — {u.name}
                                                {u.allow_decimal ? ' (Desimal)' : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Batas Stok Menipis ({baseUnitObj?.code ?? 'satuan'})
                                    </label>
                                    <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        value={productForm.data.min_stock_qty}
                                        onChange={(e) =>
                                            productForm.setData('min_stock_qty', e.target.value)
                                        }
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm tabular-nums outline-none focus:border-primary"
                                    />
                                </div>

                                {canViewCost && (
                                    <div>
                                        <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                            Estimasi Modal Awal per {baseUnitObj?.code ?? 'satuan'}{' '}
                                            (Fallback Zero-Cost)
                                        </label>
                                        <input
                                            type="number"
                                            step="any"
                                            min="0"
                                            value={productForm.data.initial_buy_cost}
                                            onChange={(e) =>
                                                productForm.setData(
                                                    'initial_buy_cost',
                                                    e.target.value,
                                                )
                                            }
                                            placeholder="Opsional (4 desimal, misal 2960.5)"
                                            className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm tabular-nums outline-none focus:border-primary"
                                        />
                                    </div>
                                )}
                            </div>

                            {/* Checkboxes */}
                            <div className="flex flex-wrap gap-3">
                                <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-border bg-surface-subtle px-3.5 py-2 text-xs font-medium">
                                    <input
                                        type="checkbox"
                                        checked={productForm.data.is_pinned_pos}
                                        onChange={(e) =>
                                            productForm.setData('is_pinned_pos', e.target.checked)
                                        }
                                        className="h-4 w-4 accent-primary"
                                    />
                                    <span>Sematkan di layar depan Kasir</span>
                                </label>

                                <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-border bg-surface-subtle px-3.5 py-2 text-xs font-medium">
                                    <input
                                        type="checkbox"
                                        checked={productForm.data.allow_negative_stock}
                                        onChange={(e) =>
                                            productForm.setData(
                                                'allow_negative_stock',
                                                e.target.checked,
                                            )
                                        }
                                        className="h-4 w-4 accent-primary"
                                    />
                                    <span>Izinkan stok minus sementara</span>
                                </label>
                            </div>

                            {/* Multi-Unit Conversion Rows */}
                            <div className="rounded-2xl border border-border bg-surface-subtle/50 p-4">
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <h3 className="text-sm font-semibold text-foreground">
                                            Daftar Satuan Jual / Kemasan & Harga
                                        </h3>
                                        <p className="text-xs text-muted-foreground">
                                            Tiap satuan bisa memiliki barcode kemasan & harga jual
                                            berbeda.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={addPackagingUnitRow}
                                        className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/8"
                                    >
                                        <Plus className="h-3.5 w-3.5" />
                                        <span>Tambah Satuan Kemasan</span>
                                    </button>
                                </div>

                                <div className="space-y-3">
                                    {barcodeGenError && (
                                        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                                            {barcodeGenError}
                                        </div>
                                    )}

                                    {productForm.data.units.map((row, idx) => {
                                        const rowUnitObj = units.find((u) => u.id === row.unit_id);
                                        const isDecimalUnit = Boolean(rowUnitObj?.allow_decimal);
                                        const inspection = inspectBarcode(row.barcode);
                                        const normCode = inspection.normalized;

                                        const duplicateInForm =
                                            normCode !== null &&
                                            productForm.data.units.some(
                                                (other, oIdx) =>
                                                    oIdx !== idx &&
                                                    normalizeBarcode(other.barcode) === normCode,
                                            );

                                        const existingOwner = normCode
                                            ? storeBarcodeOwners.get(normCode)
                                            : undefined;
                                        const conflictOtherProduct =
                                            existingOwner &&
                                            existingOwner.productId !== (editingProduct?.id ?? -1)
                                                ? existingOwner
                                                : null;

                                        return (
                                            <div
                                                key={idx}
                                                className="space-y-2 rounded-2xl border border-border bg-card p-3"
                                            >
                                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
                                                    <div className="sm:col-span-3">
                                                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                                                            Satuan {row.is_base ? '(Dasar)' : '(Kemasan)'}
                                                        </label>
                                                        <select
                                                            disabled={row.is_base}
                                                            value={row.unit_id}
                                                            onChange={(e) =>
                                                                updateUnitRow(idx, {
                                                                    unit_id: Number(e.target.value),
                                                                })
                                                            }
                                                            className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-2.5 text-xs font-medium disabled:opacity-70"
                                                        >
                                                            {units.map((u) => (
                                                                <option key={u.id} value={u.id}>
                                                                    {u.code} ({u.name})
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </div>

                                                    <div className="sm:col-span-2">
                                                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                                                            Isi ({baseUnitObj?.code ?? 'dasar'})
                                                        </label>
                                                        <input
                                                            type="number"
                                                            step="any"
                                                            min="0.0001"
                                                            disabled={row.is_base}
                                                            required
                                                            value={row.conversion_factor}
                                                            onChange={(e) =>
                                                                updateUnitRow(idx, {
                                                                    conversion_factor: e.target.value,
                                                                })
                                                            }
                                                            className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-2.5 text-xs font-semibold tabular-nums disabled:opacity-60"
                                                        />
                                                    </div>

                                                    <div className="sm:col-span-2">
                                                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                                                            Harga Jual (Rp)
                                                        </label>
                                                        <input
                                                            type="number"
                                                            step="any"
                                                            min="0"
                                                            required
                                                            value={row.sell_price}
                                                            onChange={(e) =>
                                                                updateUnitRow(idx, {
                                                                    sell_price: e.target.value,
                                                                })
                                                            }
                                                            placeholder="3500"
                                                            className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-2.5 text-xs font-semibold tabular-nums"
                                                        />
                                                    </div>

                                                    <div className="sm:col-span-4">
                                                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                                                            Barcode (Scan / Kamera / Buat Internal)
                                                        </label>
                                                        <div className="flex items-center gap-1.5">
                                                            <input
                                                                type="text"
                                                                value={row.barcode ?? ''}
                                                                onChange={(e) =>
                                                                    updateUnitRow(idx, {
                                                                        barcode: e.target.value,
                                                                    })
                                                                }
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') {
                                                                        // Prevent USB barcode scanner's Enter key from submitting incomplete form
                                                                        e.preventDefault();
                                                                        const norm = normalizeBarcode(
                                                                            row.barcode,
                                                                        );
                                                                        if (norm) {
                                                                            updateUnitRow(idx, {
                                                                                barcode: norm,
                                                                            });
                                                                            playScanSuccessBeep();
                                                                        }
                                                                    }
                                                                }}
                                                                onBlur={() => {
                                                                    const norm = normalizeBarcode(
                                                                        row.barcode,
                                                                    );
                                                                    if (norm !== (row.barcode || null)) {
                                                                        updateUnitRow(idx, {
                                                                            barcode: norm ?? '',
                                                                        });
                                                                    }
                                                                }}
                                                                placeholder="Scan / ketik..."
                                                                className={cn(
                                                                    'h-10 min-w-0 flex-1 rounded-xl border bg-surface-subtle px-2.5 font-mono text-xs',
                                                                    duplicateInForm ||
                                                                        (conflictOtherProduct &&
                                                                            !conflictOtherProduct.isInactive)
                                                                        ? 'border-rose-500 focus:border-rose-500'
                                                                        : 'border-border focus:border-primary',
                                                                )}
                                                            />

                                                            <button
                                                                type="button"
                                                                onClick={() => setCameraUnitRowIndex(idx)}
                                                                aria-label="Scan barcode satuan ini dengan kamera"
                                                                title="Scan barcode kemasan ini pakai kamera"
                                                                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-subtle text-muted-foreground hover:border-primary/40 hover:text-primary"
                                                            >
                                                                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                                                            </button>

                                                            <button
                                                                type="button"
                                                                disabled={
                                                                    isDecimalUnit ||
                                                                    generatingUnitRowIndex !== null
                                                                }
                                                                onClick={() =>
                                                                    void handleGenerateInternalBarcode(idx)
                                                                }
                                                                title={
                                                                    isDecimalUnit
                                                                        ? 'Tidak tersedia untuk satuan curah/desimal (Kg/Ons/Liter)'
                                                                        : 'Buat barcode internal toko otomatis (EAN-13 awalan 20)'
                                                                }
                                                                className="inline-flex h-11 shrink-0 items-center gap-1 rounded-xl border border-primary/35 bg-primary/10 px-3 text-[11px] font-bold text-primary hover:bg-primary/18 disabled:cursor-not-allowed disabled:opacity-40"
                                                            >
                                                                <Tag className="h-3 w-3" aria-hidden="true" />
                                                                <span>Buat</span>
                                                            </button>

                                                            {normCode && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        setLabelPrintTarget({
                                                                            productName:
                                                                                productForm.data.name ||
                                                                                'Produk Baru',
                                                                            sku: productForm.data.sku,
                                                                            unitCode:
                                                                                rowUnitObj?.code ?? 'pcs',
                                                                            barcode: normCode,
                                                                            sellPrice:
                                                                                Number(row.sell_price) ||
                                                                                0,
                                                                            storeName:
                                                                                store?.name ?? null,
                                                                        })
                                                                    }
                                                                    aria-label="Cetak label barcode satuan ini"
                                                                    title="Cetak label barcode satuan ini"
                                                                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-subtle text-foreground hover:border-primary/40 hover:text-primary"
                                                                >
                                                                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <div className="flex items-center justify-end gap-1 sm:col-span-1">
                                                        {!row.is_base && (
                                                            <button
                                                                type="button"
                                                                onClick={() => removeUnitRow(idx)}
                                                                aria-label="Hapus baris satuan"
                                                                className="flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                                                            >
                                                                <Trash2 className="h-4 w-4" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Real-Time Barcode Validation Feedback */}
                                                {isDecimalUnit && !normCode && (
                                                    <p className="text-[11px] text-muted-foreground">
                                                        Satuan curah/desimal ({rowUnitObj?.code}): input manual saat transaksi di kasir (barcode internal dinonaktifkan).
                                                    </p>
                                                )}

                                                {duplicateInForm && (
                                                    <p className="text-[11px] font-semibold text-rose-600">
                                                        Barcode "{normCode}" duplikat dengan satuan lain di produk ini.
                                                    </p>
                                                )}

                                                {conflictOtherProduct &&
                                                    !conflictOtherProduct.isInactive && (
                                                        <p className="text-[11px] font-semibold text-rose-600">
                                                            Barcode ini sudah dipakai oleh{' '}
                                                            {conflictOtherProduct.productName} (
                                                            {conflictOtherProduct.unitName}).
                                                        </p>
                                                    )}

                                                {conflictOtherProduct &&
                                                    conflictOtherProduct.isInactive && (
                                                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-950 dark:text-amber-200">
                                                            <span>
                                                                Masih terikat pada produk nonaktif:{' '}
                                                                <strong>
                                                                    {conflictOtherProduct.productName} (
                                                                    {conflictOtherProduct.unitName})
                                                                </strong>
                                                            </span>
                                                            <label className="inline-flex cursor-pointer items-center gap-1.5 font-bold">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={
                                                                        productForm.data
                                                                            .release_inactive_barcodes
                                                                    }
                                                                    onChange={(e) =>
                                                                        productForm.setData(
                                                                            'release_inactive_barcodes',
                                                                            e.target.checked,
                                                                        )
                                                                    }
                                                                    className="h-3.5 w-3.5 accent-amber-600"
                                                                />
                                                                <span>Pindahkan ke produk ini</span>
                                                            </label>
                                                        </div>
                                                    )}

                                                {inspection.warning && (
                                                    <p className="flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                                                        <AlertTriangle className="h-3 w-3 shrink-0" />
                                                        <span>{inspection.warning}</span>
                                                    </p>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>

                                {Object.keys(productForm.errors).some((k) =>
                                    k.startsWith('units'),
                                ) && (
                                    <p className="mt-2 text-xs font-medium text-rose-600">
                                        {
                                            Object.entries(productForm.errors).find(([k]) =>
                                                k.startsWith('units'),
                                            )?.[1]
                                        }
                                    </p>
                                )}
                            </div>

                            <div className="flex items-center justify-end gap-2.5 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setProductModalOpen(false)}
                                    className="h-11 rounded-full border border-border bg-card px-5 text-sm font-medium text-foreground hover:bg-surface-subtle"
                                >
                                    Batal
                                </button>
                                <button
                                    type="submit"
                                    disabled={productForm.processing}
                                    className="h-11 rounded-full bg-nav-active px-6 text-sm font-medium text-nav-active-foreground shadow-sm hover:opacity-90 disabled:opacity-50"
                                >
                                    {productForm.processing
                                        ? 'Menyimpan...'
                                        : editingProduct
                                          ? 'Simpan Perubahan'
                                          : 'Simpan Produk'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* SINGLE-SHOT 1D CAMERA BARCODE SCANNER FOR PRODUCT UNIT FIELD */}
            <BarcodeCameraModal
                open={cameraUnitRowIndex !== null}
                mode="single"
                title="Scan Barcode Satuan Kemasan"
                onDetected={(code) => {
                    if (cameraUnitRowIndex !== null) {
                        updateUnitRow(cameraUnitRowIndex, { barcode: code });
                        playScanSuccessBeep();
                    }
                    setCameraUnitRowIndex(null);
                }}
                onClose={() => setCameraUnitRowIndex(null)}
            />

            {/* DUAL-PATH BARCODE LABEL PRINTER (ESC/POS GS k + BROWSER SVG STICKER/A4) */}
            <BarcodeLabelPrintModal
                open={labelPrintTarget !== null}
                target={labelPrintTarget}
                onClose={() => setLabelPrintTarget(null)}
            />
        </AppShell>
    );
}
