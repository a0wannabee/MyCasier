import {
    buildDrawerKickCommand,
    encodeReceiptEscPos,
    formatReceiptPlainText,
    formatReceiptWhatsApp,
} from '@/lib/escposEncoder';
import {
    connectBluetoothPrinter,
    connectSerialPrinter,
    connectUsbPrinter,
    getPrinterCapabilities,
    printReceiptViaBrowser,
    sendEscPosBytes,
    subscribePrinter,
    type PrinterConnectionState,
} from '@/lib/thermalPrinter';
import { cn, formatRupiah } from '@/lib/utils';
import type { ReceiptConfig, TransactionReceipt } from '@/types';
import {
    Bluetooth,
    Cable,
    Check,
    CheckCircle2,
    Copy,
    DoorOpen,
    MessageCircle,
    Printer,
    Usb,
    X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

interface ReceiptPreviewModalProps {
    open: boolean;
    transaction: TransactionReceipt | null;
    idempotentReplay?: boolean;
    receiptConfig: ReceiptConfig;
    onClose: () => void;
}

export function ReceiptPreviewModal({
    open,
    transaction,
    idempotentReplay = false,
    receiptConfig,
    onClose,
}: ReceiptPreviewModalProps) {
    const [paperWidthMm, setPaperWidthMm] = useState<58 | 80>(
        receiptConfig.paper_width_mm >= 80 ? 80 : 58,
    );
    const [printer, setPrinter] = useState<PrinterConnectionState>({
        connected: false,
        transport: 'none',
        deviceName: null,
    });
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [busy, setBusy] = useState(false);

    const caps = useMemo(() => getPrinterCapabilities(), []);

    useEffect(() => {
        return subscribePrinter(setPrinter);
    }, []);

    useEffect(() => {
        setStatusMessage(null);
        setErrorMessage(null);
        setCopied(false);
    }, [transaction?.id, open]);

    const plainText = useMemo(() => {
        if (!transaction) return '';
        return formatReceiptPlainText(transaction, receiptConfig, paperWidthMm);
    }, [transaction, receiptConfig, paperWidthMm]);

    if (!open || !transaction) {
        return null;
    }

    const handleConnectUsb = async () => {
        setBusy(true);
        setErrorMessage(null);
        try {
            const state = await connectUsbPrinter();
            setStatusMessage(`Tersambung ke ${state.deviceName} (WebUSB).`);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Gagal menyambung WebUSB.');
        } finally {
            setBusy(false);
        }
    };

    const handleConnectBle = async () => {
        setBusy(true);
        setErrorMessage(null);
        try {
            const state = await connectBluetoothPrinter();
            setStatusMessage(`Tersambung ke ${state.deviceName} (Bluetooth BLE).`);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Gagal menyambung Bluetooth.');
        } finally {
            setBusy(false);
        }
    };

    const handleConnectSerial = async () => {
        setBusy(true);
        setErrorMessage(null);
        try {
            const state = await connectSerialPrinter(9600);
            setStatusMessage(`Tersambung ke ${state.deviceName} (COM Serial).`);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Gagal menyambung COM Serial.');
        } finally {
            setBusy(false);
        }
    };

    const handlePrintThermal = async () => {
        setBusy(true);
        setErrorMessage(null);
        setStatusMessage(null);
        try {
            const bytes = encodeReceiptEscPos(transaction, receiptConfig, {
                paperWidthMm,
                cutPaper: true,
                kickDrawer:
                    receiptConfig.auto_kick_drawer_on_cash &&
                    Number(transaction.paid_cash) > 0,
            });
            await sendEscPosBytes(bytes);
            setStatusMessage(`Struk (${bytes.length} bytes ESC/POS) terkirim ke ${printer.deviceName}.`);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Gagal mencetak ke printer thermal.');
        } finally {
            setBusy(false);
        }
    };

    const handleKickDrawer = async () => {
        setBusy(true);
        setErrorMessage(null);
        try {
            await sendEscPosBytes(buildDrawerKickCommand());
            setStatusMessage('Sinyal buka laci (ESC p) terkirim.');
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Sambungkan printer thermal dulu.');
        } finally {
            setBusy(false);
        }
    };

    const handleBrowserPrint = () => {
        printReceiptViaBrowser(plainText, paperWidthMm);
        setStatusMessage('Dialog cetak browser dibuka (mode 100% offline).');
    };

    const handleCopyWa = async () => {
        const waText = formatReceiptWhatsApp(transaction, receiptConfig);
        try {
            await navigator.clipboard.writeText(waText);
            setCopied(true);
            setStatusMessage('Teks struk WhatsApp disalin ke clipboard.');
            setTimeout(() => setCopied(false), 2000);
        } catch {
            setErrorMessage('Gagal menyalin teks struk.');
        }
    };

    const handleOpenWhatsApp = () => {
        const waText = encodeURIComponent(formatReceiptWhatsApp(transaction, receiptConfig));
        const phone = transaction.customer?.phone?.replace(/[^\d]/g, '') ?? '';
        const normalizedPhone = phone.startsWith('0') ? `62${phone.slice(1)}` : phone;
        const url = normalizedPhone
            ? `https://wa.me/${normalizedPhone}?text=${waText}`
            : `https://wa.me/?text=${waText}`;
        window.open(url, '_blank', 'noopener,noreferrer');
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div className="bento-card grid max-h-[92vh] w-full max-w-2xl grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-[1fr_260px]">
                {/* Left: Receipt Paper Preview */}
                <div className="flex flex-col">
                    <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="h-4.5 w-4.5" />
                            </span>
                            <div>
                                <h3 className="text-sm font-bold text-foreground">
                                    Transaksi Selesai • {transaction.invoice_number}
                                </h3>
                                <p className="text-[11px] text-muted-foreground">
                                    Total {formatRupiah(Number(transaction.grand_total))}
                                    {Number(transaction.change_amount) > 0 &&
                                        ` • Kembali ${formatRupiah(Number(transaction.change_amount))}`}
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-1 rounded-full bg-surface-subtle p-1">
                            {([58, 80] as const).map((w) => (
                                <button
                                    key={w}
                                    type="button"
                                    onClick={() => setPaperWidthMm(w)}
                                    className={cn(
                                        'rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                                        paperWidthMm === w
                                            ? 'bg-nav-active text-nav-active-foreground'
                                            : 'text-muted-foreground',
                                    )}
                                >
                                    {w}mm
                                </button>
                            ))}
                        </div>
                    </div>

                    {idempotentReplay && (
                        <div className="mb-3 rounded-xl bg-blue-500/12 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300">
                            Proteksi Idempoten aktif: permintaan ganda dideteksi, menampilkan struk asli tanpa memotong stok ulang.
                        </div>
                    )}

                    {/* Thermal Paper Preview Box (Always High-Contrast White) */}
                    <div className="flex flex-1 justify-center overflow-x-auto rounded-2xl border border-border bg-surface-subtle p-4">
                        <div
                            className={cn(
                                'rounded-lg bg-white p-4 text-[#111318] shadow-sm ring-1 ring-black/10',
                                paperWidthMm === 80 ? 'w-full max-w-[380px]' : 'w-[280px]',
                            )}
                        >
                            <pre className="whitespace-pre-wrap font-mono text-[11px] leading-[1.45]">
                                {plainText}
                            </pre>
                        </div>
                    </div>
                </div>

                {/* Right: Offline ESC/POS Controls & Fallback */}
                <div className="flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                Cetak Struk (Offline)
                            </span>
                            <button
                                type="button"
                                onClick={onClose}
                                aria-label="Tutup struk"
                                className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        {/* Connection Badge */}
                        <div className="rounded-2xl border border-border bg-surface-subtle p-3">
                            <p className="text-[11px] font-medium text-muted-foreground">
                                Status Printer Thermal
                            </p>
                            <p className="mt-0.5 text-xs font-semibold text-foreground">
                                {printer.connected
                                    ? `${printer.deviceName} (${printer.transport.toUpperCase()})`
                                    : 'Belum tersambung'}
                            </p>
                            <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                                <button
                                    type="button"
                                    disabled={busy || !caps.webUsb}
                                    onClick={() => void handleConnectUsb()}
                                    className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-border bg-card text-[11px] font-semibold text-foreground hover:bg-surface-subtle disabled:opacity-45"
                                >
                                    <Usb className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                                    <span>WebUSB</span>
                                </button>
                                <button
                                    type="button"
                                    disabled={busy || !caps.webBluetooth}
                                    onClick={() => void handleConnectBle()}
                                    className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-border bg-card text-[11px] font-semibold text-foreground hover:bg-surface-subtle disabled:opacity-45"
                                >
                                    <Bluetooth className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                                    <span>Bluetooth</span>
                                </button>
                                {caps.webSerial && (
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleConnectSerial()}
                                        title="Untuk printer Bluetooth Classic (SPP) atau USB-Serial di Windows tanpa perlu driver POS-58"
                                        className="col-span-2 flex h-10 items-center justify-center gap-1.5 rounded-xl border border-primary/30 bg-primary/8 text-[11px] font-semibold text-primary hover:bg-primary/15 disabled:opacity-45"
                                    >
                                        <Cable className="h-3.5 w-3.5" aria-hidden="true" />
                                        <span>COM / Serial (Bluetooth Windows)</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        {statusMessage && (
                            <p className="rounded-xl bg-emerald-500/12 px-3 py-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                {statusMessage}
                            </p>
                        )}
                        {errorMessage && (
                            <p className="rounded-xl bg-rose-500/12 px-3 py-2 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                                {errorMessage}
                            </p>
                        )}

                        <div className="space-y-2">
                            <button
                                type="button"
                                disabled={busy || !printer.connected}
                                onClick={() => void handlePrintThermal()}
                                className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary text-xs font-semibold text-primary-foreground shadow-sm hover:opacity-95 disabled:opacity-45"
                            >
                                <Printer className="h-4 w-4" />
                                <span>Cetak Thermal ESC/POS</span>
                            </button>

                            <button
                                type="button"
                                onClick={handleBrowserPrint}
                                className="flex h-10 w-full items-center justify-center gap-2 rounded-full border border-border bg-card text-xs font-semibold text-foreground hover:bg-surface-subtle"
                            >
                                <Printer className="h-4 w-4 text-muted-foreground" />
                                <span>Cetak via Browser (Fallback)</span>
                            </button>

                            {printer.connected && (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleKickDrawer()}
                                    className="flex h-9 w-full items-center justify-center gap-1.5 rounded-full border border-border bg-surface-subtle text-[11px] font-semibold text-foreground hover:bg-card"
                                >
                                    <DoorOpen className="h-3.5 w-3.5" />
                                    <span>Buka Laci Kasir (ESC p)</span>
                                </button>
                            )}

                            <div className="grid grid-cols-2 gap-1.5 pt-1">
                                <button
                                    type="button"
                                    onClick={() => void handleCopyWa()}
                                    className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border bg-card text-[11px] font-semibold text-foreground hover:bg-surface-subtle"
                                >
                                    {copied ? (
                                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                                    ) : (
                                        <Copy className="h-3.5 w-3.5" />
                                    )}
                                    <span>{copied ? 'Tersalin' : 'Salin Teks'}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={handleOpenWhatsApp}
                                    className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                    <MessageCircle className="h-3.5 w-3.5" />
                                    <span>WhatsApp</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        className="h-11 w-full rounded-full bg-nav-active text-xs font-semibold text-nav-active-foreground"
                    >
                        Transaksi Baru
                    </button>
                </div>
            </div>
        </div>
    );
}
