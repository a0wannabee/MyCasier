import type { ProductItem, ProductUnitItem } from '@/types';
import { create } from 'zustand';

export interface CartItem {
    lineKey: string;
    productId: number;
    productName: string;
    sku: string;
    productUnitId: number;
    unitCode: string;
    unitName: string;
    allowDecimal: boolean;
    conversionFactor: number;
    sellPrice: number;
    memberPrice: number | null;
    qty: number;
    discountAmount: number;
    availableBaseStock: number;
    allowNegativeStock: boolean;
}

function generateUuid(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

function roundQty(value: number, allowDecimal: boolean): number {
    if (!Number.isFinite(value) || value <= 0) {
        return allowDecimal ? 0.01 : 1;
    }
    if (!allowDecimal) {
        return Math.max(1, Math.round(value));
    }
    return Math.max(0.0001, Math.round(value * 10000) / 10000);
}

function makeLineKey(productId: number, productUnitId: number): string {
    return `${productId}:${productUnitId}`;
}

function resolveDefaultUnit(
    product: ProductItem,
    preferredUnitId?: number,
): ProductUnitItem | null {
    if (!product.units || product.units.length === 0) {
        return null;
    }
    if (preferredUnitId) {
        const found = product.units.find((u) => u.id === preferredUnitId);
        if (found) {
            return found;
        }
    }
    return (
        product.units.find((u) => u.is_default_pos_unit) ??
        product.units.find((u) => u.is_base) ??
        product.units[0] ??
        null
    );
}

interface CartState {
    /**
     * Idempotency key for current cart checkout.
     * Preserved across retries / network drops until clearAfterCheckout() is called.
     */
    clientUuid: string;
    items: CartItem[];
    customerId: number | null;
    headerDiscount: number;
    taxAmount: number;
    selectedLineKey: string | null;

    addProduct: (product: ProductItem, preferredUnitId?: number, qty?: number) => void;
    setItemQty: (lineKey: string, qty: number) => void;
    stepItemQty: (lineKey: string, delta: number) => void;
    switchItemUnit: (lineKey: string, product: ProductItem, newProductUnitId: number) => void;
    setItemQtyFromRupiah: (lineKey: string, targetRupiah: number, isMemberCustomer: boolean) => void;
    setItemDiscount: (lineKey: string, discountAmount: number) => void;
    removeItem: (lineKey: string) => void;
    setCustomerId: (customerId: number | null) => void;
    setHeaderDiscount: (amount: number) => void;
    setTaxAmount: (amount: number) => void;
    selectLine: (lineKey: string | null) => void;
    syncProductStocks: (stocksByProductId: Record<number, string>) => void;
    clearCart: () => void;
}

export const useCartStore = create<CartState>((set) => ({
    clientUuid: generateUuid(),
    items: [],
    customerId: null,
    headerDiscount: 0,
    taxAmount: 0,
    selectedLineKey: null,

    addProduct: (product, preferredUnitId, qty = 1) =>
        set((state) => {
            const unit = resolveDefaultUnit(product, preferredUnitId);
            if (!unit || !unit.id) {
                return state;
            }

            const key = makeLineKey(product.id, unit.id);
            const allowDecimal = Boolean(unit.allow_decimal);
            const existingIndex = state.items.findIndex((item) => item.lineKey === key);

            if (existingIndex >= 0) {
                const updated = [...state.items];
                const current = updated[existingIndex];
                updated[existingIndex] = {
                    ...current,
                    qty: roundQty(current.qty + qty, current.allowDecimal),
                    availableBaseStock: Number(product.stock_qty) || 0,
                };
                return {
                    items: updated,
                    selectedLineKey: key,
                };
            }

            const newItem: CartItem = {
                lineKey: key,
                productId: product.id,
                productName: product.name,
                sku: product.sku,
                productUnitId: unit.id,
                unitCode: unit.unit_code ?? 'pcs',
                unitName: unit.unit_name ?? 'Pieces',
                allowDecimal,
                conversionFactor: Number(unit.conversion_factor) || 1,
                sellPrice: Number(unit.sell_price) || 0,
                memberPrice: unit.member_price !== null && unit.member_price !== undefined
                    ? Number(unit.member_price)
                    : null,
                qty: roundQty(qty, allowDecimal),
                discountAmount: 0,
                availableBaseStock: Number(product.stock_qty) || 0,
                allowNegativeStock: product.allow_negative_stock,
            };

            return {
                items: [...state.items, newItem],
                selectedLineKey: key,
            };
        }),

    setItemQty: (lineKey, qty) =>
        set((state) => ({
            items: state.items.map((item) =>
                item.lineKey === lineKey
                    ? { ...item, qty: roundQty(qty, item.allowDecimal) }
                    : item,
            ),
        })),

    stepItemQty: (lineKey, delta) =>
        set((state) => {
            const target = state.items.find((i) => i.lineKey === lineKey);
            if (!target) {
                return state;
            }
            const nextQty = target.qty + delta;
            if (nextQty <= 0) {
                return {
                    items: state.items.filter((i) => i.lineKey !== lineKey),
                    selectedLineKey: state.selectedLineKey === lineKey ? null : state.selectedLineKey,
                };
            }
            return {
                items: state.items.map((item) =>
                    item.lineKey === lineKey
                        ? { ...item, qty: roundQty(nextQty, item.allowDecimal) }
                        : item,
                ),
            };
        }),

    switchItemUnit: (lineKey, product, newProductUnitId) =>
        set((state) => {
            const target = state.items.find((i) => i.lineKey === lineKey);
            const nextUnit = product.units.find((u) => u.id === newProductUnitId);
            if (!target || !nextUnit || !nextUnit.id) {
                return state;
            }

            const newKey = makeLineKey(product.id, nextUnit.id);
            if (newKey === lineKey) {
                return state;
            }

            const allowDecimal = Boolean(nextUnit.allow_decimal);
            const normalizedQty = roundQty(target.qty, allowDecimal);
            const existingTarget = state.items.find((i) => i.lineKey === newKey);

            if (existingTarget) {
                return {
                    items: state.items
                        .filter((i) => i.lineKey !== lineKey)
                        .map((i) =>
                            i.lineKey === newKey
                                ? { ...i, qty: roundQty(i.qty + normalizedQty, i.allowDecimal) }
                                : i,
                        ),
                    selectedLineKey: newKey,
                };
            }

            return {
                items: state.items.map((i) =>
                    i.lineKey === lineKey
                        ? {
                              ...i,
                              lineKey: newKey,
                              productUnitId: nextUnit.id!,
                              unitCode: nextUnit.unit_code ?? 'pcs',
                              unitName: nextUnit.unit_name ?? 'Pieces',
                              allowDecimal,
                              conversionFactor: Number(nextUnit.conversion_factor) || 1,
                              sellPrice: Number(nextUnit.sell_price) || 0,
                              memberPrice:
                                  nextUnit.member_price !== null && nextUnit.member_price !== undefined
                                      ? Number(nextUnit.member_price)
                                      : null,
                              qty: normalizedQty,
                          }
                        : i,
                ),
                selectedLineKey: newKey,
            };
        }),

    setItemQtyFromRupiah: (lineKey, targetRupiah, isMemberCustomer) =>
        set((state) => {
            if (!Number.isFinite(targetRupiah) || targetRupiah <= 0) {
                return state;
            }
            return {
                items: state.items.map((item) => {
                    if (item.lineKey !== lineKey || !item.allowDecimal) {
                        return item;
                    }
                    const effectivePrice =
                        isMemberCustomer && item.memberPrice !== null
                            ? item.memberPrice
                            : item.sellPrice;
                    if (effectivePrice <= 0) {
                        return item;
                    }
                    const computedQty = roundQty(targetRupiah / effectivePrice, true);
                    return { ...item, qty: computedQty };
                }),
            };
        }),

    setItemDiscount: (lineKey, discountAmount) =>
        set((state) => ({
            items: state.items.map((item) =>
                item.lineKey === lineKey
                    ? { ...item, discountAmount: Math.max(0, Math.round(discountAmount)) }
                    : item,
            ),
        })),

    removeItem: (lineKey) =>
        set((state) => ({
            items: state.items.filter((item) => item.lineKey !== lineKey),
            selectedLineKey: state.selectedLineKey === lineKey ? null : state.selectedLineKey,
        })),

    setCustomerId: (customerId) => set({ customerId }),

    setHeaderDiscount: (amount) =>
        set({ headerDiscount: Math.max(0, Math.round(amount || 0)) }),

    setTaxAmount: (amount) =>
        set({ taxAmount: Math.max(0, Math.round(amount || 0)) }),

    selectLine: (selectedLineKey) => set({ selectedLineKey }),

    syncProductStocks: (stocksByProductId) =>
        set((state) => ({
            items: state.items.map((item) =>
                stocksByProductId[item.productId] !== undefined
                    ? { ...item, availableBaseStock: Number(stocksByProductId[item.productId]) }
                    : item,
            ),
        })),

    clearCart: () =>
        set({
            clientUuid: generateUuid(),
            items: [],
            customerId: null,
            headerDiscount: 0,
            taxAmount: 0,
            selectedLineKey: null,
        }),
}));

export function getEffectiveUnitPrice(item: CartItem, isMemberCustomer: boolean): number {
    return isMemberCustomer && item.memberPrice !== null ? item.memberPrice : item.sellPrice;
}

export function getCartLineTotal(item: CartItem, isMemberCustomer: boolean): number {
    const gross = Math.round(item.qty * getEffectiveUnitPrice(item, isMemberCustomer));
    return Math.max(0, gross - item.discountAmount);
}
