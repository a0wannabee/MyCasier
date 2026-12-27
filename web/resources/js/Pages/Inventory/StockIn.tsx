import { BarcodeCameraModal } from '@/Components/Barcode/BarcodeCameraModal';
import { UnknownBarcodeModal } from '@/Components/Barcode/UnknownBarcodeModal';
import { AiReceiptReviewWorkspace } from '@/Components/Inventory/AiReceiptReviewWorkspace';
import {
    StockInRowPricingConfirm,
    type StockInDraftItem,
} from '@/Components/Inventory/StockInRowPricingConfirm';
import { SupplierManagerSection } from '@/Components/Inventory/SupplierManagerSection';
import { BentoCard } from '@/Components/ui/BentoCard';
import { useBarcodeScanner } from '@/hooks/useBarcodeScanner';
import { AppShell } from '@/Layouts/AppShell';
import { normalizeBarcode } from '@/lib/barcode';
import { playScanErrorBeep, playScanSuccessBeep } from '@/lib/scannerSound';
import { cn, csrfFetch, formatCost, formatQty, formatRupiah } from '@/lib/utils';
import type {
    AiConfigSummary,
    ExcelPreviewResponse,
    InactiveBarcodeItem,
    ProductItem,
    RustHealthStatus,
    SharedPageProps,
    StockMovementSummary,
    StockReceiptSummary,
    SupplierItem,
    UnitItem,
} from '@/types';
import { Head, router, usePage } from '@inertiajs/react';
import {
    AlertTriangle,
    ArrowRight,
    Barcode,
    Building2,
    CalendarClock,
    Camera,
    CheckCircle2,
    CreditCard,
    Download,
    FileSpreadsheet,
    History,
    PackagePlus,
    Plus,
    Search,
    Sparkles,
    Upload,
    Wallet,
} from 'lucide-react';
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';

interface StockInPageProps {
    products: ProductItem[];
    inactiveBarcodes?: InactiveBarcodeItem[];
    categories: Array<{ id: number; name: string }>;
    suppliers: SupplierItem[];
    units: UnitItem[];
    recentReceipts: StockReceiptSummary[];
    recentMovements: StockMovementSummary[];
    rustHealth: RustHealthStatus;
    aiConfig: AiConfigSummary;
    aliasesCount: number;
}

type StockInTab = 'manual' | 'suppliers' | 'ai' | 'excel' | 'history';

function addDaysToIsoDate(isoDate: string, days: number): string {
    const base = isoDate ? new Date(`${isoDate}T00:00:00`) : new Date();
    if (Number.isNaN(base.getTime())) {
        return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    }
    base.setDate(base.getDate() + days);
    const y = base.getFullYear();
    const m = String(base.getMonth() + 1).padStart(2, '0');
    const d = String(base.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export default function StockInPage({
    products: initialProducts,
    inactiveBarcodes: initialInactiveBarcodes = [],
    categories,
    suppliers,
    units,
    recentReceipts,
    recentMovements,
    rustHealth,
    aiConfig,
    aliasesCount,
}: StockInPageProps) {
    const { auth } = usePage<SharedPageProps>().props;
    const canViewCost = Boolean(auth.user?.canViewCost);
    const canManageProducts = Boolean(
        auth.permissions?.includes('products.manage'),
    );

    const [catalogProducts, setCatalogProducts] = useState<ProductItem[]>(initialProducts);
    const [inactiveBarcodes, setInactiveBarcodes] = useState<InactiveBarcodeItem[]>(
        initialInactiveBarcodes,
    );
    const [cameraScannerOpen, setCameraScannerOpen] = useState(false);
    const [lastCameraLabel, setLastCameraLabel] = useState<string | null>(null);
    const [unknownBarcodeTarget, setUnknownBarcodeTarget] = useState<string | null>(null);
    const [flashingLocalKey, setFlashingLocalKey] = useState<string | null>(null);
    const [scanNotice, setScanNotice] = useState<string | null>(null);
    const productSearchInputRef = useRef<HTMLInputElement | null>(null);
    const [activeTab, setActiveTab] = useState<StockInTab>('manual');
    const [sourceType, setSourceType] = useState<'manual' | 'excel' | 'ai_receipt'>('manual');
    const [sourceFilePath, setSourceFilePath] = useState<string | null>(null);
    const [aiRawExtraction, setAiRawExtraction] = useState<Record<string, unknown> | null>(null);
    const [supplierId, setSupplierId] = useState<string>(
        suppliers[0]?.id ? String(suppliers[0].id) : '',
    );
    const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
    const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
    const [arrivedDate, setArrivedDate] = useState(() => new Date().toISOString().slice(0, 10));
    const [paymentMethod, setPaymentMethod] = useState<'cash' | 'credit'>('cash');
    const [dueDate, setDueDate] = useState('');
    const [notes, setNotes] = useState('');
    const [productSearch, setProductSearch] = useState('');

    const [draftItems, setDraftItems] = useState<StockInDraftItem[]>([]);
    const [submitting, setSubmitting] = useState(false);
    const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

    // Excel Upload & Preview state
    const [excelLoading, setExcelLoading] = useState(false);
    const [excelAutoCreating, setExcelAutoCreating] = useState(false);
    const [manualCreating, setManualCreating] = useState(false);
    const [excelError, setExcelError] = useState<string | null>(null);
    const [excelPreview, setExcelPreview] = useState<ExcelPreviewResponse | null>(null);
    const [columnMapping, setColumnMapping] = useState({
        sku_or_barcode: 'sku',
        product_name: 'nama_barang',
        unit_code: 'satuan',
        conversion_factor: 'isi_kemasan',
        qty_input: 'qty',
        unit_buy_price: 'harga_beli',
        line_discount: 'diskon',
    });

    const productsById = useMemo(() => {
        const map = new Map<number, ProductItem>();
        catalogProducts.forEach((p) => map.set(p.id, p));
        return map;
    }, [catalogProducts]);

    const barcodeLookupMap = useMemo(() => {
        const map = new Map<
            string,
            { product: ProductItem; unitId: number; unitCode: string }
        >();
        for (const p of catalogProducts) {
            for (const u of p.units) {
                if (!u.barcode || !u.id) continue;
                const norm = normalizeBarcode(u.barcode);
                if (norm) {
                    map.set(norm, {
                        product: p,
                        unitId: u.id,
                        unitCode: u.unit_code ?? 'pcs',
                    });
                }
            }
        }
        return map;
    }, [catalogProducts]);

    const inactiveBarcodeMap = useMemo(() => {
        const map = new Map<string, InactiveBarcodeItem>();
        for (const ib of inactiveBarcodes) {
            const norm = normalizeBarcode(ib.barcode);
            if (norm) {
                map.set(norm, ib);
            }
        }
        return map;
    }, [inactiveBarcodes]);

    const flashDraftRow = (localKey: string) => {
        setFlashingLocalKey(localKey);
        window.setTimeout(() => {
            setFlashingLocalKey((prev) => (prev === localKey ? null : prev));
        }, 750);
    };

    const showScanNotice = (msg: string) => {
        setScanNotice(msg);
        window.setTimeout(() => {
            setScanNotice((prev) => (prev === msg ? null : prev));
        }, 3200);
    };

    const recentBaseBuyByProduct = useMemo(() => {
        const map = new Map<number, number>();
        for (const rec of recentReceipts) {
            for (const it of rec.items) {
                if (it.product_id && !map.has(it.product_id)) {
                    const v = Number(it.net_base_buy_cost);
                    if (v > 0) {
                        map.set(it.product_id, v);
                    }
                }
            }
        }
        return map;
    }, [recentReceipts]);

    const filteredProducts = useMemo(() => {
        const q = productSearch.trim().toLowerCase();
        if (!q) {
            return catalogProducts.slice(0, 8);
        }
        return catalogProducts
            .filter(
                (p) =>
                    p.name.toLowerCase().includes(q) ||
                    p.sku.toLowerCase().includes(q) ||
                    p.units.some((u) => u.barcode?.toLowerCase().includes(q)),
            )
            .slice(0, 10);
    }, [catalogProducts, productSearch]);

    const addProductToDraft = (
        product: ProductItem,
        preferredUnitId?: number,
        options?: { incrementIfExists?: boolean; focusBuyPrice?: boolean },
    ) => {
        const targetUnit =
            (preferredUnitId
                ? product.units.find((u) => u.id === preferredUnitId)
                : null) ??
            product.units.find((u) => !u.is_base) ??
            product.units.find((u) => u.is_base) ??
            product.units[0];
        const baseUnit = product.units.find((u) => u.is_base) ?? product.units[0];

        if (!targetUnit || !baseUnit) {
            return;
        }

        const targetUnitId = targetUnit.id ?? 0;

        if (options?.incrementIfExists) {
            const existingRow = draftItems.find(
                (row) =>
                    row.product_id === product.id &&
                    row.product_unit_id === targetUnitId,
            );
            if (existingRow) {
                const nextQty = (Number(existingRow.qty_input) || 0) + 1;
                setDraftItems((prev) =>
                    prev.map((row) =>
                        row.localKey === existingRow.localKey
                            ? { ...row, qty_input: String(nextQty) }
                            : row,
                    ),
                );
                flashDraftRow(existingRow.localKey);
                setProductSearch('');
                return;
            }
        }

        const newLocalKey = `${product.id}-${Date.now()}-${Math.random()}`;
        const newItem: StockInDraftItem = {
            localKey: newLocalKey,
            product_id: product.id,
            product_unit_id: targetUnitId,
            qty_input: '1',
            conversion_factor: targetUnit.is_base
                ? '1'
                : String(Number(targetUnit.conversion_factor)),
            save_conversion_as_default: false,
            unit_buy_price: '',
            line_discount: '0',
            confirmed_base_sell_price: String(Number(baseUnit.sell_price)),
            confirmed_packaging_sell_price: String(Number(targetUnit.sell_price)),
        };

        setDraftItems((prev) => [...prev, newItem]);
        flashDraftRow(newLocalKey);
        setProductSearch('');

        if (options?.focusBuyPrice) {
            window.requestAnimationFrame(() => {
                window.setTimeout(() => {
                    const el = document.querySelector<HTMLInputElement>(
                        `[data-buy-price-input="${newLocalKey}"]`,
                    );
                    el?.focus();
                }, 40);
            });
        }
    };

    const handleResolvedStockInBarcode = (rawOrNormalized: string) => {
        const norm = normalizeBarcode(rawOrNormalized);
        if (!norm) {
            return;
        }

        const hit = barcodeLookupMap.get(norm);
        if (hit) {
            const alreadyInDraft = draftItems.some(
                (r) =>
                    r.product_id === hit.product.id &&
                    r.product_unit_id === hit.unitId,
            );
            addProductToDraft(hit.product, hit.unitId, {
                incrementIfExists: true,
                focusBuyPrice: !alreadyInDraft && !cameraScannerOpen,
            });
            playScanSuccessBeep();
            const label = alreadyInDraft
                ? `+1 ${hit.product.name} (${hit.unitCode})`
                : `${hit.product.name} (${hit.unitCode}) masuk nota`;
            setLastCameraLabel(label);
            showScanNotice(label);
            return;
        }

        playScanErrorBeep();
        setCameraScannerOpen(false);
        setUnknownBarcodeTarget(norm);
    };

    useBarcodeScanner({
        enabled:
            activeTab === 'manual' &&
            !cameraScannerOpen &&
            unknownBarcodeTarget === null,
        allowInElement: productSearchInputRef.current,
        onClearAllowedElement: () => setProductSearch(''),
        onScan: (normalizedCode) => handleResolvedStockInBarcode(normalizedCode),
    });

    const handleQuickCreateFromManualSearch = async () => {
        const cleanName = productSearch.trim();
        if (!cleanName || manualCreating) {
            return;
        }
        setManualCreating(true);
        try {
            const res = await csrfFetch('/stock-in/quick-products-batch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    items: [{ name: cleanName, unit_code: 'pcs', conversion_factor: 1 }],
                }),
            });
            const json = (await res.json()) as { products?: ProductItem[] };
            const created = json.products?.[0];
            if (res.ok && created) {
                setCatalogProducts((prev) => {
                    const exists = prev.some((p) => p.id === created.id);
                    return exists ? prev : [created, ...prev];
                });
                addProductToDraft(created);
            }
        } finally {
            setManualCreating(false);
        }
    };

    const updateDraftItem = (localKey: string, patch: Partial<StockInDraftItem>) => {
        setDraftItems((prev) =>
            prev.map((row) => (row.localKey === localKey ? { ...row, ...patch } : row)),
        );
    };

    const removeDraftItem = (localKey: string) => {
        setDraftItems((prev) => prev.filter((row) => row.localKey !== localKey));
    };

    const totalDraftAmount = useMemo(() => {
        return draftItems.reduce((acc, row) => {
            const qty = Number(row.qty_input) || 0;
            const buy = Number(row.unit_buy_price) || 0;
            const disc = Number(row.line_discount) || 0;
            return acc + Math.max(0, qty * buy - disc);
        }, 0);
    }, [draftItems]);

    const handleSubmitStockIn = (e: FormEvent) => {
        e.preventDefault();
        if (draftItems.length === 0 || submitting) {
            return;
        }

        if (paymentMethod === 'credit' && !dueDate) {
            setServerErrors({
                due_date: 'Tanggal jatuh tempo wajib diisi untuk pembelian Kredit.',
            });
            return;
        }

        setSubmitting(true);
        setServerErrors({});

        const payloadItems = draftItems.map((row) => {
            const product = productsById.get(row.product_id);
            const selectedUnit = product?.units.find((u) => u.id === row.product_unit_id);
            const isPackaging = Boolean(selectedUnit && !selectedUnit.is_base);
            const convChanged =
                isPackaging &&
                Math.abs(Number(row.conversion_factor) - Number(selectedUnit?.conversion_factor ?? 1)) >
                    0.0001;

            const unitSellPriceUpdates =
                row.save_conversion_as_default && convChanged && selectedUnit?.id
                    ? [
                          {
                              product_unit_id: selectedUnit.id,
                              new: row.confirmed_packaging_sell_price,
                          },
                      ]
                    : [];

            return {
                product_id: row.product_id,
                product_unit_id: row.product_unit_id,
                raw_ocr_text: row.raw_ocr_text ?? null,
                raw_unit_hint: row.raw_unit_hint ?? null,
                ai_confidence: row.ai_confidence ?? null,
                qty_input: row.qty_input,
                conversion_factor: isPackaging ? row.conversion_factor : '1',
                save_conversion_as_default: row.save_conversion_as_default,
                unit_buy_price: row.unit_buy_price,
                line_discount: row.line_discount || '0',
                confirmed_base_sell_price: row.confirmed_base_sell_price,
                unit_sell_price_updates: unitSellPriceUpdates,
            };
        });

        router.post(
            '/stock-in',
            {
                source_type: sourceType,
                supplier_id: supplierId ? Number(supplierId) : null,
                supplier_invoice_no: supplierInvoiceNo || null,
                invoice_date: invoiceDate,
                arrived_date: arrivedDate || invoiceDate,
                payment_method: paymentMethod,
                due_date: paymentMethod === 'credit' ? dueDate : null,
                notes: notes || null,
                source_file_path: sourceFilePath,
                ai_raw_extraction: aiRawExtraction,
                items: payloadItems,
            } as unknown as Record<string, string>,
            {
                onSuccess: () => {
                    setDraftItems([]);
                    setSupplierInvoiceNo('');
                    setPaymentMethod('cash');
                    setDueDate('');
                    setNotes('');
                    setSourceType('manual');
                    setSourceFilePath(null);
                    setAiRawExtraction(null);
                    setExcelPreview(null);
                    setActiveTab('history');
                },
                onError: (errors) => {
                    setServerErrors(errors);
                },
                onFinish: () => setSubmitting(false),
            },
        );
    };

    const handleExcelUpload = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) {
            return;
        }

        setExcelLoading(true);
        setExcelError(null);

        try {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('column_mapping', JSON.stringify(columnMapping));

            const response = await csrfFetch('/stock-in/excel-preview', {
                method: 'POST',
                body: formData,
            });

            const json = (await response.json()) as ExcelPreviewResponse & {
                message?: string;
            };

            if (!response.ok) {
                setExcelError(json.message ?? 'Gagal memproses file Excel/CSV.');
                return;
            }

            setExcelPreview(json);
        } catch {
            setExcelError('Gagal mengirim file ke server.');
        } finally {
            setExcelLoading(false);
            e.target.value = '';
        }
    };

    const loadExcelMatchesToManualReview = async () => {
        if (!excelPreview || excelAutoCreating) {
            return;
        }

        const allCandidateRows = [...excelPreview.valid_rows, ...excelPreview.warning_rows];
        if (allCandidateRows.length === 0) {
            return;
        }

        setExcelAutoCreating(true);
        setExcelError(null);

        try {
            const updatedMap = new Map<number, ProductItem>(productsById);
            const unmatchedRows = allCandidateRows.filter(
                (r) => !r.matched_product_id && r.product_name.trim() !== '',
            );

            if (unmatchedRows.length > 0) {
                const batchPayload = unmatchedRows.map((r) => ({
                    name: r.product_name.trim(),
                    sku: r.sku_or_barcode ?? null,
                    unit_code: r.unit_code || 'pcs',
                    conversion_factor:
                        Number(r.matched_conversion_factor || r.conversion_factor || 1) || 1,
                    unit_buy_price: Number(r.unit_buy_price || 0) || 0,
                }));

                const res = await csrfFetch('/stock-in/quick-products-batch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ items: batchPayload }),
                });

                const json = (await res.json()) as {
                    products?: ProductItem[];
                    message?: string;
                };

                if (!res.ok || !json.products) {
                    setExcelError(
                        json.message ?? 'Gagal membuat produk baru otomatis dari file Excel.',
                    );
                    return;
                }

                const newProducts = json.products;
                newProducts.forEach((p) => updatedMap.set(p.id, p));
                setCatalogProducts((prev) => {
                    const existingIds = new Set(prev.map((x) => x.id));
                    const freshOnly = newProducts.filter((x) => !existingIds.has(x.id));
                    return [...freshOnly, ...prev];
                });
            }

            const allProductsList = Array.from(updatedMap.values());
            const loaded: StockInDraftItem[] = [];

            for (const row of allCandidateRows) {
                let prod = row.matched_product_id
                    ? updatedMap.get(row.matched_product_id)
                    : undefined;
                if (!prod) {
                    const normName = row.product_name.trim().toLowerCase();
                    const normSku = (row.sku_or_barcode ?? '').trim().toLowerCase();
                    prod = allProductsList.find(
                        (p) =>
                            p.name.trim().toLowerCase() === normName ||
                            (normSku !== '' && p.sku.toLowerCase() === normSku),
                    );
                }
                if (!prod) {
                    continue;
                }

                const targetUnitCode = (row.unit_code || 'pcs').toLowerCase();
                const selectedUnit =
                    (row.matched_product_unit_id
                        ? prod.units.find((u) => u.id === row.matched_product_unit_id)
                        : undefined) ??
                    prod.units.find((u) => (u.unit_code ?? '').toLowerCase() === targetUnitCode) ??
                    prod.units.find((u) => u.is_base) ??
                    prod.units[0];

                const baseUnit = prod.units.find((u) => u.is_base) ?? prod.units[0];
                if (!selectedUnit || !baseUnit) {
                    continue;
                }

                loaded.push({
                    localKey: `excel-${row.row_number}-${Date.now()}-${Math.random()}`,
                    product_id: prod.id,
                    product_unit_id: selectedUnit.id ?? 0,
                    qty_input: row.qty_input,
                    conversion_factor: selectedUnit.is_base
                        ? '1'
                        : row.matched_conversion_factor ||
                          String(Number(selectedUnit.conversion_factor || 1)),
                    save_conversion_as_default: false,
                    unit_buy_price: row.unit_buy_price,
                    line_discount: row.line_discount || '0',
                    confirmed_base_sell_price:
                        Number(row.current_base_sell_price) > 0
                            ? row.current_base_sell_price
                            : String(Number(baseUnit.sell_price ?? 0)),
                    confirmed_packaging_sell_price: String(Number(selectedUnit.sell_price ?? 0)),
                });
            }

            if (loaded.length > 0) {
                setDraftItems(loaded);
                setSourceType('excel');
                setSourceFilePath(excelPreview.source_file_path);
                setActiveTab('manual');
            }
        } finally {
            setExcelAutoCreating(false);
        }
    };

    return (
        <AppShell>
            <Head title="Stok Masuk" />

            {/* Page Header */}
            <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-[28px] font-medium tracking-[-0.03em] text-foreground md:text-[32px]">
                        Siklus Pembelian & Stok Masuk
                    </h1>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                        Kelola daftar supplier, input pembelian cash atau kredit (jatuh tempo), konfirmasi isi kemasan, dan harga jual.
                    </p>
                </div>

                <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-2 text-xs font-medium text-muted-foreground">
                    <span
                        className={cn(
                            'h-2 w-2 rounded-full',
                            rustHealth.online ? 'bg-emerald-500' : 'bg-amber-400',
                        )}
                    />
                    <span>
                        Rust Excel Engine:{' '}
                        <strong className="text-foreground">
                            {rustHealth.online ? 'Online (:8081)' : 'Fallback Lokal'}
                        </strong>
                    </span>
                </div>
            </div>

            {/* Sub-Navigation Pills */}
            <div className="mb-5 flex items-center gap-2 overflow-x-auto pb-1">
                {[
                    {
                        key: 'manual' as const,
                        label: `Input Pembelian (${draftItems.length})`,
                        icon: PackagePlus,
                    },
                    {
                        key: 'suppliers' as const,
                        label: `Daftar Supplier (${suppliers.length})`,
                        icon: Building2,
                    },
                    { key: 'ai' as const, label: 'Foto Nota AI', icon: Camera },
                    { key: 'excel' as const, label: 'Import Excel / CSV', icon: FileSpreadsheet },
                    {
                        key: 'history' as const,
                        label: `Riwayat & Mutasi (${recentReceipts.length})`,
                        icon: History,
                    },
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

            {/* TAB 1: MANUAL STOCK-IN & REVIEW */}
            {activeTab === 'manual' && (
                <form onSubmit={handleSubmitStockIn} className="space-y-4">
                    {/* Receipt Header Info: Purchase Dates, Supplier, Arrival Date, Cash/Credit & Due Date */}
                    <BentoCard className="p-5">
                        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                                <div className="mb-1 flex items-center justify-between gap-2">
                                    <label
                                        htmlFor="purchase-supplier"
                                        className="block text-xs font-medium text-muted-foreground"
                                    >
                                        Nama Supplier
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => setActiveTab('suppliers')}
                                        className="text-[11px] font-semibold text-primary hover:underline"
                                    >
                                        + Kelola Supplier
                                    </button>
                                </div>
                                <select
                                    id="purchase-supplier"
                                    value={supplierId}
                                    onChange={(e) => setSupplierId(e.target.value)}
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3 text-sm text-foreground focus:border-primary"
                                >
                                    <option value="">Umum / Tanpa Supplier</option>
                                    {suppliers.map((s) => (
                                        <option key={s.id} value={s.id}>
                                            {s.name}
                                            {s.pic_name ? ` (PIC: ${s.pic_name})` : ''}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div>
                                <label
                                    htmlFor="purchase-invoice-date"
                                    className="mb-1 block text-xs font-medium text-muted-foreground"
                                >
                                    Tanggal Pembelian
                                </label>
                                <input
                                    id="purchase-invoice-date"
                                    type="date"
                                    required
                                    value={invoiceDate}
                                    onChange={(e) => setInvoiceDate(e.target.value)}
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm text-foreground focus:border-primary focus:bg-card"
                                />
                            </div>

                            <div>
                                <label
                                    htmlFor="purchase-arrived-date"
                                    className="mb-1 block text-xs font-medium text-muted-foreground"
                                >
                                    Tanggal Barang Tiba di Toko
                                </label>
                                <input
                                    id="purchase-arrived-date"
                                    type="date"
                                    required
                                    value={arrivedDate}
                                    onChange={(e) => setArrivedDate(e.target.value)}
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm text-foreground focus:border-primary focus:bg-card"
                                />
                            </div>

                            <div>
                                <label
                                    htmlFor="purchase-invoice-no"
                                    className="mb-1 block text-xs font-medium text-muted-foreground"
                                >
                                    Nomor Nota Supplier (Opsional)
                                </label>
                                <input
                                    id="purchase-invoice-no"
                                    type="text"
                                    value={supplierInvoiceNo}
                                    onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                                    placeholder="Misal: INV-AGEN-042"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm text-foreground focus:border-primary focus:bg-card"
                                />
                            </div>
                        </div>

                        {/* Payment Method (Cash vs Kredit) + Due Date + Notes */}
                        <div className="mt-4 grid grid-cols-1 gap-3.5 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-12">
                            <div className="lg:col-span-4">
                                <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                                    Metode Pembayaran Pembelian
                                </span>
                                <div className="grid grid-cols-2 gap-1.5 rounded-[14px] border border-border bg-surface-subtle p-1">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setPaymentMethod('cash');
                                            setDueDate('');
                                            setServerErrors((prev) => {
                                                const copy = { ...prev };
                                                delete copy.due_date;
                                                return copy;
                                            });
                                        }}
                                        className={cn(
                                            'inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] text-xs font-semibold transition-all',
                                            paymentMethod === 'cash'
                                                ? 'bg-emerald-600 text-white shadow-2xs'
                                                : 'text-muted-foreground hover:text-foreground',
                                        )}
                                    >
                                        <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                                        <span>Cash (Lunas)</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setPaymentMethod('credit');
                                            if (!dueDate) {
                                                setDueDate(addDaysToIsoDate(invoiceDate, 14));
                                            }
                                        }}
                                        className={cn(
                                            'inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] text-xs font-semibold transition-all',
                                            paymentMethod === 'credit'
                                                ? 'bg-amber-600 text-white shadow-2xs'
                                                : 'text-muted-foreground hover:text-foreground',
                                        )}
                                    >
                                        <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                                        <span>Kredit (Tempo)</span>
                                    </button>
                                </div>
                            </div>

                            {paymentMethod === 'credit' && (
                                <div className="lg:col-span-4">
                                    <div className="mb-1 flex items-center justify-between gap-1">
                                        <label
                                            htmlFor="purchase-due-date"
                                            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300"
                                        >
                                            <CalendarClock
                                                className="h-3.5 w-3.5"
                                                aria-hidden="true"
                                            />
                                            <span>Tanggal Jatuh Tempo (Wajib)</span>
                                        </label>
                                        <div className="flex items-center gap-1">
                                            {[7, 14, 30].map((d) => (
                                                <button
                                                    key={d}
                                                    type="button"
                                                    onClick={() =>
                                                        setDueDate(addDaysToIsoDate(invoiceDate, d))
                                                    }
                                                    className="rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
                                                >
                                                    +{d}h
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <input
                                        id="purchase-due-date"
                                        type="date"
                                        required
                                        value={dueDate}
                                        onChange={(e) => setDueDate(e.target.value)}
                                        className="h-11 w-full rounded-[14px] border border-amber-500/50 bg-amber-500/[0.06] px-3.5 text-sm font-semibold text-foreground focus:border-primary focus:bg-card"
                                    />
                                    {serverErrors.due_date && (
                                        <p className="mt-1 text-xs font-medium text-rose-600">
                                            {serverErrors.due_date}
                                        </p>
                                    )}
                                </div>
                            )}

                            <div
                                className={
                                    paymentMethod === 'credit'
                                        ? 'lg:col-span-4'
                                        : 'lg:col-span-8'
                                }
                            >
                                <label
                                    htmlFor="purchase-notes"
                                    className="mb-1 block text-xs font-medium text-muted-foreground"
                                >
                                    Catatan Pembelian / Pengiriman
                                </label>
                                <input
                                    id="purchase-notes"
                                    type="text"
                                    value={notes}
                                    onChange={(e) => setNotes(e.target.value)}
                                    placeholder="Opsional..."
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm text-foreground focus:border-primary focus:bg-card"
                                />
                            </div>
                        </div>
                    </BentoCard>

                    {/* Quick Product Picker + Barcode / Camera Scanner */}
                    <BentoCard className="p-5">
                        {scanNotice && (
                            <div className="mb-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                {scanNotice}
                            </div>
                        )}
                        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex flex-1 items-center gap-2">
                                <div className="relative flex-1">
                                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                                    <input
                                        ref={productSearchInputRef}
                                        type="text"
                                        value={productSearch}
                                        onChange={(e) => setProductSearch(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                const raw = productSearch.trim();
                                                if (!raw) return;
                                                e.preventDefault();
                                                const norm = normalizeBarcode(raw);
                                                if (
                                                    norm &&
                                                    (barcodeLookupMap.has(norm) ||
                                                        inactiveBarcodeMap.has(norm) ||
                                                        (/^\d{8,14}$/.test(norm) &&
                                                            filteredProducts.length === 0))
                                                ) {
                                                    setProductSearch('');
                                                    handleResolvedStockInBarcode(norm);
                                                } else if (filteredProducts.length === 1) {
                                                    addProductToDraft(
                                                        filteredProducts[0],
                                                        undefined,
                                                        {
                                                            incrementIfExists: true,
                                                            focusBuyPrice: true,
                                                        },
                                                    );
                                                }
                                            }
                                        }}
                                        placeholder="Langsung scan barcode barang masuk, atau ketik nama / SKU..."
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle pl-10 pr-24 text-sm outline-none focus:border-primary focus:bg-card"
                                    />
                                    <span className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700 sm:inline-flex dark:text-emerald-300">
                                        <Barcode className="h-3 w-3" />
                                        SIAP SCAN
                                    </span>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setLastCameraLabel(null);
                                        setCameraScannerOpen(true);
                                    }}
                                    title="Scan barcode barang masuk dengan kamera HP / Laptop"
                                    className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-[14px] border border-primary/35 bg-primary/10 px-3.5 text-xs font-bold text-primary transition-colors hover:bg-primary/18"
                                >
                                    <Camera className="h-4 w-4" />
                                    <span className="hidden sm:inline">Scan Kamera</span>
                                </button>
                            </div>
                            {sourceType === 'ai_receipt' && (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/12 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                                    <Sparkles className="h-3.5 w-3.5" />
                                    <span>Dimuat dari Foto Nota AI (Auto-Learn Alias)</span>
                                </span>
                            )}
                            {sourceType === 'excel' && (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/12 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                                    <FileSpreadsheet className="h-3.5 w-3.5" />
                                    <span>Dimuat dari Import Excel/CSV</span>
                                </span>
                            )}
                        </div>

                        <div className="flex flex-wrap gap-2">
                            {productSearch.trim().length >= 2 &&
                                !catalogProducts.some(
                                    (p) =>
                                        p.name.trim().toLowerCase() ===
                                        productSearch.trim().toLowerCase(),
                                ) && (
                                    <button
                                        type="button"
                                        disabled={manualCreating}
                                        onClick={() => void handleQuickCreateFromManualSearch()}
                                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-primary/50 bg-primary/10 px-3.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/18 disabled:opacity-50"
                                    >
                                        <Plus className="h-3.5 w-3.5" />
                                        <span>
                                            {manualCreating
                                                ? 'Menambahkan...'
                                                : `Buat Produk Baru "${productSearch.trim()}" & Masukkan ke Nota`}
                                        </span>
                                    </button>
                                )}

                            {filteredProducts.map((product) => (
                                <button
                                    key={product.id}
                                    type="button"
                                    onClick={() => addProductToDraft(product)}
                                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-3.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-card"
                                >
                                    <Plus className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                                    <span>{product.name}</span>
                                    <span className="font-mono text-[10px] text-muted-foreground">
                                        {product.sku} · {product.base_unit?.code}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </BentoCard>

                    {/* Draft Items Pricing Confirmation List */}
                    {draftItems.length === 0 ? (
                        <BentoCard className="py-12 text-center">
                            <PackagePlus className="mx-auto mb-3 h-10 w-10 text-muted-foreground/50" />
                            <p className="text-sm font-medium text-foreground">
                                Belum ada barang di daftar nota masuk
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                                Klik salah satu produk di atas atau muat dari tab{' '}
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('excel')}
                                    className="font-semibold text-primary hover:underline"
                                >
                                    Import Excel / CSV
                                </button>
                                .
                            </p>
                        </BentoCard>
                    ) : (
                        <div className="space-y-3">
                            {draftItems.map((row, idx) => {
                                const product = productsById.get(row.product_id);
                                if (!product) {
                                    return null;
                                }
                                const rowErrKey = Object.keys(serverErrors).find((k) =>
                                    k.startsWith(`items.${idx}`),
                                );

                                return (
                                    <StockInRowPricingConfirm
                                        key={row.localKey}
                                        item={row}
                                        product={product}
                                        index={idx}
                                        flashing={flashingLocalKey === row.localKey}
                                        previousBaseBuyCost={
                                            product.last_buy_cost
                                                ? Number(product.last_buy_cost)
                                                : (recentBaseBuyByProduct.get(product.id) ?? null)
                                        }
                                        onChange={(patch) => updateDraftItem(row.localKey, patch)}
                                        onRemove={() => removeDraftItem(row.localKey)}
                                        errorMessage={rowErrKey ? serverErrors[rowErrKey] : undefined}
                                    />
                                );
                            })}

                            {/* Sticky Commit Summary Card */}
                            <BentoCard className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                                <div>
                                    <p className="text-xs text-muted-foreground">
                                        Total Belanja Nota ({draftItems.length} baris barang)
                                    </p>
                                    <p className="text-2xl font-semibold tracking-[-0.03em] tabular-nums text-foreground">
                                        {formatRupiah(totalDraftAmount)}
                                    </p>
                                </div>

                                <button
                                    type="submit"
                                    disabled={submitting}
                                    className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-nav-active px-7 text-sm font-medium text-nav-active-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50"
                                >
                                    <CheckCircle2 className="h-4 w-4" />
                                    <span>
                                        {submitting
                                            ? 'Menyimpan...'
                                            : 'Konfirmasi & Simpan Stok Masuk'}
                                    </span>
                                </button>
                            </BentoCard>
                        </div>
                    )}
                </form>
            )}

            {/* TAB SUPPLIERS: COMPLETE SUPPLIER DIRECTORY */}
            {activeTab === 'suppliers' && (
                <SupplierManagerSection
                    suppliers={suppliers}
                    products={catalogProducts}
                />
            )}

            {/* TAB 2: AI PHOTO RECEIPT OCR & REVIEW */}
            {activeTab === 'ai' && (
                <AiReceiptReviewWorkspace
                    products={catalogProducts}
                    categories={categories}
                    units={units}
                    supplierId={supplierId}
                    aiConfig={aiConfig}
                    aliasesCount={aliasesCount}
                    onProductQuickCreated={(created) =>
                        setCatalogProducts((prev) => [created, ...prev])
                    }
                    onLoadToConfirm={({
                        items,
                        sourceFilePath: path,
                        supplierInvoiceNo: invNo,
                        invoiceDate: invDate,
                        rawExtraction,
                    }) => {
                        setDraftItems(items);
                        setSourceType('ai_receipt');
                        setSourceFilePath(path);
                        setAiRawExtraction(rawExtraction);
                        if (invNo) {
                            setSupplierInvoiceNo(invNo);
                        }
                        if (invDate) {
                            setInvoiceDate(invDate);
                        }
                        setActiveTab('manual');
                    }}
                />
            )}

            {/* TAB 3: EXCEL / CSV IMPORT (RUST CALAMINE) */}
            {activeTab === 'excel' && (
                <div className="space-y-4">
                    <BentoCard className="p-6">
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                                <h2 className="text-base font-semibold text-foreground">
                                    Upload File Excel (.xlsx) atau CSV
                                </h2>
                                <p className="mt-0.5 text-xs text-muted-foreground">
                                    Diproses cepat oleh Rust Engine (<code>calamine</code> +{' '}
                                    <code>rust_decimal</code>), lalu dimuat ke layar konfirmasi isi
                                    kemasan & harga jual.
                                </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <a
                                    href="/stock-in/excel-template"
                                    className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-4 text-xs font-semibold text-primary transition-colors hover:bg-primary/15"
                                >
                                    <Download className="h-3.5 w-3.5" />
                                    <span>Download Template Excel (.xlsx)</span>
                                </a>
                                <a
                                    href="/products/export-excel"
                                    className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-border bg-surface-subtle px-4 text-xs font-medium text-foreground transition-colors hover:bg-card"
                                >
                                    <FileSpreadsheet className="h-3.5 w-3.5" />
                                    <span>Export Produk Saat Ini (.xlsx)</span>
                                </a>
                            </div>
                        </div>

                        {/* Column Mapper */}
                        <div className="mt-5 grid grid-cols-2 gap-2.5 rounded-2xl border border-border bg-surface-subtle/50 p-4 sm:grid-cols-4 lg:grid-cols-7">
                            {(
                                [
                                    ['sku_or_barcode', 'Kolom SKU'],
                                    ['product_name', 'Kolom Nama'],
                                    ['unit_code', 'Kolom Satuan'],
                                    ['conversion_factor', 'Kolom Isi'],
                                    ['qty_input', 'Kolom Qty'],
                                    ['unit_buy_price', 'Kolom Harga'],
                                    ['line_discount', 'Kolom Diskon'],
                                ] as const
                            ).map(([key, label]) => (
                                <div key={key}>
                                    <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                                        {label}
                                    </label>
                                    <input
                                        type="text"
                                        value={columnMapping[key]}
                                        onChange={(e) =>
                                            setColumnMapping((prev) => ({
                                                ...prev,
                                                [key]: e.target.value,
                                            }))
                                        }
                                        className="h-9 w-full rounded-xl border border-border bg-card px-2.5 font-mono text-xs outline-none focus:border-primary"
                                    />
                                </div>
                            ))}
                        </div>

                        {/* Upload Dropzone */}
                        <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-surface-subtle/40 px-6 py-10 text-center transition-colors hover:border-primary/50 hover:bg-surface-subtle">
                            <Upload className="mb-2.5 h-8 w-8 text-primary" />
                            <p className="text-sm font-medium text-foreground">
                                {excelLoading
                                    ? 'Memproses spreadsheet...'
                                    : 'Klik untuk memilih file .xlsx, .xls, atau .csv'}
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                                Mendukung format angka Indonesia (Rp 120.000, desimal 0,5 kg)
                            </p>
                            <input
                                type="file"
                                accept=".xlsx,.xls,.csv,.txt"
                                disabled={excelLoading}
                                onChange={handleExcelUpload}
                                className="hidden"
                            />
                        </label>

                        {excelError && (
                            <p className="mt-3 text-xs font-medium text-rose-600">{excelError}</p>
                        )}
                    </BentoCard>

                    {/* Excel Preview Result */}
                    {excelPreview && (
                        <BentoCard className="p-6">
                            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/12 px-3 py-1 text-xs font-semibold text-blue-700 dark:text-blue-300">
                                        <Sparkles className="h-3.5 w-3.5" />
                                        <span>Engine: {excelPreview.engine}</span>
                                    </span>
                                    <span className="rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                        Valid: {excelPreview.valid_rows.length}
                                    </span>
                                    <span className="rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                                        Perlu Cek: {excelPreview.warning_rows.length}
                                    </span>
                                    <span className="rounded-full bg-rose-500/12 px-3 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300">
                                        Error: {excelPreview.error_rows.length}
                                    </span>
                                </div>

                                <button
                                    type="button"
                                    disabled={excelAutoCreating}
                                    onClick={() => void loadExcelMatchesToManualReview()}
                                    className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-nav-active px-5 text-xs font-medium text-nav-active-foreground hover:opacity-90 disabled:opacity-50"
                                >
                                    <span>
                                        {excelAutoCreating
                                            ? 'Membuat Produk Baru Otomatis...'
                                            : 'Buat Produk Baru Otomatis & Muat Konfirmasi Harga'}
                                    </span>
                                    <ArrowRight className="h-3.5 w-3.5" />
                                </button>
                            </div>

                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                    <thead>
                                        <tr className="border-b border-border text-muted-foreground">
                                            <th className="py-2 pr-3">Baris</th>
                                            <th className="py-2 pr-3">Data File</th>
                                            <th className="py-2 pr-3">Cocok Produk Toko</th>
                                            <th className="py-2 pr-3">Qty & Satuan</th>
                                            <th className="py-2">Harga Beli</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-border">
                                        {[
                                            ...excelPreview.valid_rows,
                                            ...excelPreview.warning_rows,
                                        ].map((row) => (
                                            <tr key={row.row_number}>
                                                <td className="py-2.5 pr-3 font-mono text-muted-foreground">
                                                    #{row.row_number}
                                                </td>
                                                <td className="py-2.5 pr-3">
                                                    <p className="font-medium text-foreground">
                                                        {row.product_name}
                                                    </p>
                                                    <p className="font-mono text-[11px] text-muted-foreground">
                                                        {row.sku_or_barcode ?? '—'}
                                                    </p>
                                                </td>
                                                <td className="py-2.5 pr-3">
                                                    {row.matched_product_name ? (
                                                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                                                            <CheckCircle2 className="h-3 w-3" />
                                                            {row.matched_product_name}
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 font-medium text-amber-800 dark:text-amber-300">
                                                            <AlertTriangle className="h-3 w-3" />
                                                            Baru — Otomatis dibuatkan produk
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="py-2.5 pr-3 tabular-nums">
                                                    {row.qty_input} {row.unit_code} (isi{' '}
                                                    {row.matched_conversion_factor})
                                                </td>
                                                <td className="py-2.5 font-semibold tabular-nums">
                                                    {formatRupiah(Number(row.unit_buy_price))}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </BentoCard>
                    )}
                </div>
            )}

            {/* TAB 3: HISTORY & STOCK MOVEMENTS LEDGER */}
            {activeTab === 'history' && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                    <BentoCard title="Riwayat Nota Stok Masuk" className="lg:col-span-7">
                        {recentReceipts.length === 0 ? (
                            <p className="py-8 text-center text-sm text-muted-foreground">
                                Belum ada transaksi stok masuk yang tersimpan.
                            </p>
                        ) : (
                            <div className="space-y-3">
                                {recentReceipts.map((rec) => (
                                    <div
                                        key={rec.id}
                                        className="rounded-2xl border border-border bg-surface-subtle/50 p-4"
                                    >
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                            <div>
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="font-mono text-sm font-semibold text-foreground">
                                                        {rec.receipt_number}
                                                    </span>
                                                    <span className="rounded-full bg-card px-2 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                                                        {rec.source_type}
                                                    </span>
                                                    <span
                                                        className={cn(
                                                            'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                                                            rec.payment_method === 'credit'
                                                                ? rec.payment_status === 'paid'
                                                                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                                                    : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                                                : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
                                                        )}
                                                    >
                                                        {rec.payment_method === 'credit'
                                                            ? rec.payment_status === 'paid'
                                                                ? 'Kredit • Lunas'
                                                                : rec.payment_status === 'partial'
                                                                  ? 'Kredit • Cicilan'
                                                                  : 'Kredit • Utang'
                                                            : 'Cash • Lunas'}
                                                    </span>
                                                    {rec.has_price_or_cost_alert && (
                                                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                                                            Perubahan Harga / Kemasan
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="mt-0.5 text-xs text-muted-foreground">
                                                    Beli: {rec.invoice_date}
                                                    {rec.arrived_date
                                                        ? ` · Tiba: ${rec.arrived_date}`
                                                        : ''}
                                                    {rec.due_date
                                                        ? ` · Jatuh Tempo: ${rec.due_date}`
                                                        : ''}{' '}
                                                    · {rec.supplier?.name ?? 'Tanpa supplier'} ·
                                                    Oleh {rec.creator?.name ?? '-'}
                                                </p>
                                            </div>
                                            <span className="text-sm font-semibold tabular-nums text-foreground">
                                                {formatRupiah(Number(rec.total_amount))}
                                            </span>
                                        </div>

                                        <div className="mt-3 space-y-1.5 border-t border-border pt-2.5 text-xs">
                                            {rec.items.map((it) => (
                                                <div
                                                    key={it.id}
                                                    className="flex flex-wrap items-center justify-between gap-2"
                                                >
                                                    <div>
                                                        <span className="font-medium text-foreground">
                                                            {it.product_name}
                                                        </span>{' '}
                                                        <span className="tabular-nums text-muted-foreground">
                                                            ({Number(it.qty_input)} {it.unit_code} ×{' '}
                                                            {Number(it.conversion_factor)} = +
                                                            {Number(it.base_qty_added)})
                                                        </span>
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-2 tabular-nums">
                                                        <span className="text-muted-foreground">
                                                            Modal nota:{' '}
                                                            {formatCost(
                                                                Number(it.net_base_buy_cost),
                                                            )}
                                                        </span>
                                                        {canViewCost && it.new_avg_cost && (
                                                            <span className="rounded bg-blue-500/10 px-1.5 py-0.5 font-medium text-blue-700 dark:text-blue-300">
                                                                HPP Avg:{' '}
                                                                {formatCost(
                                                                    Number(it.new_avg_cost),
                                                                )}
                                                            </span>
                                                        )}
                                                        <span
                                                            className={cn(
                                                                'font-semibold',
                                                                it.sell_price_changed
                                                                    ? 'text-amber-700 dark:text-amber-300'
                                                                    : 'text-emerald-700 dark:text-emerald-400',
                                                            )}
                                                        >
                                                            Jual:{' '}
                                                            {formatRupiah(
                                                                Number(
                                                                    it.confirmed_base_sell_price,
                                                                ),
                                                            )}
                                                        </span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </BentoCard>

                    <BentoCard title="Kartu Mutasi Stok Terbaru" className="lg:col-span-5">
                        {recentMovements.length === 0 ? (
                            <p className="py-8 text-center text-sm text-muted-foreground">
                                Belum ada mutasi kartu stok.
                            </p>
                        ) : (
                            <div className="divide-y divide-border text-xs">
                                {recentMovements.map((m) => (
                                    <div
                                        key={m.id}
                                        className="flex items-center justify-between gap-2 py-2.5"
                                    >
                                        <div className="min-w-0">
                                            <p className="truncate font-medium text-foreground">
                                                {m.product_name}
                                            </p>
                                            <p className="text-[11px] text-muted-foreground">
                                                {m.notes ?? m.movement_type} ·{' '}
                                                {Number(m.balance_before)} →{' '}
                                                <strong>{Number(m.balance_after)}</strong>{' '}
                                                {m.unit_code}
                                            </p>
                                        </div>
                                        <span
                                            className={cn(
                                                'shrink-0 font-semibold tabular-nums',
                                                Number(m.qty_change) < 0
                                                    ? 'text-rose-600 dark:text-rose-400'
                                                    : 'text-emerald-600 dark:text-emerald-400',
                                            )}
                                        >
                                            {Number(m.qty_change) > 0 ? '+' : ''}
                                            {formatQty(Number(m.qty_change), m.unit_code ?? '')}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </BentoCard>
                </div>
            )}

            {/* CONTINUOUS 1D CAMERA SCANNER FOR STOCK-IN */}
            <BarcodeCameraModal
                open={cameraScannerOpen}
                mode="continuous"
                title="Scan Kamera Barang Masuk"
                lastResolvedLabel={lastCameraLabel}
                onDetected={(code) => handleResolvedStockInBarcode(code)}
                onClose={() => setCameraScannerOpen(false)}
            />

            {/* UNKNOWN / INACTIVE BARCODE LINK OR QUICK-CREATE MODAL */}
            <UnknownBarcodeModal
                open={unknownBarcodeTarget !== null}
                scannedBarcode={unknownBarcodeTarget}
                context="stock_in"
                products={catalogProducts}
                inactiveHit={
                    unknownBarcodeTarget
                        ? (inactiveBarcodeMap.get(unknownBarcodeTarget) ?? null)
                        : null
                }
                canManageProducts={canManageProducts}
                categories={categories}
                units={units}
                onClose={() => setUnknownBarcodeTarget(null)}
                onProductLinked={(updatedProd, targetUnitId, releasedBarcode) => {
                    setCatalogProducts((prev) =>
                        prev.map((p) => (p.id === updatedProd.id ? updatedProd : p)),
                    );
                    if (releasedBarcode) {
                        setInactiveBarcodes((prev) =>
                            prev.filter(
                                (ib) =>
                                    normalizeBarcode(ib.barcode) !==
                                    normalizeBarcode(releasedBarcode),
                            ),
                        );
                    }
                    setUnknownBarcodeTarget(null);
                    addProductToDraft(updatedProd, targetUnitId, {
                        incrementIfExists: true,
                        focusBuyPrice: true,
                    });
                    playScanSuccessBeep();
                    showScanNotice(
                        `Barcode ditautkan ke ${updatedProd.name} & ditambahkan ke nota.`,
                    );
                }}
                onProductReactivated={(reactivatedProd, targetUnitId, reactivatedBarcode) => {
                    setCatalogProducts((prev) => {
                        const exists = prev.some((p) => p.id === reactivatedProd.id);
                        return exists
                            ? prev.map((p) =>
                                  p.id === reactivatedProd.id ? reactivatedProd : p,
                              )
                            : [reactivatedProd, ...prev];
                    });
                    setInactiveBarcodes((prev) =>
                        prev.filter(
                            (ib) =>
                                ib.product_id !== reactivatedProd.id &&
                                normalizeBarcode(ib.barcode) !==
                                    normalizeBarcode(reactivatedBarcode),
                        ),
                    );
                    setUnknownBarcodeTarget(null);
                    addProductToDraft(reactivatedProd, targetUnitId, {
                        incrementIfExists: true,
                        focusBuyPrice: true,
                    });
                    playScanSuccessBeep();
                    showScanNotice(
                        `"${reactivatedProd.name}" diaktifkan kembali & masuk ke daftar nota.`,
                    );
                }}
                onProductQuickCreated={(createdProd, targetUnitId) => {
                    setCatalogProducts((prev) => [createdProd, ...prev]);
                    setUnknownBarcodeTarget(null);
                    addProductToDraft(createdProd, targetUnitId || undefined, {
                        incrementIfExists: false,
                        focusBuyPrice: true,
                    });
                    playScanSuccessBeep();
                    showScanNotice(
                        `Produk baru "${createdProd.name}" dibuat & ditambahkan ke nota.`,
                    );
                }}
            />
        </AppShell>
    );
}
