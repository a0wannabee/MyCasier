import { BarcodeCameraModal } from '@/Components/Barcode/BarcodeCameraModal';
import { UnknownBarcodeModal } from '@/Components/Barcode/UnknownBarcodeModal';
import { PosCartItem } from '@/Components/Pos/PosCartItem';
import { PosCheckoutSheet } from '@/Components/Pos/PosCheckoutSheet';
import { QrisFullscreenModal } from '@/Components/Pos/QrisFullscreenModal';
import { ReceiptPreviewModal } from '@/Components/Pos/ReceiptPreviewModal';
import { ReturnTransactionModal } from '@/Components/Pos/ReturnTransactionModal';
import { ShiftModal } from '@/Components/Pos/ShiftModal';
import { VoidTransactionModal } from '@/Components/Pos/VoidTransactionModal';
import { useBarcodeScanner } from '@/hooks/useBarcodeScanner';
import { AppShell } from '@/Layouts/AppShell';
import { normalizeBarcode } from '@/lib/barcode';
import {
    isScannerMuted,
    playScanErrorBeep,
    playScanSuccessBeep,
    setScannerMuted,
} from '@/lib/scannerSound';
import {
    subscribePrinter,
    type PrinterConnectionState,
} from '@/lib/thermalPrinter';
import { cn, csrfFetch, formatQty, formatRupiah } from '@/lib/utils';
import {
    getCartLineTotal,
    useCartStore,
} from '@/stores/useCartStore';
import type {
    ActiveShiftSummary,
    CategoryItem,
    CustomerItem,
    InactiveBarcodeItem,
    ProductItem,
    QrisConfig,
    ReceiptConfig,
    SharedPageProps,
    TransactionReceipt,
} from '@/types';
import { Head, usePage } from '@inertiajs/react';
import {
    Barcode,
    Camera,
    Clock,
    Delete,
    History,
    Keyboard,
    Lock,
    Pin,
    Printer,
    QrCode,
    Receipt,
    Search,
    ShoppingBag,
    ShoppingCart,
    Trash2,
    UserCheck,
    Volume2,
    VolumeX,
    X,
    Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

interface PosPageProps {
    products: ProductItem[];
    inactiveBarcodes?: InactiveBarcodeItem[];
    categories: CategoryItem[];
    customers: CustomerItem[];
    activeShift: ActiveShiftSummary | null;
    recentTransactions: TransactionReceipt[];
    posRules?: {
        tax_rate_percent: number;
        can_manual_discount: boolean;
    };
    receiptConfig: ReceiptConfig;
    qrisConfig: QrisConfig;
}

export default function PosIndex({
    products: initialProducts,
    inactiveBarcodes: initialInactiveBarcodes = [],
    categories,
    customers: initialCustomers,
    activeShift: initialShift,
    recentTransactions: initialRecent,
    posRules,
    receiptConfig,
    qrisConfig,
}: PosPageProps) {
    const { auth } = usePage<SharedPageProps>().props;
    const canManageProducts = Boolean(
        auth.permissions?.includes('products.manage'),
    );

    const [products, setProducts] = useState<ProductItem[]>(initialProducts);
    const [inactiveBarcodes, setInactiveBarcodes] = useState<InactiveBarcodeItem[]>(
        initialInactiveBarcodes,
    );
    const [customers, setCustomers] = useState<CustomerItem[]>(initialCustomers);
    const [activeShift, setActiveShift] = useState<ActiveShiftSummary | null>(initialShift);
    const [recentTransactions, setRecentTransactions] =
        useState<TransactionReceipt[]>(initialRecent);

    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCategory, setSelectedCategory] = useState<'all' | 'pinned' | number>('all');

    const [shiftModalOpen, setShiftModalOpen] = useState(false);
    const [shiftInitialTab, setShiftInitialTab] = useState<'overview' | 'drawer' | 'close'>('overview');
    const [qrisDisplayOpen, setQrisDisplayOpen] = useState(false);
    const [checkoutOpen, setCheckoutOpen] = useState(false);
    const [mobileCartOpen, setMobileCartOpen] = useState(false);
    const [recentModalOpen, setRecentModalOpen] = useState(false);
    const [showTabletNumpad, setShowTabletNumpad] = useState(false);

    const [activeReceipt, setActiveReceipt] = useState<TransactionReceipt | null>(null);
    const [receiptReplay, setReceiptReplay] = useState(false);
    const [voidTarget, setVoidTarget] = useState<TransactionReceipt | null>(null);
    const [returnTarget, setReturnTarget] = useState<TransactionReceipt | null>(null);
    const [toastMsg, setToastMsg] = useState<string | null>(null);
    const [quickPaying, setQuickPaying] = useState(false);

    // Barcode Scanner, Camera, Sound & Unknown Modal states
    const [cameraScannerOpen, setCameraScannerOpen] = useState(false);
    const [lastCameraLabel, setLastCameraLabel] = useState<string | null>(null);
    const [unknownBarcodeTarget, setUnknownBarcodeTarget] = useState<string | null>(null);
    const [flashingLineKey, setFlashingLineKey] = useState<string | null>(null);
    const [scannerMuted, setScannerMutedState] = useState<boolean>(() => isScannerMuted());

    const [printer, setPrinter] = useState<PrinterConnectionState>({
        connected: false,
        transport: 'none',
        deviceName: null,
    });

    const searchInputRef = useRef<HTMLInputElement | null>(null);

    const {
        clientUuid,
        items,
        customerId,
        headerDiscount,
        selectedLineKey,
        addProduct,
        setItemQty,
        stepItemQty,
        switchItemUnit,
        setItemQtyFromRupiah,
        removeItem,
        setCustomerId,
        setHeaderDiscount,
        selectLine,
        syncProductStocks,
        clearCart,
    } = useCartStore();

    useEffect(() => {
        return subscribePrinter(setPrinter);
    }, []);

    const showToast = (msg: string) => {
        setToastMsg(msg);
        setTimeout(() => {
            setToastMsg((prev) => (prev === msg ? null : prev));
        }, 3200);
    };

    const productsById = useMemo(() => {
        const map = new Map<number, ProductItem>();
        for (const p of products) {
            map.set(p.id, p);
        }
        return map;
    }, [products]);

    // O(1) Normalized Barcode -> { product, unitId, unitCode } Map
    const barcodeLookupMap = useMemo(() => {
        const map = new Map<
            string,
            { product: ProductItem; unitId: number; unitCode: string }
        >();
        for (const p of products) {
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
    }, [products]);

    const inactiveBarcodeMap = useMemo(() => {
        const map = new Map<string, InactiveBarcodeItem>();
        for (const item of inactiveBarcodes) {
            const norm = normalizeBarcode(item.barcode);
            if (norm) {
                map.set(norm, item);
            }
        }
        return map;
    }, [inactiveBarcodes]);

    const triggerLineFlash = (productId: number, unitId: number) => {
        const key = `${productId}:${unitId}`;
        setFlashingLineKey(key);
        window.setTimeout(() => {
            setFlashingLineKey((prev) => (prev === key ? null : prev));
        }, 700);
    };

    const handleResolvedBarcodeScan = (rawOrNormalized: string) => {
        const norm = normalizeBarcode(rawOrNormalized);
        if (!norm) {
            return;
        }

        const hit = barcodeLookupMap.get(norm);
        if (hit) {
            addProduct(hit.product, hit.unitId, 1);
            triggerLineFlash(hit.product.id, hit.unitId);
            playScanSuccessBeep();
            const label = `+1 ${hit.product.name} (${hit.unitCode})`;
            setLastCameraLabel(label);
            showToast(label);
            return;
        }

        // Unknown or deactivated product barcode -> alert & open link/reactivate modal
        playScanErrorBeep();
        setCameraScannerOpen(false);
        setUnknownBarcodeTarget(norm);
    };

    const anyPosModalOpen =
        checkoutOpen ||
        shiftModalOpen ||
        activeReceipt !== null ||
        voidTarget !== null ||
        returnTarget !== null ||
        recentModalOpen ||
        qrisDisplayOpen ||
        cameraScannerOpen ||
        unknownBarcodeTarget !== null;

    useBarcodeScanner({
        enabled: !anyPosModalOpen,
        allowInElement: searchInputRef.current,
        onClearAllowedElement: () => setSearchQuery(''),
        onScan: (normalizedCode) => handleResolvedBarcodeScan(normalizedCode),
    });

    const selectedCustomer = useMemo(
        () => customers.find((c) => c.id === customerId) ?? null,
        [customers, customerId],
    );

    const isMemberCustomer = Boolean(selectedCustomer?.is_member);

    const subtotal = useMemo(
        () =>
            items.reduce(
                (sum, item) => sum + getCartLineTotal(item, isMemberCustomer),
                0,
            ),
        [items, isMemberCustomer],
    );

    const taxRatePercent = posRules?.tax_rate_percent ?? 0;
    const canManualDiscount = posRules?.can_manual_discount ?? false;
    const effectiveDiscount = canManualDiscount ? headerDiscount : 0;

    const netTaxable = Math.max(0, subtotal - effectiveDiscount);
    const computedTax =
        taxRatePercent > 0 ? Math.round((netTaxable * taxRatePercent) / 100) : 0;
    const grandTotal = Math.max(0, netTaxable + computedTax);

    const totalCartUnits = useMemo(
        () => items.reduce((sum, i) => sum + (i.allowDecimal ? 1 : i.qty), 0),
        [items],
    );

    const filteredProducts = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return products.filter((p) => {
            if (selectedCategory === 'pinned' && !p.is_pinned_pos) {
                return false;
            }
            if (typeof selectedCategory === 'number' && p.category_id !== selectedCategory) {
                return false;
            }
            if (!q) {
                return true;
            }
            if (
                p.name.toLowerCase().includes(q) ||
                p.sku.toLowerCase().includes(q)
            ) {
                return true;
            }
            return p.units.some((u) => u.barcode?.toLowerCase().includes(q));
        });
    }, [products, searchQuery, selectedCategory]);

    const handleBarcodeOrSearchEnter = () => {
        const raw = searchQuery.trim();
        if (!raw) return;

        const norm = normalizeBarcode(raw);

        // 1. O(1) Normalized Barcode match across any product unit
        if (norm && barcodeLookupMap.has(norm)) {
            setSearchQuery('');
            handleResolvedBarcodeScan(norm);
            return;
        }

        // 1b. Check if typed barcode belongs to an inactive product
        if (norm && inactiveBarcodeMap.has(norm)) {
            setSearchQuery('');
            handleResolvedBarcodeScan(norm);
            return;
        }

        const q = raw.toLowerCase();

        // 2. Exact SKU match or single filtered result
        const exactSku = products.find((p) => p.sku.toLowerCase() === q);
        if (exactSku) {
            addProduct(exactSku);
            playScanSuccessBeep();
            setSearchQuery('');
            showToast(`+1 ${exactSku.name}`);
            return;
        }

        if (filteredProducts.length === 1) {
            addProduct(filteredProducts[0]);
            playScanSuccessBeep();
            setSearchQuery('');
            showToast(`+1 ${filteredProducts[0].name}`);
            return;
        }

        // 3. If user typed/pasted a numeric barcode (>= 8 digits) that isn't registered yet, open link modal
        if (norm && /^\d{8,14}$/.test(norm) && filteredProducts.length === 0) {
            setSearchQuery('');
            handleResolvedBarcodeScan(norm);
        }
    };

    const handleCheckoutSuccess = (result: {
        transaction: TransactionReceipt;
        idempotentReplay: boolean;
        updatedStocks: Record<number, string>;
        updatedCustomer: { id: number; current_debt_balance: string } | null;
        shift: ActiveShiftSummary | null;
    }) => {
        if (Object.keys(result.updatedStocks).length > 0) {
            setProducts((prev) =>
                prev.map((p) =>
                    result.updatedStocks[p.id] !== undefined
                        ? { ...p, stock_qty: result.updatedStocks[p.id] }
                        : p,
                ),
            );
            syncProductStocks(result.updatedStocks);
        }

        if (result.updatedCustomer) {
            setCustomers((prev) =>
                prev.map((c) =>
                    c.id === result.updatedCustomer!.id
                        ? {
                              ...c,
                              current_debt_balance:
                                  result.updatedCustomer!.current_debt_balance,
                          }
                        : c,
                ),
            );
        }

        if (result.shift) {
            setActiveShift(result.shift);
        }

        setRecentTransactions((prev) => {
            const exists = prev.some((t) => t.id === result.transaction.id);
            return exists ? prev : [result.transaction, ...prev].slice(0, 15);
        });

        setCheckoutOpen(false);
        setMobileCartOpen(false);
        clearCart();
        setActiveReceipt(result.transaction);
        setReceiptReplay(result.idempotentReplay);
    };

    // Quick F8 Exact Cash Checkout
    const handleQuickExactCash = async () => {
        if (!activeShift) {
            setShiftModalOpen(true);
            return;
        }
        if (items.length === 0 || quickPaying) {
            return;
        }

        setQuickPaying(true);
        try {
            const res = await csrfFetch('/pos/checkout', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    client_uuid: clientUuid,
                    customer_id: customerId,
                    discount_amount: effectiveDiscount,
                    rounding_amount: 0,
                    payment_method: 'cash',
                    paid_cash: grandTotal,
                    cash_received: grandTotal,
                    paid_qris: 0,
                    debt_amount: 0,
                    items: items.map((i) => ({
                        product_id: i.productId,
                        product_unit_id: i.productUnitId,
                        qty: i.qty,
                        discount_amount: i.discountAmount,
                    })),
                }),
            });

            const json = (await res.json()) as {
                transaction?: TransactionReceipt;
                idempotent_replay?: boolean;
                updated_stocks?: Record<number, string>;
                updated_customer?: { id: number; current_debt_balance: string } | null;
                shift?: ActiveShiftSummary | null;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!res.ok || !json.transaction) {
                const firstErr = json.errors ? Object.values(json.errors)[0]?.[0] : null;
                showToast(firstErr ?? json.message ?? 'Gagal menyelesaikan Tunai Pas.');
                return;
            }

            handleCheckoutSuccess({
                transaction: json.transaction,
                idempotentReplay: Boolean(json.idempotent_replay),
                updatedStocks: json.updated_stocks ?? {},
                updatedCustomer: json.updated_customer ?? null,
                shift: json.shift ?? null,
            });
        } catch {
            showToast('Koneksi terputus. Tekan F8 lagi (idempoten aman).');
        } finally {
            setQuickPaying(false);
        }
    };

    // Desktop Keyboard Shortcuts (F2 Search, F8 Exact Cash, F9 Checkout)
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'F2') {
                e.preventDefault();
                searchInputRef.current?.focus();
            } else if (e.key === 'F8') {
                e.preventDefault();
                if (!checkoutOpen && !shiftModalOpen && !activeReceipt) {
                    void handleQuickExactCash();
                }
            } else if (e.key === 'F9') {
                e.preventDefault();
                if (!activeShift) {
                    setShiftModalOpen(true);
                } else if (items.length > 0) {
                    setCheckoutOpen(true);
                }
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    });

    // On-Screen Tablet Numpad handler for selected cart line
    const selectedCartItem =
        items.find((i) => i.lineKey === selectedLineKey) ?? items[items.length - 1] ?? null;

    const handleNumpadTap = (key: string) => {
        if (!selectedCartItem) return;
        if (key === 'clear') {
            setItemQty(selectedCartItem.lineKey, 1);
            return;
        }
        if (key === 'back') {
            const s = String(selectedCartItem.qty);
            const next = s.length > 1 ? Number(s.slice(0, -1)) : 1;
            setItemQty(selectedCartItem.lineKey, next || 1);
            return;
        }
        if (key === '+0.5' && selectedCartItem.allowDecimal) {
            stepItemQty(selectedCartItem.lineKey, 0.5);
            return;
        }
        const currentStr = String(selectedCartItem.qty);
        const combined = Number(currentStr === '1' ? key : `${currentStr}${key}`);
        if (Number.isFinite(combined) && combined > 0) {
            setItemQty(selectedCartItem.lineKey, combined);
        }
    };

    const renderCartContent = () => (
        <div className="flex h-full flex-col">
            {/* Cart Header + Customer Selector */}
            <div className="border-b border-border pb-3">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <ShoppingCart className="h-4.5 w-4.5 text-primary" />
                        <h2 className="text-[15px] font-bold text-foreground">
                            Keranjang ({items.length})
                        </h2>
                    </div>
                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => setShowTabletNumpad((p) => !p)}
                            title="Numpad Layar Sentuh"
                            className={cn(
                                'hidden h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold md:inline-flex',
                                showTabletNumpad
                                    ? 'border-primary bg-primary/12 text-primary'
                                    : 'border-border bg-surface-subtle text-muted-foreground hover:text-foreground',
                            )}
                        >
                            <Keyboard className="h-3.5 w-3.5" />
                            <span>Numpad</span>
                        </button>
                        {items.length > 0 && (
                            <button
                                type="button"
                                onClick={clearCart}
                                className="flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Kosongkan</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* Customer Dropdown for Member Pricing & Kasbon */}
                <div className="mt-2.5 flex items-center gap-2">
                    <UserCheck className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <select
                        value={customerId ?? ''}
                        onChange={(e) =>
                            setCustomerId(e.target.value ? Number(e.target.value) : null)
                        }
                        aria-label="Pilih pelanggan"
                        className="h-9 flex-1 rounded-xl border border-border bg-surface-subtle px-2.5 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
                    >
                        <option value="">Pelanggan Umum (Walk-in)</option>
                        {customers.map((c) => (
                            <option key={c.id} value={c.id}>
                                {c.name}
                                {c.is_member ? ' ★ Member' : ''}
                                {Number(c.current_debt_balance) > 0
                                    ? ` • Utang ${formatRupiah(Number(c.current_debt_balance))}`
                                    : ''}
                            </option>
                        ))}
                    </select>
                </div>
            </div>

            {/* Cart Items List */}
            <div className="flex-1 space-y-2.5 overflow-y-auto py-3">
                {items.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-12 text-center">
                        <ShoppingBag className="mb-2 h-8 w-8 text-muted-foreground/50" />
                        <p className="text-sm font-semibold text-foreground">
                            Keranjang masih kosong
                        </p>
                        <p className="mt-1 max-w-[220px] text-xs text-muted-foreground">
                            Tap kartu produk di sebelah kiri atau scan barcode (`F2`) untuk menambah item.
                        </p>
                    </div>
                ) : (
                    items.map((item) => {
                        const prod = productsById.get(item.productId);
                        return (
                            <PosCartItem
                                key={item.lineKey}
                                item={item}
                                product={prod}
                                isMemberCustomer={isMemberCustomer}
                                selected={selectedCartItem?.lineKey === item.lineKey}
                                flashing={flashingLineKey === item.lineKey}
                                onSelect={() => selectLine(item.lineKey)}
                                onStepQty={(delta) => stepItemQty(item.lineKey, delta)}
                                onSetQty={(q) => setItemQty(item.lineKey, q)}
                                onSwitchUnit={(unitId) => {
                                    if (prod) {
                                        switchItemUnit(item.lineKey, prod, unitId);
                                    }
                                }}
                                onApplyRupiah={(rp) =>
                                    setItemQtyFromRupiah(item.lineKey, rp, isMemberCustomer)
                                }
                                onRemove={() => removeItem(item.lineKey)}
                            />
                        );
                    })
                )}
            </div>

            {/* Optional On-Screen Touch Numpad (Tablet/Touchscreen) */}
            {showTabletNumpad && selectedCartItem && (
                <div className="mb-3 rounded-2xl border border-border bg-surface-subtle p-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="truncate font-semibold text-foreground">
                            Qty: {selectedCartItem.productName}
                        </span>
                        <span className="font-mono font-bold">
                            {selectedCartItem.qty} {selectedCartItem.unitCode}
                        </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                        {['1', '2', '3', 'back', '4', '5', '6', 'clear', '7', '8', '9', '0'].map(
                            (k) => (
                                <button
                                    key={k}
                                    type="button"
                                    onClick={() => handleNumpadTap(k)}
                                    className="flex h-10 items-center justify-center rounded-xl border border-border bg-card font-mono text-sm font-semibold text-foreground active:scale-95"
                                >
                                    {k === 'back' ? (
                                        <Delete className="h-4 w-4" />
                                    ) : k === 'clear' ? (
                                        '1x'
                                    ) : (
                                        k
                                    )}
                                </button>
                            ),
                        )}
                    </div>
                </div>
            )}

            {/* Totals & Checkout CTA */}
            <div className="border-t border-border pt-3">
                <div className="space-y-1 text-xs">
                    <div className="flex justify-between text-muted-foreground">
                        <span>Subtotal</span>
                        <span className="font-mono font-semibold tabular-nums text-foreground">
                            {formatRupiah(subtotal)}
                        </span>
                    </div>
                    {headerDiscount > 0 && (
                        <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                            <span>Diskon Nota</span>
                            <span className="font-mono font-semibold tabular-nums">
                                -{formatRupiah(headerDiscount)}
                            </span>
                        </div>
                    )}
                    <div className="flex items-baseline justify-between pt-1">
                        <span className="text-sm font-bold text-foreground">Grand Total</span>
                        <span className="font-mono text-2xl font-extrabold tabular-nums text-foreground">
                            {formatRupiah(grandTotal)}
                        </span>
                    </div>
                </div>

                <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
                    <button
                        type="button"
                        disabled={items.length === 0}
                        onClick={() => {
                            if (!activeShift) {
                                setShiftModalOpen(true);
                                return;
                            }
                            setCheckoutOpen(true);
                        }}
                        className="flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground shadow-sm transition-opacity hover:opacity-95 disabled:opacity-45"
                    >
                        <Receipt className="h-4 w-4" />
                        <span>Bayar (F9)</span>
                    </button>

                    <button
                        type="button"
                        disabled={items.length === 0 || quickPaying}
                        onClick={() => void handleQuickExactCash()}
                        title="Bayar Tunai Uang Pas 1-Klik tanpa buka popup kembalian (F8)"
                        className="flex h-12 items-center justify-center gap-1.5 rounded-full bg-nav-active px-3.5 text-xs font-bold text-nav-active-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
                    >
                        <Zap className="h-3.5 w-3.5 text-amber-400" />
                        <span>Uang Pas (F8)</span>
                    </button>
                </div>
            </div>
        </div>
    );

    return (
        <AppShell>
            <Head title="Kasir (POS)" />

            {/* Top POS Status & Action Bar */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-[28px]">
                        Terminal Kasir
                    </h1>
                    <p className="text-xs text-muted-foreground">
                        Multi-satuan, timbangan curah, idempoten, & cetak struk ESC/POS offline.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {/* Shift Status Pill */}
                    <button
                        type="button"
                        onClick={() => {
                            setShiftInitialTab('overview');
                            setShiftModalOpen(true);
                        }}
                        className={cn(
                            'inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-xs font-semibold transition-all',
                            activeShift
                                ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-800 hover:bg-emerald-500/18 dark:text-emerald-300'
                                : 'border-amber-500/40 bg-amber-500/15 text-amber-900 hover:bg-amber-500/20 dark:text-amber-200',
                        )}
                    >
                        <span
                            className={cn(
                                'h-2 w-2 rounded-full',
                                activeShift ? 'bg-emerald-500' : 'bg-amber-500',
                            )}
                        />
                        <Clock className="h-3.5 w-3.5" />
                        <span>
                            {activeShift
                                ? `Shift Aktif (${activeShift.completed_count} trx)`
                                : 'Buka Shift Kasir'}
                        </span>
                    </button>

                    {/* Direct Tutup Kasir Button when Shift is Active */}
                    {activeShift && (
                        <button
                            type="button"
                            onClick={() => {
                                setShiftInitialTab('close');
                                setShiftModalOpen(true);
                            }}
                            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-500/18 dark:text-rose-300"
                        >
                            <Lock className="h-3.5 w-3.5" />
                            <span>Tutup Kasir</span>
                        </button>
                    )}

                    {/* Standalone Fullscreen QRIS Display Button */}
                    <button
                        type="button"
                        onClick={() => setQrisDisplayOpen(true)}
                        title="Tampilkan kode QRIS Statis toko layar penuh"
                        className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-surface-subtle"
                    >
                        <QrCode className="h-3.5 w-3.5 text-primary" />
                        <span>QRIS</span>
                    </button>

                    {/* Recent Receipts / Reprint Button */}
                    <button
                        type="button"
                        onClick={() => setRecentModalOpen(true)}
                        className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-surface-subtle"
                    >
                        <History className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>Riwayat ({recentTransactions.length})</span>
                    </button>

                    {/* Scanner Beep Mute/Unmute Toggle */}
                    <button
                        type="button"
                        onClick={() => {
                            const next = !scannerMuted;
                            setScannerMuted(next);
                            setScannerMutedState(next);
                        }}
                        aria-label={
                            scannerMuted
                                ? 'Nyalakan bunyi beep scanner'
                                : 'Bisukan bunyi beep scanner'
                        }
                        title={
                            scannerMuted
                                ? 'Bunyi beep scanner dimatikan (klik untuk nyalakan)'
                                : 'Bunyi beep scanner aktif (klik untuk bisukan)'
                        }
                        className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
                    >
                        {scannerMuted ? (
                            <VolumeX className="h-4 w-4 text-rose-500" aria-hidden="true" />
                        ) : (
                            <Volume2
                                className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                                aria-hidden="true"
                            />
                        )}
                    </button>

                    {/* Printer Status Pill */}
                    <button
                        type="button"
                        onClick={() => {
                            if (recentTransactions[0]) {
                                setActiveReceipt(recentTransactions[0]);
                                setReceiptReplay(false);
                            } else {
                                showToast('Selesaikan 1 transaksi dulu untuk test cetak struk.');
                            }
                        }}
                        className={cn(
                            'inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold',
                            printer.connected
                                ? 'border-primary/30 bg-primary/10 text-primary'
                                : 'border-border bg-card text-muted-foreground',
                        )}
                    >
                        <Printer className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">
                            {printer.connected ? printer.deviceName : 'Printer Offline'}
                        </span>
                    </button>
                </div>
            </div>

            {/* Banner if Shift is Closed */}
            {!activeShift && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
                    <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                        Shift kasir belum dibuka. Anda tetap bisa menyusun keranjang, lalu klik <strong>Buka Shift</strong> sebelum checkout.
                    </p>
                    <button
                        type="button"
                        onClick={() => setShiftModalOpen(true)}
                        className="rounded-full bg-amber-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
                    >
                        Buka Shift Sekarang
                    </button>
                </div>
            )}

            {/* Quick Toast */}
            {toastMsg && (
                <div className="mb-3 rounded-2xl border border-primary/25 bg-primary/10 px-4 py-2 text-xs font-semibold text-primary">
                    {toastMsg}
                </div>
            )}

            {/* Responsive Split Terminal: Desktop 62:38, Tablet 55:45, Mobile Single Column */}
            <div className="grid grid-cols-1 gap-5 md:grid-cols-[1.22fr_1fr] lg:grid-cols-[1.6fr_1fr]">
                {/* LEFT PANE: Search / Barcode + Categories + Product Grid */}
                <div className="space-y-4">
                    {/* Search & Barcode Scanner Input */}
                    <div className="bento-card p-3.5">
                        <div className="flex items-center gap-2">
                            <div className="relative flex flex-1 items-center">
                                <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-muted-foreground" />
                                <input
                                    ref={searchInputRef}
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleBarcodeOrSearchEnter();
                                        }
                                    }}
                                    placeholder="Langsung scan barcode kapan saja, atau ketik nama / SKU (F2)..."
                                    className="h-11 w-full rounded-full border border-border bg-surface-subtle pl-10 pr-24 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                                />
                                <div className="absolute right-2.5 flex items-center gap-1">
                                    {searchQuery && (
                                        <button
                                            type="button"
                                            onClick={() => setSearchQuery('')}
                                            aria-label="Kosongkan pencarian"
                                            className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-card"
                                        >
                                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                                        </button>
                                    )}
                                    <span
                                        title="Global Scan Aktif: tinggal tembak scanner USB/Bluetooth tanpa klik kolom ini"
                                        className="hidden items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-1 font-mono text-[10px] font-bold text-emerald-700 sm:inline-flex dark:text-emerald-300"
                                    >
                                        <Barcode className="h-3 w-3" />
                                        SIAP SCAN
                                    </span>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => {
                                    setLastCameraLabel(null);
                                    setCameraScannerOpen(true);
                                }}
                                title="Scan barcode produk memakai kamera HP / Laptop (Mode Beruntun)"
                                className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 px-3.5 text-xs font-bold text-primary transition-colors hover:bg-primary/18"
                            >
                                <Camera className="h-4 w-4" />
                                <span className="hidden sm:inline">Kamera</span>
                            </button>
                        </div>

                        {/* Category Filter Pills */}
                        <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                            <button
                                type="button"
                                onClick={() => setSelectedCategory('all')}
                                className={cn(
                                    'shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all',
                                    selectedCategory === 'all'
                                        ? 'bg-nav-active text-nav-active-foreground shadow-xs'
                                        : 'bg-surface-subtle text-muted-foreground hover:text-foreground',
                                )}
                            >
                                Semua ({products.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setSelectedCategory('pinned')}
                                className={cn(
                                    'inline-flex shrink-0 items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all',
                                    selectedCategory === 'pinned'
                                        ? 'bg-nav-active text-nav-active-foreground shadow-xs'
                                        : 'bg-surface-subtle text-muted-foreground hover:text-foreground',
                                )}
                            >
                                <Pin className="h-3 w-3" />
                                <span>Favorit</span>
                            </button>
                            {categories.map((cat) => (
                                <button
                                    key={cat.id}
                                    type="button"
                                    onClick={() => setSelectedCategory(cat.id)}
                                    className={cn(
                                        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all',
                                        selectedCategory === cat.id
                                            ? 'bg-nav-active text-nav-active-foreground shadow-xs'
                                            : 'bg-surface-subtle text-muted-foreground hover:text-foreground',
                                    )}
                                >
                                    {cat.color_hex && (
                                        <span
                                            className="h-2 w-2 rounded-full"
                                            style={{ backgroundColor: cat.color_hex }}
                                        />
                                    )}
                                    <span>{cat.name}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Tactile Bento Product Grid */}
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4">
                        {filteredProducts.map((product) => {
                            const defaultUnit =
                                product.units.find((u) => u.is_default_pos_unit) ??
                                product.units[0];
                            const stockNum = Number(product.stock_qty) || 0;
                            const minStockNum = Number(product.min_stock_qty) || 0;
                            const outOfStock = !product.allow_negative_stock && stockNum <= 0;
                            const lowStock = stockNum > 0 && stockNum <= minStockNum;
                            const displayPrice =
                                isMemberCustomer && defaultUnit?.member_price
                                    ? Number(defaultUnit.member_price)
                                    : Number(defaultUnit?.sell_price ?? 0);

                            return (
                                <button
                                    key={product.id}
                                    type="button"
                                    disabled={outOfStock}
                                    onClick={() => addProduct(product)}
                                    className={cn(
                                        'bento-card group flex flex-col justify-between p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-primary/35 active:scale-[0.98]',
                                        outOfStock && 'cursor-not-allowed opacity-55',
                                    )}
                                >
                                    <div>
                                        <div className="flex items-start justify-between gap-1.5">
                                            <span className="truncate font-mono text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                                {product.sku}
                                            </span>
                                            {product.is_pinned_pos && (
                                                <Pin className="h-3 w-3 shrink-0 text-primary" />
                                            )}
                                        </div>

                                        <p className="mt-1 line-clamp-2 text-[13.5px] font-bold leading-snug text-foreground group-hover:text-primary">
                                            {product.name}
                                        </p>

                                        {product.units.length > 1 && (
                                            <div className="mt-1.5 flex flex-wrap gap-1">
                                                {product.units.slice(0, 3).map((u) => (
                                                    <span
                                                        key={u.id ?? u.unit_id}
                                                        className="rounded-full bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                                                    >
                                                        {u.unit_code}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    <div className="mt-3 border-t border-border/70 pt-2.5">
                                        <div className="flex items-baseline justify-between gap-1">
                                            <span className="font-mono text-[15px] font-extrabold tabular-nums text-foreground">
                                                {formatRupiah(displayPrice)}
                                            </span>
                                            <span className="text-[11px] font-medium text-muted-foreground">
                                                /{defaultUnit?.unit_code ?? 'pcs'}
                                            </span>
                                        </div>

                                        <div className="mt-1 flex items-center justify-between text-[11px]">
                                            <span
                                                className={cn(
                                                    'font-medium tabular-nums',
                                                    outOfStock
                                                        ? 'text-rose-600 dark:text-rose-400'
                                                        : lowStock
                                                          ? 'text-amber-600 dark:text-amber-400'
                                                          : 'text-muted-foreground',
                                                )}
                                            >
                                                Stok:{' '}
                                                {formatQty(
                                                    stockNum,
                                                    product.base_unit?.code ?? 'pcs',
                                                )}
                                            </span>
                                        </div>
                                    </div>
                                </button>
                            );
                        })}

                        {filteredProducts.length === 0 && (
                            <div className="bento-card col-span-full py-12 text-center">
                                <p className="text-sm font-semibold text-foreground">
                                    Produk tidak ditemukan
                                </p>
                                <p className="mt-1 text-xs text-muted-foreground">
                                    Coba kata kunci lain atau pilih kategori &quot;Semua&quot;.
                                </p>
                            </div>
                        )}
                    </div>
                </div>

                {/* RIGHT PANE: Sticky Cart (Desktop & Tablet) */}
                <aside className="bento-card sticky top-20 hidden max-h-[calc(100vh-6.5rem)] flex-col p-4 md:flex">
                    {renderCartContent()}
                </aside>
            </div>

            {/* MOBILE STICKY DARK PILL CART BAR (< 768px) */}
            {items.length > 0 && (
                <div className="fixed inset-x-3 bottom-[76px] z-30 md:hidden">
                    <button
                        type="button"
                        onClick={() => setMobileCartOpen(true)}
                        className="flex h-14 w-full items-center justify-between rounded-full bg-nav-active px-5 text-nav-active-foreground shadow-[0_10px_28px_rgba(17,19,24,0.28)]"
                    >
                        <div className="flex items-center gap-2.5">
                            <span className="flex h-7 min-w-[28px] items-center justify-center rounded-full bg-primary px-2 font-mono text-xs font-bold text-primary-foreground">
                                {totalCartUnits}
                            </span>
                            <span className="text-sm font-semibold">Keranjang</span>
                        </div>
                        <span className="font-mono text-base font-extrabold tabular-nums">
                            {formatRupiah(grandTotal)} →
                        </span>
                    </button>
                </div>
            )}

            {/* MOBILE CART BOTTOM SHEET DRAWER */}
            {mobileCartOpen && (
                <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/50 backdrop-blur-xs md:hidden">
                    <div className="bento-card flex h-[86vh] flex-col rounded-b-none p-4">
                        <div className="mb-2 flex items-center justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                Ringkasan Belanja
                            </span>
                            <button
                                type="button"
                                onClick={() => setMobileCartOpen(false)}
                                className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                        <div className="min-h-0 flex-1">{renderCartContent()}</div>
                    </div>
                </div>
            )}

            {/* RECENT RECEIPTS / REPRINT MODAL */}
            {recentModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
                    <div className="bento-card max-h-[82vh] w-full max-w-lg overflow-y-auto p-5">
                        <div className="mb-4 flex items-center justify-between">
                            <div>
                                <h3 className="text-base font-bold text-foreground">
                                    Riwayat Transaksi Shift Ini
                                </h3>
                                <p className="text-xs text-muted-foreground">
                                    Klik struk untuk pratinjau atau cetak ulang ESC/POS.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setRecentModalOpen(false)}
                                className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        {recentTransactions.length === 0 ? (
                            <p className="py-8 text-center text-xs text-muted-foreground">
                                Belum ada transaksi pada toko ini.
                            </p>
                        ) : (
                            <div className="space-y-2.5">
                                {recentTransactions.map((tx) => (
                                    <div
                                        key={tx.id}
                                        className="rounded-2xl border border-border bg-surface-subtle p-3"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <p className="font-mono text-xs font-bold text-foreground">
                                                        {tx.invoice_number}
                                                    </p>
                                                    {tx.status === 'voided' && (
                                                        <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                                                            VOID
                                                        </span>
                                                    )}
                                                    {Number(tx.total_refunded ?? 0) > 0 && (
                                                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                                            Retur {formatRupiah(Number(tx.total_refunded))}
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                                    {tx.items.length} item •{' '}
                                                    {tx.payment_method.toUpperCase()}
                                                    {tx.customer ? ` • ${tx.customer.name}` : ''}
                                                </p>
                                            </div>
                                            <span className="font-mono text-sm font-bold tabular-nums text-foreground">
                                                {formatRupiah(Number(tx.grand_total))}
                                            </span>
                                        </div>

                                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setRecentModalOpen(false);
                                                    setActiveReceipt(tx);
                                                    setReceiptReplay(false);
                                                }}
                                                className="rounded-full border border-border bg-card px-3 py-1 text-[11px] font-semibold text-foreground hover:bg-surface-subtle"
                                            >
                                                Cetak Struk
                                            </button>

                                            {tx.status === 'completed' && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setRecentModalOpen(false);
                                                        setReturnTarget(tx);
                                                    }}
                                                    className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
                                                >
                                                    Retur Sebagian
                                                </button>
                                            )}

                                            {tx.can_void && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setRecentModalOpen(false);
                                                        setVoidTarget(tx);
                                                    }}
                                                    className="rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                                                >
                                                    Void (Shift Aktif)
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* SHIFT MODAL */}
            <ShiftModal
                open={shiftModalOpen}
                activeShift={activeShift}
                initialTab={shiftInitialTab}
                onClose={() => setShiftModalOpen(false)}
                onShiftOpened={(shift) => {
                    setActiveShift(shift);
                    showToast('Shift kasir berhasil dibuka.');
                }}
                onShiftUpdated={(shift) => {
                    setActiveShift(shift);
                    showToast('Mutasi kas laci berhasil dicatat.');
                }}
                onShiftClosed={() => {
                    setActiveShift(null);
                    setRecentTransactions([]);
                }}
            />

            {/* CHECKOUT SHEET */}
            <PosCheckoutSheet
                open={checkoutOpen}
                clientUuid={clientUuid}
                items={items}
                subtotal={subtotal}
                headerDiscount={effectiveDiscount}
                taxAmount={computedTax}
                canManualDiscount={canManualDiscount}
                grandTotal={grandTotal}
                customers={customers}
                selectedCustomerId={customerId}
                qrisConfig={qrisConfig}
                onSelectCustomer={setCustomerId}
                onCustomerCreated={(cust) =>
                    setCustomers((prev) =>
                        [...prev, cust].sort((a, b) => a.name.localeCompare(b.name)),
                    )
                }
                onChangeHeaderDiscount={setHeaderDiscount}
                onClose={() => setCheckoutOpen(false)}
                onCheckoutSuccess={handleCheckoutSuccess}
            />

            {/* RECEIPT PREVIEW & OFFLINE ESC/POS MODAL */}
            <ReceiptPreviewModal
                open={activeReceipt !== null}
                transaction={activeReceipt}
                idempotentReplay={receiptReplay}
                receiptConfig={receiptConfig}
                onClose={() => {
                    setActiveReceipt(null);
                    setReceiptReplay(false);
                }}
            />

            {/* VOID TRANSACTION MODAL (OPEN SHIFT ONLY + MANAGER PIN) */}
            <VoidTransactionModal
                open={voidTarget !== null}
                transaction={voidTarget}
                onClose={() => setVoidTarget(null)}
                onVoided={({ transaction: updatedTx, updatedStocks }) => {
                    setRecentTransactions((prev) =>
                        prev.map((t) => (t.id === updatedTx.id ? updatedTx : t)),
                    );
                    if (Object.keys(updatedStocks).length > 0) {
                        setProducts((prev) =>
                            prev.map((p) =>
                                updatedStocks[p.id] !== undefined
                                    ? { ...p, stock_qty: updatedStocks[p.id] }
                                    : p,
                            ),
                        );
                    }
                    showToast(`Nota ${updatedTx.invoice_number} berhasil di-Void.`);
                }}
            />

            {/* PARTIAL / FULL PRORATED RETURN MODAL */}
            <ReturnTransactionModal
                open={returnTarget !== null}
                transaction={returnTarget}
                hasOpenShift={activeShift !== null}
                onClose={() => setReturnTarget(null)}
                onReturned={({ transaction: updatedTx, updatedStocks, returnNumber }) => {
                    setRecentTransactions((prev) =>
                        prev.map((t) => (t.id === updatedTx.id ? updatedTx : t)),
                    );
                    if (Object.keys(updatedStocks).length > 0) {
                        setProducts((prev) =>
                            prev.map((p) =>
                                updatedStocks[p.id] !== undefined
                                    ? { ...p, stock_qty: updatedStocks[p.id] }
                                    : p,
                            ),
                        );
                    }
                    showToast(`Retur ${returnNumber} berhasil diproses.`);
                }}
            />
            <QrisFullscreenModal
                open={qrisDisplayOpen}
                qrisConfig={qrisConfig}
                amount={grandTotal > 0 ? grandTotal : null}
                onClose={() => setQrisDisplayOpen(false)}
            />

            {/* CONTINUOUS 1D CAMERA BARCODE SCANNER */}
            <BarcodeCameraModal
                open={cameraScannerOpen}
                mode="continuous"
                title="Scan Kamera Kasir (Beruntun)"
                lastResolvedLabel={lastCameraLabel}
                onDetected={(code) => handleResolvedBarcodeScan(code)}
                onClose={() => setCameraScannerOpen(false)}
            />

            {/* UNKNOWN / INACTIVE BARCODE LINK & REACTIVATE MODAL */}
            <UnknownBarcodeModal
                open={unknownBarcodeTarget !== null}
                scannedBarcode={unknownBarcodeTarget}
                context="pos"
                products={products}
                inactiveHit={
                    unknownBarcodeTarget
                        ? (inactiveBarcodeMap.get(unknownBarcodeTarget) ?? null)
                        : null
                }
                canManageProducts={canManageProducts}
                onClose={() => setUnknownBarcodeTarget(null)}
                onProductLinked={(updatedProd, targetUnitId, releasedBarcode) => {
                    setProducts((prev) =>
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
                    addProduct(updatedProd, targetUnitId, 1);
                    triggerLineFlash(updatedProd.id, targetUnitId);
                    playScanSuccessBeep();
                    const unitObj = updatedProd.units.find((u) => u.id === targetUnitId);
                    showToast(
                        `Barcode ditautkan & +1 ${updatedProd.name} (${unitObj?.unit_code ?? 'pcs'})`,
                    );
                }}
                onProductReactivated={(reactivatedProd, targetUnitId, reactivatedBarcode) => {
                    setProducts((prev) => {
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
                    addProduct(reactivatedProd, targetUnitId, 1);
                    triggerLineFlash(reactivatedProd.id, targetUnitId);
                    playScanSuccessBeep();
                    showToast(`"${reactivatedProd.name}" diaktifkan & +1 masuk keranjang.`);
                }}
            />
        </AppShell>
    );
}
