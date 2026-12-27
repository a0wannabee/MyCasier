import { cn, formatQty, formatRupiah } from '@/lib/utils';
import {
    getCartLineTotal,
    getEffectiveUnitPrice,
    type CartItem,
} from '@/stores/useCartStore';
import type { ProductItem } from '@/types';
import { Calculator, Minus, Plus, Scale, Trash2 } from 'lucide-react';
import { useState } from 'react';

interface PosCartItemProps {
    item: CartItem;
    product?: ProductItem;
    isMemberCustomer: boolean;
    selected: boolean;
    flashing?: boolean;
    onSelect: () => void;
    onStepQty: (delta: number) => void;
    onSetQty: (qty: number) => void;
    onSwitchUnit: (newProductUnitId: number) => void;
    onApplyRupiah: (targetRupiah: number) => void;
    onRemove: () => void;
}

const QUICK_RUPIAH_CHIPS = [5000, 10000, 15000, 20000];

export function PosCartItem({
    item,
    product,
    isMemberCustomer,
    selected,
    flashing = false,
    onSelect,
    onStepQty,
    onSetQty,
    onSwitchUnit,
    onApplyRupiah,
    onRemove,
}: PosCartItemProps) {
    const [showRpCalc, setShowRpCalc] = useState(false);
    const [rpInput, setRpInput] = useState('');

    const effectivePrice = getEffectiveUnitPrice(item, isMemberCustomer);
    const isUsingMemberPrice = isMemberCustomer && item.memberPrice !== null;
    const lineTotal = getCartLineTotal(item, isMemberCustomer);
    const units = product?.units ?? [];
    const baseNeeded = item.qty * item.conversionFactor;
    const isOverStock =
        !item.allowNegativeStock && baseNeeded > item.availableBaseStock + 0.00001;

    const handleApplyCustomRp = () => {
        const parsed = Number(rpInput.replace(/[^\d]/g, ''));
        if (parsed > 0) {
            onApplyRupiah(parsed);
            setRpInput('');
            setShowRpCalc(false);
        }
    };

    return (
        <div
            onClick={onSelect}
            className={cn(
                'rounded-2xl border p-3 transition-all duration-300',
                flashing
                    ? 'border-emerald-500 bg-emerald-500/14 ring-2 ring-emerald-400/50'
                    : selected
                      ? 'border-primary/45 bg-primary/[0.04] ring-1 ring-primary/20'
                      : 'border-border bg-surface-subtle/60 hover:bg-surface-subtle',
                isOverStock && 'border-rose-500/40 bg-rose-500/[0.04]',
            )}
        >
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-semibold text-foreground">
                        {item.productName}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="tabular-nums">
                            {formatRupiah(effectivePrice)} / {item.unitCode}
                        </span>
                        {isUsingMemberPrice && (
                            <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                Harga Member
                            </span>
                        )}
                        {item.conversionFactor !== 1 && (
                            <span className="text-[11px] opacity-80">
                                (1 {item.unitCode} = {item.conversionFactor} dasar)
                            </span>
                        )}
                    </div>
                </div>

                <div className="flex items-center gap-1.5">
                    <span className="font-mono text-sm font-bold tabular-nums text-foreground">
                        {formatRupiah(lineTotal)}
                    </span>
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onRemove();
                        }}
                        aria-label={`Hapus ${item.productName}`}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-rose-500/12 hover:text-rose-600"
                    >
                        <Trash2 className="h-3.5 w-3.5" />
                    </button>
                </div>
            </div>

            {/* Multi-Unit Pill Switcher */}
            {units.length > 1 && (
                <div className="mt-2 flex flex-wrap items-center gap-1">
                    {units.map((u) => {
                        if (!u.id) return null;
                        const active = u.id === item.productUnitId;
                        return (
                            <button
                                key={u.id}
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onSwitchUnit(u.id!);
                                }}
                                className={cn(
                                    'rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                                    active
                                        ? 'bg-nav-active text-nav-active-foreground shadow-xs'
                                        : 'border border-border bg-card text-muted-foreground hover:text-foreground',
                                )}
                            >
                                {u.unit_code} • {formatRupiah(Number(u.sell_price))}
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Quantity Stepper + Reverse Rp->Kg Calculator */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onStepQty(item.allowDecimal ? -0.25 : -1);
                        }}
                        aria-label="Kurangi jumlah"
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-card text-foreground transition-colors hover:bg-surface-subtle active:scale-95"
                    >
                        <Minus className="h-3.5 w-3.5" />
                    </button>

                    <input
                        type="number"
                        step={item.allowDecimal ? '0.01' : '1'}
                        min={item.allowDecimal ? '0.01' : '1'}
                        value={item.qty}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (Number.isFinite(val) && val > 0) {
                                onSetQty(val);
                            }
                        }}
                        aria-label="Jumlah beli"
                        className="h-9 w-20 rounded-xl border border-border bg-card px-2 text-center font-mono text-sm font-semibold tabular-nums text-foreground focus:border-primary focus:outline-none"
                    />

                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onStepQty(item.allowDecimal ? 0.25 : 1);
                        }}
                        aria-label="Tambah jumlah"
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-card text-foreground transition-colors hover:bg-surface-subtle active:scale-95"
                    >
                        <Plus className="h-3.5 w-3.5" />
                    </button>

                    <span className="ml-1 text-xs font-medium text-muted-foreground">
                        {item.unitCode}
                    </span>
                </div>

                {item.allowDecimal && (
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            setShowRpCalc((prev) => !prev);
                        }}
                        className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                            showRpCalc
                                ? 'border-primary bg-primary/12 text-primary'
                                : 'border-border bg-card text-muted-foreground hover:text-foreground',
                        )}
                    >
                        <Scale className="h-3 w-3" />
                        <span>Rp → {item.unitCode}</span>
                    </button>
                )}
            </div>

            {/* Reverse Rupiah-to-Kg Calculator Panel */}
            {showRpCalc && item.allowDecimal && (
                <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-2.5 rounded-xl border border-primary/25 bg-card p-2.5"
                >
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                        <Calculator className="h-3.5 w-3.5" />
                        <span>Hitung otomatis berat dari nominal Rupiah</span>
                    </div>
                    <div className="mb-2 flex flex-wrap gap-1">
                        {QUICK_RUPIAH_CHIPS.map((rp) => (
                            <button
                                key={rp}
                                type="button"
                                onClick={() => {
                                    onApplyRupiah(rp);
                                    setShowRpCalc(false);
                                }}
                                className="rounded-full bg-surface-subtle px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-foreground hover:bg-primary hover:text-primary-foreground"
                            >
                                {formatRupiah(rp)}
                            </button>
                        ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                        <input
                            type="number"
                            placeholder="Nominal Rp (mis. 12000)"
                            value={rpInput}
                            onChange={(e) => setRpInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleApplyCustomRp();
                                }
                            }}
                            className="h-8 flex-1 rounded-lg border border-border bg-surface-subtle px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                        />
                        <button
                            type="button"
                            onClick={handleApplyCustomRp}
                            className="h-8 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-95"
                        >
                            Hitung
                        </button>
                    </div>
                </div>
            )}

            {isOverStock && (
                <p className="mt-2 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    Stok tersedia hanya {formatQty(item.availableBaseStock, product?.base_unit?.code ?? 'unit')} (butuh {baseNeeded.toFixed(2).replace(/\.?0+$/, '')}).
                </p>
            )}
        </div>
    );
}
