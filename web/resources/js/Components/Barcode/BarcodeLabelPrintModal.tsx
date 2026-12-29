import { encodeBarcodeBitPattern, normalizeBarcode } from '@/lib/barcode';
import { encodeBarcodeLabelsEscPos } from '@/lib/escposEncoder';
import {
    connectBluetoothPrinter,
    connectSerialPrinter,
    connectUsbPrinter,
    getPrinterCapabilities,
    sendEscPosBytes,
    subscribePrinter,
    type PrinterConnectionState,
} from '@/lib/thermalPrinter';
import { cn, formatRupiah } from '@/lib/utils';
import {
    Bluetooth,
    Cable,
    Printer,
    Tag,
    Usb,
    X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

export type LabelMediaPreset =
    | 'sticker_40x30'
    | 'sticker_33x15'
    | 'thermal_58'
    | 'thermal_80'
    | 'a4_grid';

export interface BarcodeLabelTarget {
    productName: string;
    sku?: string;
    unitCode: string;
    barcode: string;
    sellPrice: number;
    storeName?: string | null;
}

interface BarcodeLabelPrintModalProps {
    open: boolean;
    target: BarcodeLabelTarget | null;
    onClose: () => void;
}

function buildBarcodeBarsSvgMarkup(
    bits: string,
    heightPx: number,
): { svgInnerRects: string; totalModules: number } {
    const quietZone = 7;
    const totalModules = bits.length + quietZone * 2;
    const rects: string[] = [];

    let i = 0;
    while (i < bits.length) {
        if (bits[i] === '1') {
            let run = 1;
            while (i + run < bits.length && bits[i + run] === '1') {
                run++;
            }
            rects.push(
                `<rect x="${quietZone + i}" y="0" width="${run}" height="${heightPx}" fill="#000000" />`,
            );
            i += run;
        } else {
            i++;
        }
    }

    return { svgInnerRects: rects.join(''), totalModules };
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export function BarcodeLabelPrintModal({
    open,
    target,
    onClose,
}: BarcodeLabelPrintModalProps) {
    const [media, setMedia] = useState<LabelMediaPreset>('sticker_40x30');
    const [copies, setCopies] = useState<number>(1);
    const [showPrice, setShowPrice] = useState<boolean>(true);
    const [printingEscPos, setPrintingEscPos] = useState(false);
    const [statusMsg, setStatusMsg] = useState<string | null>(null);

    const [printer, setPrinter] = useState<PrinterConnectionState>({
        connected: false,
        transport: 'none',
        deviceName: null,
    });

    useEffect(() => {
        return subscribePrinter(setPrinter);
    }, []);

    useEffect(() => {
        if (open) {
            setStatusMsg(null);
            setCopies(1);
        }
    }, [open, target?.barcode]);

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

    const encoded = useMemo(() => {
        if (!target) return null;
        return encodeBarcodeBitPattern(target.barcode);
    }, [target]);

    const svgBars = useMemo(() => {
        if (!encoded) return null;
        return buildBarcodeBarsSvgMarkup(encoded.bits, 52);
    }, [encoded]);

    if (!open || !target || !encoded || !svgBars) {
        return null;
    }

    const capabilities = getPrinterCapabilities();
    const normalizedCode = normalizeBarcode(target.barcode) ?? target.barcode;
    const clampedCopies = Math.max(1, Math.min(100, copies || 1));

    const handleDirectEscPosPrint = async () => {
        setPrintingEscPos(true);
        setStatusMsg(null);
        try {
            const widthMm = media === 'thermal_80' ? 80 : 58;
            const bytes = encodeBarcodeLabelsEscPos({
                productName: target.productName,
                unitCode: target.unitCode,
                barcode: normalizedCode,
                sellPrice: target.sellPrice,
                showPrice,
                storeName: target.storeName ?? null,
                paperWidthMm: widthMm,
                copies: clampedCopies,
                cutPaper: true,
            });
            await sendEscPosBytes(bytes);
            setStatusMsg(
                `${clampedCopies} label berhasil dikirim ke ${printer.deviceName ?? 'printer thermal'}.`,
            );
        } catch (err) {
            setStatusMsg(
                err instanceof Error
                    ? err.message
                    : 'Gagal mengirim perintah ESC/POS ke printer.',
            );
        } finally {
            setPrintingEscPos(false);
        }
    };

    const handleBrowserSvgPrint = () => {
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        document.body.appendChild(iframe);

        const doc = iframe.contentWindow?.document;
        if (!doc) {
            document.body.removeChild(iframe);
            return;
        }

        const priceText = showPrice
            ? `${formatRupiah(target.sellPrice)} / ${target.unitCode.toUpperCase()}`
            : target.unitCode.toUpperCase();

        const singleLabelHtml = `
            <div class="label-box">
                <div class="prod-name">${escapeHtml(target.productName)}</div>
                <div class="prod-price">${escapeHtml(priceText)}</div>
                <svg class="barcode-svg" viewBox="0 0 ${svgBars.totalModules} 52" preserveAspectRatio="none" shape-rendering="crispEdges">
                    <rect x="0" y="0" width="${svgBars.totalModules}" height="52" fill="#ffffff" />
                    ${svgBars.svgInnerRects}
                </svg>
                <div class="barcode-digits">${escapeHtml(encoded.displayCode)}</div>
            </div>
        `;

        const repeatedHtml = Array.from({ length: clampedCopies })
            .map(() => singleLabelHtml)
            .join('');

        let pageCss = '';
        if (media === 'sticker_40x30') {
            pageCss = `
                @page { size: 40mm 30mm; margin: 0; }
                body { margin: 0; padding: 0; }
                .sheet { display: block; }
                .label-box {
                    width: 40mm; height: 30mm; box-sizing: border-box;
                    padding: 1.8mm 2mm; display: flex; flex-direction: column;
                    align-items: center; justify-content: center; text-align: center;
                    page-break-after: always; overflow: hidden;
                }
                .prod-name { font-size: 7.5pt; font-weight: 700; line-height: 1.15; max-height: 18pt; overflow: hidden; }
                .prod-price { font-size: 8pt; font-weight: 800; margin: 0.6mm 0; }
                .barcode-svg { width: 35mm; height: 11.5mm; display: block; }
                .barcode-digits { font-family: 'Courier New', monospace; font-size: 7.5pt; font-weight: 700; letter-spacing: 0.6px; margin-top: 0.4mm; }
            `;
        } else if (media === 'sticker_33x15') {
            pageCss = `
                @page { size: 33mm 15mm; margin: 0; }
                body { margin: 0; padding: 0; }
                .sheet { display: block; }
                .label-box {
                    width: 33mm; height: 15mm; box-sizing: border-box;
                    padding: 0.8mm 1.5mm; display: flex; flex-direction: column;
                    align-items: center; justify-content: center; text-align: center;
                    page-break-after: always; overflow: hidden;
                }
                .prod-name { font-size: 5.8pt; font-weight: 700; white-space: nowrap; max-width: 30mm; overflow: hidden; text-overflow: ellipsis; }
                .prod-price { font-size: 6pt; font-weight: 800; }
                .barcode-svg { width: 29mm; height: 6.2mm; display: block; }
                .barcode-digits { font-family: 'Courier New', monospace; font-size: 5.8pt; font-weight: 700; }
            `;
        } else if (media === 'a4_grid') {
            pageCss = `
                @page { size: A4 portrait; margin: 8mm; }
                body { margin: 0; padding: 0; }
                .sheet {
                    display: grid;
                    grid-template-columns: repeat(4, 1fr);
                    gap: 2.5mm;
                }
                .label-box {
                    height: 26.5mm; box-sizing: border-box;
                    border: 0.25mm dashed #bbb; border-radius: 1.5mm;
                    padding: 1.5mm 2mm; display: flex; flex-direction: column;
                    align-items: center; justify-content: center; text-align: center;
                    break-inside: avoid; overflow: hidden;
                }
                .prod-name { font-size: 7pt; font-weight: 700; line-height: 1.15; max-height: 16pt; overflow: hidden; }
                .prod-price { font-size: 7.5pt; font-weight: 800; margin: 0.5mm 0; }
                .barcode-svg { width: 38mm; height: 10.5mm; display: block; }
                .barcode-digits { font-family: 'Courier New', monospace; font-size: 7pt; font-weight: 700; letter-spacing: 0.5px; }
            `;
        } else {
            const wMm = media === 'thermal_80' ? 80 : 58;
            const barW = media === 'thermal_80' ? 62 : 46;
            pageCss = `
                @page { size: ${wMm}mm auto; margin: 1.5mm; }
                body { margin: 0; padding: 0; }
                .sheet { display: flex; flex-direction: column; gap: 3mm; }
                .label-box {
                    width: 100%; box-sizing: border-box;
                    border-bottom: 0.3mm dashed #999;
                    padding: 2mm 1mm 3mm; display: flex; flex-direction: column;
                    align-items: center; text-align: center;
                }
                .prod-name { font-size: 9pt; font-weight: 700; line-height: 1.2; }
                .prod-price { font-size: 9.5pt; font-weight: 800; margin: 1mm 0; }
                .barcode-svg { width: ${barW}mm; height: 14mm; display: block; }
                .barcode-digits { font-family: 'Courier New', monospace; font-size: 8.5pt; font-weight: 700; letter-spacing: 1px; margin-top: 0.8mm; }
            `;
        }

        doc.open();
        doc.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Label Barcode - ${escapeHtml(target.productName)}</title>
<style>
body { font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; }
${pageCss}
</style>
</head>
<body>
<div class="sheet">${repeatedHtml}</div>
</body>
</html>`);
        doc.close();

        window.setTimeout(() => {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
            window.setTimeout(() => {
                if (iframe.parentNode) {
                    iframe.parentNode.removeChild(iframe);
                }
            }, 1400);
        }, 160);
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="barcode-label-print-title"
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-2 backdrop-blur-xs sm:items-center sm:p-4"
        >
            <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-[22px] border border-border bg-card p-5 shadow-xl">
                <div className="mb-4 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                        <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-primary/12 text-primary">
                            <Tag className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div>
                            <h3
                                id="barcode-label-print-title"
                                className="text-base font-bold text-foreground"
                            >
                                Cetak Label Barcode
                            </h3>
                            <p className="text-xs text-muted-foreground">
                                {target.productName} ({target.unitCode.toUpperCase()})
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Tutup dialog cetak label"
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-border text-muted-foreground hover:text-foreground"
                    >
                        <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                </div>

                {/* Live Crisp Vector SVG Label Preview */}
                <div className="mb-4 flex flex-col items-center justify-center rounded-2xl border border-border bg-white p-4 text-black shadow-inner">
                    <p className="max-w-xs truncate text-center text-xs font-bold">
                        {target.productName}
                    </p>
                    <p className="mt-0.5 text-center text-xs font-extrabold">
                        {showPrice
                            ? `${formatRupiah(target.sellPrice)} / ${target.unitCode.toUpperCase()}`
                            : `[${target.unitCode.toUpperCase()}]`}
                    </p>
                    <svg
                        viewBox={`0 0 ${svgBars.totalModules} 52`}
                        preserveAspectRatio="none"
                        shapeRendering="crispEdges"
                        className="mt-2 h-14 w-56"
                    >
                        <rect
                            x={0}
                            y={0}
                            width={svgBars.totalModules}
                            height={52}
                            fill="#ffffff"
                        />
                        {encoded.bits.split('').map((bit, idx) =>
                            bit === '1' ? (
                                <rect
                                    key={idx}
                                    x={7 + idx}
                                    y={0}
                                    width={1}
                                    height={52}
                                    fill="#000000"
                                />
                            ) : null,
                        )}
                    </svg>
                    <p className="mt-1 font-mono text-xs font-bold tracking-widest">
                        {encoded.displayCode}
                    </p>
                </div>

                {/* Settings */}
                <div className="space-y-3.5">
                    <div>
                        <label className="mb-1.5 block text-xs font-semibold text-foreground">
                            Ukuran Kertas / Stiker Label
                        </label>
                        <select
                            value={media}
                            onChange={(e) => setMedia(e.target.value as LabelMediaPreset)}
                            className="h-10 w-full rounded-xl border border-border bg-surface-subtle px-3 text-xs font-semibold text-foreground focus:border-primary focus:outline-none"
                        >
                            <option value="sticker_40x30">
                                Stiker Label Thermal 40 × 30 mm (1 Kolom Gap)
                            </option>
                            <option value="sticker_33x15">
                                Stiker Label Kecil 33 × 15 mm
                            </option>
                            <option value="thermal_58">
                                Kertas Struk Kasir Thermal 58 mm (ESC/POS / Label Rak)
                            </option>
                            <option value="thermal_80">
                                Kertas Struk Kasir Thermal 80 mm (ESC/POS / Label Rak)
                            </option>
                            <option value="a4_grid">
                                Kertas Stiker Lembaran A4 (Grid 4 × 10 = 40 Stiker)
                            </option>
                        </select>
                    </div>

                    <div className="flex flex-wrap items-end justify-between gap-3">
                        <div>
                            <label className="mb-1 block text-xs font-semibold text-foreground">
                                Jumlah Copy Label (1–100)
                            </label>
                            <div className="flex items-center gap-1.5">
                                <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    value={copies}
                                    onChange={(e) =>
                                        setCopies(
                                            Math.max(
                                                1,
                                                Math.min(100, Number(e.target.value) || 1),
                                            ),
                                        )
                                    }
                                    className="h-9 w-20 rounded-xl border border-border bg-surface-subtle px-2.5 text-center font-mono text-xs font-bold"
                                />
                                {[1, 5, 10, 20, 40].map((preset) => (
                                    <button
                                        key={preset}
                                        type="button"
                                        onClick={() => setCopies(preset)}
                                        className={cn(
                                            'h-9 rounded-xl border px-2.5 font-mono text-xs font-semibold transition-colors',
                                            copies === preset
                                                ? 'border-primary bg-primary/12 text-primary'
                                                : 'border-border bg-card text-muted-foreground hover:text-foreground',
                                        )}
                                    >
                                        {preset}x
                                    </button>
                                ))}
                            </div>
                        </div>

                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-semibold text-foreground">
                            <input
                                type="checkbox"
                                checked={showPrice}
                                onChange={(e) => setShowPrice(e.target.checked)}
                                className="h-4 w-4 accent-primary"
                            />
                            <span>Tampilkan Harga di Label</span>
                        </label>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                        Matikan "Tampilkan Harga" untuk barang kemasan yang harga jualnya sering naik-turun agar stiker tidak perlu diganti.
                    </p>

                    {statusMsg && (
                        <div className="rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary">
                            {statusMsg}
                        </div>
                    )}

                    {/* Printer Connection Quick Buttons if Thermal */}
                    {!printer.connected &&
                        (capabilities.webUsb ||
                            capabilities.webBluetooth ||
                            capabilities.webSerial) && (
                            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface-subtle p-3">
                                <span className="text-[11px] font-medium text-muted-foreground">
                                    Printer ESC/POS langsung:
                                </span>
                                {capabilities.webUsb && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            void connectUsbPrinter().catch((e: Error) =>
                                                setStatusMsg(e.message),
                                            )
                                        }
                                        className="inline-flex h-9 items-center gap-1 rounded-full border border-border bg-card px-3 text-[11px] font-semibold text-foreground hover:bg-surface-subtle"
                                    >
                                        <Usb className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                                        <span>Sambung USB</span>
                                    </button>
                                )}
                                {capabilities.webBluetooth && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            void connectBluetoothPrinter().catch((e: Error) =>
                                                setStatusMsg(e.message),
                                            )
                                        }
                                        className="inline-flex h-9 items-center gap-1 rounded-full border border-border bg-card px-3 text-[11px] font-semibold text-foreground hover:bg-surface-subtle"
                                    >
                                        <Bluetooth className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                                        <span>Sambung Bluetooth</span>
                                    </button>
                                )}
                                {capabilities.webSerial && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            void connectSerialPrinter(9600).catch((e: Error) =>
                                                setStatusMsg(e.message),
                                            )
                                        }
                                        className="inline-flex h-9 items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-3 text-[11px] font-semibold text-primary hover:bg-primary/18"
                                    >
                                        <Cable className="h-3.5 w-3.5" aria-hidden="true" />
                                        <span>COM / Serial</span>
                                    </button>
                                )}
                            </div>
                        )}

                    {/* Print Actions */}
                    <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                        <button
                            type="button"
                            onClick={handleBrowserSvgPrint}
                            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground shadow-sm hover:opacity-95"
                        >
                            <Printer className="h-4 w-4" />
                            <span>Cetak Stiker / Print Browser (SVG)</span>
                        </button>

                        <button
                            type="button"
                            disabled={!printer.connected || printingEscPos}
                            onClick={() => void handleDirectEscPosPrint()}
                            title={
                                printer.connected
                                    ? `Cetak langsung ke ${printer.deviceName}`
                                    : 'Sambungkan printer thermal USB/Bluetooth terlebih dahulu'
                            }
                            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-nav-active px-4 text-xs font-bold text-nav-active-foreground shadow-sm hover:opacity-90 disabled:opacity-45"
                        >
                            <Tag className="h-4 w-4" />
                            <span>
                                {printingEscPos
                                    ? 'Mencetak...'
                                    : 'Cetak Thermal ESC/POS (GS k)'}
                            </span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
