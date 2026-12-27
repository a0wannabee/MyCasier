import { cn, formatCost, formatQty, formatRupiah } from '@/lib/utils';
import type { ProductItem } from '@/types';
import { AlertTriangle, Check, Package, Trash2 } from 'lucide-react';

export interface StockInDraftItem {
    localKey: string;
    product_id: number;
    product_unit_id: number;
    raw_ocr_text?: string | null;
    raw_unit_hint?: string | null;
    ai_confidence?: number | null;
    qty_input: string;
    conversion_factor: string;
    save_conversion_as_default: boolean;
    unit_buy_price: string;
    line_discount: string;
    confirmed_base_sell_price: string;
    confirmed_packaging_sell_price: string;
}

interface StockInRowPricingConfirmProps {
    item: StockInDraftItem;
    product: ProductItem;
    index: number;
    flashing?: boolean;
    previousBaseBuyCost?: number | null;
    onChange: (patch: Partial<StockInDraftItem>) => void;
    onRemove: () => void;
    errorMessage?: string;
}

function roundUpToStep(value: number, step: number): number {
    if (!Number.isFinite(value) || value <= 0) {
        return 0;
    }
    return Math.ceil(value / step) * step;
}

export function StockInRowPricingConfirm({
    item,
    product,
    index,
    flashing = false,
    previousBaseBuyCost = null,
    onChange,
    onRemove,
    errorMessage,
}: StockInRowPricingConfirmProps) {
    const selectedUnit =
        product.units.find((u) => u.id === item.product_unit_id) ??
        product.units.find((u) => u.is_base) ??
        product.units[0];

    const baseUnit = product.units.find((u) => u.is_base) ?? product.units[0];
    const baseCode = product.base_unit?.code ?? baseUnit?.unit_code ?? 'pcs';

    const qty = Number(item.qty_input) || 0;
    const conv = selectedUnit?.is_base ? 1 : Number(item.conversion_factor) || 0;
    const buyPrice = Number(item.unit_buy_price) || 0;
    const discount = Number(item.line_discount) || 0;

    const subtotal = Math.max(0, qty * buyPrice - discount);
    const baseQtyAdded = qty * conv;
    const netBaseBuyCost = baseQtyAdded > 0 ? subtotal / baseQtyAdded : 0;

    const rawLastBaseBuy =
        previousBaseBuyCost && previousBaseBuyCost > 0
            ? previousBaseBuyCost
            : product.last_buy_cost
              ? Number(product.last_buy_cost)
              : 0;
    const prevUnitBuyPrice =
        rawLastBaseBuy > 0 && conv > 0 ? Math.round(rawLastBaseBuy * conv) : 0;

    const prevBaseSellPrice = Number(baseUnit?.sell_price ?? 0);
    const confirmedSell = Number(item.confirmed_base_sell_price) || 0;
    const isSellPriceChanged = Math.abs(confirmedSell - prevBaseSellPrice) >= 0.01;
    const isSellingBelowCost = netBaseBuyCost > 0 && confirmedSell < netBaseBuyCost;

    const marginPct =
        confirmedSell > 0 && netBaseBuyCost > 0
            ? ((confirmedSell - netBaseBuyCost) / confirmedSell) * 100
            : null;

    const savedUnitConv = Number(selectedUnit?.conversion_factor ?? 1);
    const isPackagingUnit = Boolean(selectedUnit && !selectedUnit.is_base);
    const isConversionDifferent =
        isPackagingUnit && conv > 0 && Math.abs(conv - savedUnitConv) > 0.0001;
    const needsPackagingPriceReconfirm =
        isConversionDifferent && item.save_conversion_as_default;

    // Smart warung rounding suggestions (nearest Rp 500 & +12% margin rounded Rp 500)
    const suggestRounded500 = roundUpToStep(netBaseBuyCost * 1.05, 500);
    const suggestMargin12 = roundUpToStep(netBaseBuyCost / 0.88, 500);

    const handleUnitChange = (newProductUnitId: number) => {
        const nextUnit = product.units.find((u) => u.id === newProductUnitId);
        if (!nextUnit) {
            return;
        }
        onChange({
            product_unit_id: newProductUnitId,
            conversion_factor: nextUnit.is_base
                ? '1'
                : String(Number(nextUnit.conversion_factor)),
            save_conversion_as_default: false,
            confirmed_packaging_sell_price: String(Number(nextUnit.sell_price)),
        });
    };

    return (
        <div
            className={cn(
                'rounded-2xl border bg-card p-4 shadow-2xs transition-all duration-300',
                flashing
                    ? 'border-emerald-500 bg-emerald-500/10 ring-2 ring-emerald-400/50'
                    : 'border-border',
            )}
        >
            {/* Row Header */}
            <div className="mb-3 flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-surface-subtle font-mono text-xs font-semibold text-muted-foreground">
                        #{index + 1}
                    </span>
                    <div>
                        <h4 className="text-sm font-semibold text-foreground">
                            {product.name}
                        </h4>
                        <p className="font-mono text-[11px] text-muted-foreground">
                            {product.sku} · Stok saat ini:{' '}
                            {formatQty(Number(product.stock_qty), baseCode)}
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={onRemove}
                    aria-label="Hapus baris barang"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600"
                >
                    <Trash2 className="h-4 w-4" />
                </button>
            </div>

            {/* Line 1: Unit, Packaging Isi Confirmation, Qty, Buy Price, Discount */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-12">
                <div className="col-span-1 sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Satuan Nota
                    </label>
                    <select
                        value={item.product_unit_id}
                        onChange={(e) => handleUnitChange(Number(e.target.value))}
                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-2.5 text-xs font-semibold text-foreground outline-none focus:border-primary"
                    >
                        {product.units.map((u) => (
                            <option key={u.id} value={u.id}>
                                {u.unit_code}
                                {!u.is_base ? ` (${Number(u.conversion_factor)})` : ''}
                            </option>
                        ))}
                    </select>
                </div>

                <div className="col-span-1 sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Isi ({baseCode})
                    </label>
                    <input
                        type="number"
                        step="any"
                        min="0.0001"
                        required
                        disabled={!isPackagingUnit}
                        value={isPackagingUnit ? item.conversion_factor : '1'}
                        onChange={(e) => onChange({ conversion_factor: e.target.value })}
                        className={cn(
                            'h-10 w-full rounded-xl border px-2.5 text-xs font-semibold tabular-nums outline-none disabled:opacity-60',
                            isConversionDifferent
                                ? 'border-amber-400 bg-amber-500/10 text-foreground'
                                : 'border-border bg-surface-subtle text-foreground focus:border-primary',
                        )}
                    />
                </div>

                <div className="col-span-1 sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Qty ({selectedUnit?.unit_code ?? baseCode})
                    </label>
                    <input
                        type="number"
                        step="any"
                        min="0.0001"
                        required
                        value={item.qty_input}
                        onChange={(e) => onChange({ qty_input: e.target.value })}
                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-2.5 text-xs font-semibold tabular-nums outline-none focus:border-primary focus:bg-card"
                    />
                </div>

                <div className="col-span-1 sm:col-span-3">
                    <div className="mb-1 flex items-center justify-between gap-1">
                        <label className="block text-[11px] font-medium text-muted-foreground">
                            Harga Beli / {selectedUnit?.unit_code ?? baseCode} (Rp)
                        </label>
                        {prevUnitBuyPrice > 0 && item.unit_buy_price === '' && (
                            <button
                                type="button"
                                onClick={() => onChange({ unit_buy_price: String(prevUnitBuyPrice) })}
                                className="text-[10px] font-semibold text-primary hover:underline"
                            >
                                Pakai {formatRupiah(prevUnitBuyPrice)}
                            </button>
                        )}
                    </div>
                    <input
                        type="number"
                        step="any"
                        min="0"
                        required
                        data-buy-price-input={item.localKey}
                        value={item.unit_buy_price}
                        onChange={(e) => onChange({ unit_buy_price: e.target.value })}
                        placeholder={
                            prevUnitBuyPrice > 0
                                ? ` Sebelumnya: ${prevUnitBuyPrice}`
                                : 'Masukkan harga beli...'
                        }
                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-2.5 text-xs font-semibold tabular-nums outline-none focus:border-primary focus:bg-card"
                    />
                </div>

                <div className="col-span-1 sm:col-span-1">
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Diskon
                    </label>
                    <input
                        type="number"
                        step="any"
                        min="0"
                        value={item.line_discount}
                        onChange={(e) => onChange({ line_discount: e.target.value })}
                        className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-2 text-xs tabular-nums outline-none focus:border-primary"
                    />
                </div>

                <div className="col-span-1 flex flex-col justify-end sm:col-span-2">
                    <p className="text-[11px] text-muted-foreground">Masuk Stok</p>
                    <p className="text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                        +{formatQty(baseQtyAdded, baseCode)}
                    </p>
                    <p className="text-[11px] font-medium tabular-nums text-foreground">
                        {formatRupiah(subtotal)}
                    </p>
                </div>
            </div>

            {/* Guardrail Box: Packaging Conversion Changed (save_conversion_as_default = FALSE by default) */}
            {isConversionDifferent && (
                <div className="mt-3 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3">
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-amber-950 dark:text-amber-200">
                            <input
                                type="checkbox"
                                checked={item.save_conversion_as_default}
                                onChange={(e) =>
                                    onChange({
                                        save_conversion_as_default: e.target.checked,
                                        confirmed_packaging_sell_price:
                                            e.target.checked && confirmedSell > 0
                                                ? String(roundUpToStep(conv * confirmedSell * 0.96, 500))
                                                : item.confirmed_packaging_sell_price,
                                    })
                                }
                                className="h-4 w-4 accent-amber-600"
                            />
                            <Package className="h-3.5 w-3.5 shrink-0" />
                            <span>
                                Isi {selectedUnit?.unit_code} berubah ({savedUnitConv} → {conv}{' '}
                                {baseCode}). Jadikan standar baru produk ini?
                            </span>
                        </label>
                    </div>

                    {needsPackagingPriceReconfirm && (
                        <div className="mt-2.5 flex flex-col gap-2 border-t border-amber-400/30 pt-2.5 sm:flex-row sm:items-center">
                            <span className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                                Wajib konfirmasi ulang Harga Jual 1 {selectedUnit?.unit_code} (isi{' '}
                                {conv} {baseCode}):
                            </span>
                            <input
                                type="number"
                                step="any"
                                min="0"
                                required
                                value={item.confirmed_packaging_sell_price}
                                onChange={(e) =>
                                    onChange({ confirmed_packaging_sell_price: e.target.value })
                                }
                                placeholder="Harga jual kemasan baru..."
                                className="h-9 w-full rounded-xl border border-amber-500/60 bg-card px-3 text-xs font-semibold tabular-nums text-foreground outline-none sm:w-44"
                            />
                            <span className="text-[11px] text-amber-900/80 dark:text-amber-300/80">
                                Lama ({savedUnitConv} {baseCode}):{' '}
                                {formatRupiah(Number(selectedUnit?.sell_price ?? 0))}
                            </span>
                        </div>
                    )}
                </div>
            )}

            {/* Line 2: Live Unit Buy Cost -> Selling Price Confirmation Panel */}
            <div className="mt-3 flex flex-col gap-3 rounded-xl bg-surface-subtle/80 p-3 md:flex-row md:items-center md:justify-between">
                <div className="space-y-0.5">
                    <p className="text-[11px] font-medium text-muted-foreground">
                        Modal Satuan Nota Ini (per 1 {baseCode})
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold tabular-nums text-foreground">
                            {formatCost(netBaseBuyCost)}
                        </span>
                        {marginPct !== null && (
                            <span
                                className={cn(
                                    'rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                                    marginPct < 0
                                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                        : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
                                )}
                            >
                                Margin {marginPct.toFixed(1)}%
                            </span>
                        )}
                    </div>
                </div>

                {/* Selling Price Confirmation Controls */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {prevBaseSellPrice > 0 && (
                            <button
                                type="button"
                                onClick={() =>
                                    onChange({
                                        confirmed_base_sell_price: String(prevBaseSellPrice),
                                    })
                                }
                                className={cn(
                                    'inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium tabular-nums transition-colors',
                                    !isSellPriceChanged
                                        ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                        : 'border-border bg-card text-muted-foreground hover:text-foreground',
                                )}
                            >
                                {!isSellPriceChanged && <Check className="h-3 w-3" />}
                                <span>Tetap {formatRupiah(prevBaseSellPrice)}</span>
                            </button>
                        )}

                        {suggestRounded500 > 0 && suggestRounded500 !== prevBaseSellPrice && (
                            <button
                                type="button"
                                onClick={() =>
                                    onChange({
                                        confirmed_base_sell_price: String(suggestRounded500),
                                    })
                                }
                                className="h-8 rounded-full border border-border bg-card px-2.5 text-[11px] font-medium tabular-nums text-primary hover:bg-primary/8"
                            >
                                Saran {formatRupiah(suggestRounded500)}
                            </button>
                        )}

                        {suggestMargin12 > suggestRounded500 && (
                            <button
                                type="button"
                                onClick={() =>
                                    onChange({
                                        confirmed_base_sell_price: String(suggestMargin12),
                                    })
                                }
                                className="h-8 rounded-full border border-border bg-card px-2.5 text-[11px] font-medium tabular-nums text-primary hover:bg-primary/8"
                            >
                                Margin ~12% ({formatRupiah(suggestMargin12)})
                            </button>
                        )}
                    </div>

                    <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-medium text-muted-foreground">
                            Jual/{baseCode}:
                        </span>
                        <input
                            type="number"
                            step="any"
                            min="0"
                            required
                            value={item.confirmed_base_sell_price}
                            onChange={(e) =>
                                onChange({ confirmed_base_sell_price: e.target.value })
                            }
                            className={cn(
                                'h-9 w-32 rounded-xl border px-2.5 text-sm font-semibold tabular-nums outline-none',
                                isSellingBelowCost
                                    ? 'border-amber-500 bg-amber-500/10 text-foreground'
                                    : isSellPriceChanged
                                      ? 'border-blue-500 bg-card text-primary'
                                      : 'border-border bg-card text-foreground',
                            )}
                        />
                    </div>
                </div>
            </div>

            {isSellingBelowCost && (
                <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                        Peringatan: Harga jual ({formatRupiah(confirmedSell)}) lebih rendah dari
                        modal satuan nota ({formatCost(netBaseBuyCost)}). Tetap bisa disimpan jika
                        memang disengaja.
                    </span>
                </p>
            )}

            {errorMessage && (
                <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {errorMessage}
                </p>
            )}
        </div>
    );
}
