import type { StockInDraftItem } from '@/Components/Inventory/StockInRowPricingConfirm';
import { BentoCard } from '@/Components/ui/BentoCard';
import { cn, csrfFetch, formatRupiah } from '@/lib/utils';
import type {
    AiConfigSummary,
    AiExtractedItem,
    AiExtractionResponse,
    ProductItem,
    UnitItem,
} from '@/types';
import {
    AlertTriangle,
    ArrowRight,
    Camera,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Plus,
    RotateCw,
    Sparkles,
    Upload,
    X,
    ZoomIn,
    ZoomOut,
} from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';

interface AiReceiptReviewWorkspaceProps {
    products: ProductItem[];
    categories: Array<{ id: number; name: string }>;
    units: UnitItem[];
    supplierId: string;
    aiConfig: AiConfigSummary;
    aliasesCount: number;
    onProductQuickCreated: (product: ProductItem) => void;
    onLoadToConfirm: (payload: {
        items: StockInDraftItem[];
        sourceFilePath: string;
        supplierInvoiceNo: string | null;
        invoiceDate: string | null;
        rawExtraction: Record<string, unknown>;
    }) => void;
}

interface ReviewRow extends AiExtractedItem {
    rowKey: string;
    selected_product_id: number | null;
    selected_product_unit_id: number | null;
}

export function AiReceiptReviewWorkspace({
    products,
    categories,
    units,
    supplierId,
    aiConfig,
    aliasesCount,
    onProductQuickCreated,
    onLoadToConfirm,
}: AiReceiptReviewWorkspaceProps) {
    const [demoMode, setDemoMode] = useState(!aiConfig.has_api_key);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [extraction, setExtraction] = useState<AiExtractionResponse | null>(null);
    const [rows, setRows] = useState<ReviewRow[]>([]);

    // Viewer Controls (Zoom & Rotate)
    const [zoom, setZoom] = useState(1);
    const [rotation, setRotation] = useState(0);
    const [mobileViewerCollapsed, setMobileViewerCollapsed] = useState(false);

    // Inline "+ Produk Baru Cepat" Modal
    const [quickRowKey, setQuickRowKey] = useState<string | null>(null);
    const [quickName, setQuickName] = useState('');
    const [quickBaseUnitId, setQuickBaseUnitId] = useState<number>(units[0]?.id ?? 1);
    const [quickBaseSellPrice, setQuickBaseSellPrice] = useState('');
    const [quickCategoryId, setQuickCategoryId] = useState<string>('');
    const [quickPackUnitId, setQuickPackUnitId] = useState<string>('');
    const [quickPackConv, setQuickPackConv] = useState('12');
    const [quickPackPrice, setQuickPackPrice] = useState('');
    const [quickSaving, setQuickSaving] = useState(false);
    const [batchCreating, setBatchCreating] = useState(false);
    const [quickError, setQuickError] = useState<string | null>(null);

    const handlePhotoSelected = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) {
            return;
        }

        setUploading(true);
        setError(null);

        try {
            const formData = new FormData();
            formData.append('photo', file);
            if (supplierId) {
                formData.append('supplier_id', supplierId);
            }
            formData.append('demo_mode', demoMode ? '1' : '0');

            const res = await csrfFetch('/stock-in/ai-extract', {
                method: 'POST',
                body: formData,
            });

            const json = (await res.json()) as AiExtractionResponse & {
                message?: string;
                errors?: { photo?: string[] };
            };

            if (!res.ok) {
                setError(
                    json.errors?.photo?.[0] ??
                        json.message ??
                        'Gagal mengekstrak foto nota.',
                );
                return;
            }

            setExtraction(json);
            setZoom(1);
            setRotation(0);
            setRows(
                json.items.map((item, idx) => ({
                    ...item,
                    rowKey: `ai-${idx}-${Date.now()}`,
                    selected_product_id: item.matched_product_id,
                    selected_product_unit_id: item.matched_product_unit_id,
                })),
            );
        } catch {
            setError('Gagal mengirim foto nota ke server.');
        } finally {
            setUploading(false);
            e.target.value = '';
        }
    };

    const updateRow = (rowKey: string, patch: Partial<ReviewRow>) => {
        setRows((prev) =>
            prev.map((r) => (r.rowKey === rowKey ? { ...r, ...patch } : r)),
        );
    };

    const handleRowProductChange = (rowKey: string, productId: number | null) => {
        const prod = products.find((p) => p.id === productId);
        const preferredUnit =
            prod?.units.find((u) => !u.is_base) ??
            prod?.units.find((u) => u.is_base) ??
            prod?.units[0];

        updateRow(rowKey, {
            selected_product_id: productId,
            selected_product_unit_id: preferredUnit?.id ?? null,
        });
    };

    const openQuickCreateModal = (row: ReviewRow) => {
        setQuickRowKey(row.rowKey);
        setQuickName(row.raw_ocr_text);
        setQuickCategoryId(categories[0]?.id ? String(categories[0].id) : '');
        const pcsUnit = units.find((u) => u.code === 'pcs') ?? units[0];
        setQuickBaseUnitId(pcsUnit?.id ?? 1);
        const suggestedUnit = units.find(
            (u) =>
                row.matched_unit_code &&
                u.code.toLowerCase() === row.matched_unit_code.toLowerCase() &&
                u.id !== pcsUnit?.id,
        );
        setQuickPackUnitId(suggestedUnit ? String(suggestedUnit.id) : '');
        setQuickPackConv('10');
        setQuickBaseSellPrice('2000');
        setQuickPackPrice(row.unit_buy_price || '');
        setQuickError(null);
    };

    const submitQuickProduct = async (e: FormEvent) => {
        e.preventDefault();
        if (!quickRowKey || quickSaving) {
            return;
        }
        setQuickSaving(true);
        setQuickError(null);

        try {
            const res = await csrfFetch('/stock-in/quick-product', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    name: quickName,
                    category_id: quickCategoryId ? Number(quickCategoryId) : null,
                    base_unit_id: quickBaseUnitId,
                    base_sell_price: quickBaseSellPrice,
                    packaging_unit_id: quickPackUnitId ? Number(quickPackUnitId) : null,
                    packaging_conversion: quickPackUnitId ? quickPackConv : null,
                    packaging_sell_price: quickPackUnitId ? quickPackPrice || '0' : null,
                }),
            });

            const json = (await res.json()) as {
                product?: ProductItem;
                message?: string;
            };

            if (!res.ok || !json.product) {
                setQuickError(json.message ?? 'Gagal membuat produk cepat.');
                return;
            }

            const created = json.product;
            onProductQuickCreated(created);

            const preferredUnit =
                created.units.find((u) => !u.is_base) ??
                created.units.find((u) => u.is_base) ??
                created.units[0];

            updateRow(quickRowKey, {
                selected_product_id: created.id,
                selected_product_unit_id: preferredUnit?.id ?? null,
                match_status: 'high_confidence',
                confidence_score: 1,
            });
            setQuickRowKey(null);
        } catch {
            setQuickError('Terjadi kesalahan jaringan.');
        } finally {
            setQuickSaving(false);
        }
    };

    const greenCount = rows.filter(
        (r) => r.match_status === 'exact_alias' || r.match_status === 'high_confidence',
    ).length;
    const yellowCount = rows.filter((r) => r.match_status === 'needs_review').length;
    const blueCount = rows.filter((r) => r.match_status === 'new_product').length;

    const invalidQtyCount = rows.filter(
        (r) => !(Number(r.qty_input) > 0) || !Number.isFinite(Number(r.qty_input)),
    ).length;

    const handleContinueToPricing = async () => {
        if (!extraction || batchCreating) {
            return;
        }
        if (invalidQtyCount > 0) {
            setError(
                'Terdapat baris dengan Qty tidak terbaca (0). Mohon isi jumlah Qty > 0 sesuai nota kertas sebelum melanjutkan.',
            );
            return;
        }

        setBatchCreating(true);
        setError(null);

        try {
            let currentCatalog = [...products];
            let currentRows = [...rows];

            // Auto-create any unmatched rows as new catalog products automatically!
            const unmatched = currentRows.filter(
                (r) => !r.selected_product_id && r.raw_ocr_text.trim() !== '',
            );

            if (unmatched.length > 0) {
                const res = await csrfFetch('/stock-in/quick-products-batch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        items: unmatched.map((r) => ({
                            name: r.raw_ocr_text.trim(),
                            unit_code: r.matched_unit_code ?? r.raw_unit ?? 'pcs',
                            conversion_factor: 1,
                            unit_buy_price: Number(r.unit_buy_price) || 0,
                        })),
                    }),
                });

                const json = (await res.json()) as {
                    products?: ProductItem[];
                    message?: string;
                };

                if (!res.ok || !json.products) {
                    setError(json.message ?? 'Gagal membuat produk baru otomatis dari hasil AI.');
                    return;
                }

                for (const created of json.products) {
                    if (!currentCatalog.some((p) => p.id === created.id)) {
                        currentCatalog = [created, ...currentCatalog];
                        onProductQuickCreated(created);
                    }
                }

                currentRows = currentRows.map((r) => {
                    if (r.selected_product_id) {
                        return r;
                    }
                    const found = currentCatalog.find(
                        (p) => p.name.trim().toLowerCase() === r.raw_ocr_text.trim().toLowerCase(),
                    );
                    if (!found) {
                        return r;
                    }
                    const unitChoice =
                        found.units.find((u) => !u.is_base) ??
                        found.units.find((u) => u.is_base) ??
                        found.units[0];
                    return {
                        ...r,
                        selected_product_id: found.id,
                        selected_product_unit_id: unitChoice?.id ?? null,
                        match_status: 'high_confidence',
                    };
                });
                setRows(currentRows);
            }

            const draftItems: StockInDraftItem[] = [];
            for (const row of currentRows) {
                if (!row.selected_product_id) {
                    continue;
                }
                const prod = currentCatalog.find((p) => p.id === row.selected_product_id);
                const selectedUnit =
                    (row.selected_product_unit_id
                        ? prod?.units.find((u) => u.id === row.selected_product_unit_id)
                        : undefined) ??
                    prod?.units.find((u) => !u.is_base) ??
                    prod?.units.find((u) => u.is_base) ??
                    prod?.units[0];
                const baseUnit = prod?.units.find((u) => u.is_base) ?? prod?.units[0];

                if (!prod || !selectedUnit || !baseUnit) {
                    continue;
                }

                draftItems.push({
                    localKey: `ai-draft-${row.rowKey}`,
                    product_id: prod.id,
                    product_unit_id: selectedUnit.id ?? 0,
                    raw_ocr_text: row.raw_ocr_text,
                    raw_unit_hint: row.raw_unit,
                    ai_confidence: row.confidence_score,
                    qty_input: row.qty_input,
                    conversion_factor: selectedUnit.is_base
                        ? '1'
                        : String(Number(selectedUnit.conversion_factor)),
                    save_conversion_as_default: false,
                    unit_buy_price: row.unit_buy_price,
                    line_discount: row.line_discount || '0',
                    confirmed_base_sell_price: String(Number(baseUnit.sell_price)),
                    confirmed_packaging_sell_price: String(Number(selectedUnit.sell_price)),
                });
            }

            if (draftItems.length > 0) {
                onLoadToConfirm({
                    items: draftItems,
                    sourceFilePath: extraction.archived_webp_path,
                    supplierInvoiceNo: extraction.supplier_invoice_no,
                    invoiceDate: extraction.invoice_date,
                    rawExtraction: extraction.raw_extraction,
                });
            }
        } finally {
            setBatchCreating(false);
        }
    };

    return (
        <div className="space-y-4">
            {/* Signature Frosted Ice-Blue AI Capture Card */}
            <BentoCard className="overflow-hidden p-5 sm:p-6">
                <div className="frosted-ai-bar rounded-2xl border border-blue-200/60 p-4 dark:border-blue-500/25">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="space-y-1">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-950 dark:text-blue-200">
                                <Sparkles className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                                <span>Vision AI Pembaca Nota Supplier</span>
                            </span>
                            <p className="text-xs text-blue-950/75 dark:text-blue-200/80">
                                Model aktif:{' '}
                                <code className="rounded bg-card/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                                    {aiConfig.model}
                                </code>{' '}
                                · Memori singkatan tersimpan:{' '}
                                <strong className="tabular-nums">{aliasesCount} alias</strong>
                            </p>
                        </div>

                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-blue-300/60 bg-card/90 px-3.5 py-2 text-xs font-medium text-foreground shadow-2xs">
                            <input
                                type="checkbox"
                                checked={demoMode}
                                onChange={(e) => setDemoMode(e.target.checked)}
                                className="h-4 w-4 accent-primary"
                            />
                            <span>Mode Simulasi Demo (tanpa API Key)</span>
                        </label>
                    </div>

                    {/* Dual Mobile Camera + Desktop Upload Buttons */}
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="flex min-h-[52px] cursor-pointer items-center justify-center gap-2.5 rounded-2xl bg-nav-active px-5 py-3 text-sm font-medium text-nav-active-foreground shadow-sm transition-opacity hover:opacity-90">
                            <Camera className="h-4 w-4" />
                            <span>
                                {uploading
                                    ? 'Mengekstrak Nota...'
                                    : 'Foto Nota Pakai Kamera HP'}
                            </span>
                            <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                disabled={uploading}
                                onChange={handlePhotoSelected}
                                className="hidden"
                            />
                        </label>

                        <label className="flex min-h-[52px] cursor-pointer items-center justify-center gap-2.5 rounded-2xl border border-border bg-card px-5 py-3 text-sm font-medium text-foreground shadow-2xs transition-colors hover:bg-surface-subtle">
                            <Upload className="h-4 w-4 text-primary" />
                            <span>
                                {uploading ? 'Memproses...' : 'Upload Gambar Nota (.jpg/.png)'}
                            </span>
                            <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                disabled={uploading}
                                onChange={handlePhotoSelected}
                                className="hidden"
                            />
                        </label>
                    </div>
                </div>

                {error && (
                    <p className="mt-3 text-xs font-medium text-rose-600 dark:text-rose-400">
                        {error}
                    </p>
                )}
            </BentoCard>

            {/* Split-Screen Interactive Review Workspace */}
            {extraction && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                    {/* LEFT: Zoomable & Rotatable Photo Viewer (42% -> 5 cols) */}
                    <BentoCard className="flex flex-col p-4 lg:col-span-5">
                        <div className="mb-3 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <h3 className="text-sm font-semibold text-foreground">
                                    Foto Nota Asli
                                </h3>
                                <span className="rounded-full bg-surface-subtle px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                                    {extraction.engine}
                                </span>
                            </div>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => setZoom((z) => Math.max(0.75, z - 0.25))}
                                    aria-label="Perkecil foto"
                                    className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-foreground hover:bg-surface-subtle"
                                >
                                    <ZoomOut className="h-3.5 w-3.5" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))}
                                    aria-label="Perbesar foto"
                                    className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-foreground hover:bg-surface-subtle"
                                >
                                    <ZoomIn className="h-3.5 w-3.5" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setRotation((r) => (r + 90) % 360)}
                                    aria-label="Putar foto 90 derajat"
                                    className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-foreground hover:bg-surface-subtle"
                                >
                                    <RotateCw className="h-3.5 w-3.5" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setMobileViewerCollapsed((c) => !c)}
                                    aria-label="Lipat foto"
                                    className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-foreground lg:hidden"
                                >
                                    {mobileViewerCollapsed ? (
                                        <ChevronDown className="h-4 w-4" />
                                    ) : (
                                        <ChevronUp className="h-4 w-4" />
                                    )}
                                </button>
                            </div>
                        </div>

                        {!mobileViewerCollapsed && (
                            <div className="flex max-h-[520px] min-h-[240px] flex-1 items-center justify-center overflow-auto rounded-2xl border border-border bg-surface-subtle p-2">
                                <img
                                    src={extraction.image_url}
                                    alt="Foto nota supplier"
                                    style={{
                                        transform: `scale(${zoom}) rotate(${rotation}deg)`,
                                        transformOrigin: 'center center',
                                    }}
                                    className="max-h-[480px] rounded-xl object-contain transition-transform duration-200"
                                />
                            </div>
                        )}
                    </BentoCard>

                    {/* RIGHT: Color-Coded AI Review Rows (58% -> 7 cols) */}
                    <BentoCard className="p-4 sm:p-5 lg:col-span-7">
                        <div className="mb-4 flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                                <h3 className="text-base font-semibold text-foreground">
                                    Review Hasil Bacaan AI ({rows.length} Baris)
                                </h3>
                                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                                    <span className="rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                                        Cocok / Alias: {greenCount}
                                    </span>
                                    <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-amber-800 dark:text-amber-300">
                                        Perlu Review: {yellowCount}
                                    </span>
                                    <span className="rounded-full bg-sky-500/12 px-2.5 py-0.5 text-sky-700 dark:text-sky-300">
                                        Produk Baru: {blueCount}
                                    </span>
                                </div>
                            </div>

                            <button
                                type="button"
                                disabled={rows.length === 0 || batchCreating}
                                onClick={() => void handleContinueToPricing()}
                                className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-nav-active px-5 text-xs font-medium text-nav-active-foreground shadow-sm hover:opacity-90 disabled:opacity-40"
                            >
                                <span>
                                    {batchCreating
                                        ? 'Membuat Produk Baru Otomatis...'
                                        : `Buat Produk Baru Otomatis & Lanjut (${rows.length})`}
                                </span>
                                <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                        </div>

                        <div className="space-y-3">
                            {rows.map((row) => {
                                const selectedProd = products.find(
                                    (p) => p.id === row.selected_product_id,
                                );

                                const badgeClass =
                                    row.match_status === 'exact_alias' ||
                                    row.match_status === 'high_confidence'
                                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                                        : row.match_status === 'needs_review'
                                          ? 'border-amber-500/35 bg-amber-500/12 text-amber-900 dark:text-amber-200'
                                          : 'border-sky-500/35 bg-sky-500/12 text-sky-900 dark:text-sky-200';

                                const badgeLabel =
                                    row.match_status === 'exact_alias'
                                        ? 'Alias 100%'
                                        : row.match_status === 'high_confidence'
                                          ? `Cocok ${Math.round(row.confidence_score * 100)}%`
                                          : row.match_status === 'needs_review'
                                            ? `Ragu ${Math.round(row.confidence_score * 100)}%`
                                            : 'Produk Baru';

                                return (
                                    <div
                                        key={row.rowKey}
                                        className="rounded-2xl border border-border bg-surface-subtle/50 p-3.5"
                                    >
                                        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span
                                                    className={cn(
                                                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                                                        badgeClass,
                                                    )}
                                                >
                                                    {row.match_status === 'exact_alias' ||
                                                    row.match_status === 'high_confidence' ? (
                                                        <CheckCircle2 className="h-3 w-3" />
                                                    ) : (
                                                        <AlertTriangle className="h-3 w-3" />
                                                    )}
                                                    <span>{badgeLabel}</span>
                                                </span>
                                                <span className="font-mono text-xs font-semibold text-foreground">
                                                    &ldquo;{row.raw_ocr_text}&rdquo;
                                                </span>
                                            </div>

                                            <div className="flex items-center gap-1.5">
                                                <input
                                                    type="number"
                                                    min="0.01"
                                                    step="any"
                                                    value={row.qty_input}
                                                    onChange={(e) =>
                                                        updateRow(row.rowKey, {
                                                            qty_input: e.target.value,
                                                        })
                                                    }
                                                    aria-label="Kuantitas nota"
                                                    className={cn(
                                                        'h-8 w-20 rounded-lg border px-2 text-right font-mono text-xs font-bold tabular-nums',
                                                        !(Number(row.qty_input) > 0)
                                                            ? 'border-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                                            : 'border-border bg-card text-foreground',
                                                    )}
                                                />
                                                <span className="text-xs font-semibold tabular-nums text-foreground">
                                                    {row.raw_unit ?? ''} @{' '}
                                                    {formatRupiah(Number(row.unit_buy_price))}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Product Mapping Picker + Quick Create Button */}
                                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                                            <div className="sm:col-span-6">
                                                <select
                                                    value={row.selected_product_id ?? ''}
                                                    onChange={(e) =>
                                                        handleRowProductChange(
                                                            row.rowKey,
                                                            e.target.value
                                                                ? Number(e.target.value)
                                                                : null,
                                                        )
                                                    }
                                                    className="h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground outline-none focus:border-primary"
                                                >
                                                    <option value="">
                                                        -- Pilih Produk Katalog --
                                                    </option>
                                                    {products.map((p) => (
                                                        <option key={p.id} value={p.id}>
                                                            {p.name} ({p.sku})
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>

                                            <div className="sm:col-span-3">
                                                <select
                                                    disabled={!selectedProd}
                                                    value={row.selected_product_unit_id ?? ''}
                                                    onChange={(e) =>
                                                        updateRow(row.rowKey, {
                                                            selected_product_unit_id: Number(
                                                                e.target.value,
                                                            ),
                                                        })
                                                    }
                                                    className="h-10 w-full rounded-xl border border-border bg-card px-2.5 text-xs font-medium text-foreground disabled:opacity-50"
                                                >
                                                    {selectedProd ? (
                                                        selectedProd.units.map((u) => (
                                                            <option key={u.id} value={u.id}>
                                                                {u.unit_code}
                                                                {!u.is_base
                                                                    ? ` (${Number(u.conversion_factor)})`
                                                                    : ''}
                                                            </option>
                                                        ))
                                                    ) : (
                                                        <option value="">Satuan</option>
                                                    )}
                                                </select>
                                            </div>

                                            <div className="sm:col-span-3">
                                                <button
                                                    type="button"
                                                    onClick={() => openQuickCreateModal(row)}
                                                    className="inline-flex h-10 w-full items-center justify-center gap-1 rounded-xl border border-sky-500/35 bg-sky-500/10 px-2.5 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-500/20 dark:text-sky-300"
                                                >
                                                    <Plus className="h-3.5 w-3.5" />
                                                    <span>Produk Baru</span>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </BentoCard>
                </div>
            )}

            {/* Inline Quick-Create Product Modal for Blue "Produk Baru" Rows */}
            {quickRowKey && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
                    <div className="bento-card w-full max-w-md p-6">
                        <div className="mb-4 flex items-center justify-between">
                            <h3 className="text-base font-semibold text-foreground">
                                + Produk Baru Cepat dari Nota AI
                            </h3>
                            <button
                                type="button"
                                onClick={() => setQuickRowKey(null)}
                                className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground hover:bg-surface-subtle"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <form onSubmit={submitQuickProduct} className="space-y-3">
                            <div>
                                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                    Nama Produk
                                </label>
                                <input
                                    type="text"
                                    required
                                    value={quickName}
                                    onChange={(e) => setQuickName(e.target.value)}
                                    className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm outline-none focus:border-primary focus:bg-card"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-2.5">
                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Satuan Dasar
                                    </label>
                                    <select
                                        value={quickBaseUnitId}
                                        onChange={(e) => setQuickBaseUnitId(Number(e.target.value))}
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-2.5 text-sm"
                                    >
                                        {units.map((u) => (
                                            <option key={u.id} value={u.id}>
                                                {u.code} ({u.name})
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Harga Jual Dasar (Rp)
                                    </label>
                                    <input
                                        type="number"
                                        required
                                        min="0"
                                        value={quickBaseSellPrice}
                                        onChange={(e) => setQuickBaseSellPrice(e.target.value)}
                                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-sm font-semibold tabular-nums"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 rounded-xl border border-border bg-surface-subtle/50 p-3">
                                <div>
                                    <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                                        Kemasan Beli
                                    </label>
                                    <select
                                        value={quickPackUnitId}
                                        onChange={(e) => setQuickPackUnitId(e.target.value)}
                                        className="h-9 w-full rounded-lg border border-border bg-card px-2 text-xs"
                                    >
                                        <option value="">Tidak ada</option>
                                        {units
                                            .filter((u) => u.id !== quickBaseUnitId)
                                            .map((u) => (
                                                <option key={u.id} value={u.id}>
                                                    {u.code}
                                                </option>
                                            ))}
                                    </select>
                                </div>
                                <div>
                                    <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                                        Isi Kemasan
                                    </label>
                                    <input
                                        type="number"
                                        step="any"
                                        disabled={!quickPackUnitId}
                                        value={quickPackConv}
                                        onChange={(e) => setQuickPackConv(e.target.value)}
                                        className="h-9 w-full rounded-lg border border-border bg-card px-2 text-xs tabular-nums disabled:opacity-50"
                                    />
                                </div>
                                <div>
                                    <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                                        Jual Kemasan
                                    </label>
                                    <input
                                        type="number"
                                        disabled={!quickPackUnitId}
                                        value={quickPackPrice}
                                        onChange={(e) => setQuickPackPrice(e.target.value)}
                                        className="h-9 w-full rounded-lg border border-border bg-card px-2 text-xs tabular-nums disabled:opacity-50"
                                    />
                                </div>
                            </div>

                            {quickError && (
                                <p className="text-xs font-medium text-rose-600">{quickError}</p>
                            )}

                            <div className="flex justify-end gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setQuickRowKey(null)}
                                    className="h-10 rounded-full border border-border px-4 text-xs font-medium text-foreground"
                                >
                                    Batal
                                </button>
                                <button
                                    type="submit"
                                    disabled={quickSaving}
                                    className="h-10 rounded-full bg-nav-active px-5 text-xs font-medium text-nav-active-foreground"
                                >
                                    {quickSaving ? 'Menyimpan...' : 'Simpan & Petakan'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
