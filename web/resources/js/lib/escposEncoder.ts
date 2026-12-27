import { isValidGs1CheckDigit, normalizeBarcode } from '@/lib/barcode';
import type { ReceiptConfig, TransactionReceipt } from '@/types';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const textEncoder = new TextEncoder();

function sanitizeAscii(input: string): string {
    return input
        .normalize('NFKD')
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function formatRp(value: number | string): string {
    const num = Math.round(Number(value) || 0);
    const sign = num < 0 ? '-' : '';
    const formatted = Math.abs(num)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${sign}Rp${formatted}`;
}

function formatQtyText(qtyStr: string): string {
    const num = Number(qtyStr);
    if (!Number.isFinite(num)) {
        return qtyStr;
    }
    return Number.isInteger(num) ? String(num) : num.toFixed(4).replace(/\.?0+$/, '');
}

function formatTimestamp(iso: string | null): string {
    const d = iso ? new Date(iso) : new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function padTwoColumns(left: string, right: string, width: number): string {
    const cleanLeft = sanitizeAscii(left);
    const cleanRight = sanitizeAscii(right);
    const maxLeft = Math.max(4, width - cleanRight.length - 1);
    const trimmedLeft =
        cleanLeft.length > maxLeft ? cleanLeft.slice(0, maxLeft) : cleanLeft;
    const spaces = Math.max(1, width - trimmedLeft.length - cleanRight.length);
    return `${trimmedLeft}${' '.repeat(spaces)}${cleanRight}`;
}

function wrapText(text: string, width: number): string[] {
    const clean = sanitizeAscii(text);
    if (clean.length <= width) {
        return [clean];
    }

    const words = clean.split(' ');
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
        if (!current) {
            current = word.slice(0, width);
        } else if (current.length + 1 + word.length <= width) {
            current += ` ${word}`;
        } else {
            lines.push(current);
            current = word.slice(0, width);
        }
    }

    if (current) {
        lines.push(current);
    }
    return lines;
}

function centerLine(text: string, width: number): string {
    const clean = sanitizeAscii(text).slice(0, width);
    const leftPad = Math.max(0, Math.floor((width - clean.length) / 2));
    return `${' '.repeat(leftPad)}${clean}`;
}

function paymentMethodLabel(method: string): string {
    switch (method) {
        case 'cash':
            return 'TUNAI';
        case 'qris_static':
            return 'QRIS';
        case 'debt':
            return 'KASBON';
        case 'split':
            return 'SPLIT';
        default:
            return method.toUpperCase();
    }
}

export function getColumnsForPaperWidth(paperWidthMm: number): number {
    return paperWidthMm >= 80 ? 48 : 32;
}

/**
 * Generates exact 32-col (58mm) or 48-col (80mm) plain-text thermal receipt preview.
 */
export function formatReceiptPlainText(
    tx: TransactionReceipt,
    config: ReceiptConfig,
    overrideWidthMm?: number,
): string {
    const width = getColumnsForPaperWidth(overrideWidthMm ?? config.paper_width_mm);
    const sep = '-'.repeat(width);
    const doubleSep = '='.repeat(width);
    const lines: string[] = [];

    const headers =
        config.header_lines && config.header_lines.length > 0
            ? config.header_lines
            : [config.store_name || 'MYCASIER STORE'];

    for (const h of headers) {
        for (const wrapped of wrapText(h, width)) {
            lines.push(centerLine(wrapped, width));
        }
    }

    if (config.store_address) {
        for (const wrapped of wrapText(config.store_address, width)) {
            lines.push(centerLine(wrapped, width));
        }
    }
    if (config.store_phone) {
        lines.push(centerLine(`Telp: ${config.store_phone}`, width));
    }

    lines.push(doubleSep);
    lines.push(padTwoColumns(tx.invoice_number, formatTimestamp(tx.transacted_at), width));

    if (config.show_cashier_name) {
        lines.push(padTwoColumns(`Kasir: ${tx.cashier_name}`, paymentMethodLabel(tx.payment_method), width));
    }
    if (tx.customer) {
        lines.push(padTwoColumns(`Plg: ${tx.customer.name}`, tx.customer.is_member ? 'MEMBER' : '', width));
    }

    lines.push(sep);

    for (const item of tx.items) {
        for (const nameLine of wrapText(item.product_name, width)) {
            lines.push(nameLine);
        }
        const qtyUnit = `${formatQtyText(item.qty)} ${item.unit_code} x ${formatRp(item.unit_sell_price)}`;
        lines.push(padTwoColumns(`  ${qtyUnit}`, formatRp(item.line_total), width));
        if (Number(item.discount_amount) > 0) {
            lines.push(padTwoColumns('  Diskon item', `-${formatRp(item.discount_amount)}`, width));
        }
    }

    lines.push(sep);
    lines.push(padTwoColumns('Subtotal', formatRp(tx.subtotal), width));

    if (Number(tx.discount_amount) > 0) {
        lines.push(padTwoColumns('Diskon Nota', `-${formatRp(tx.discount_amount)}`, width));
    }
    if (Number(tx.tax_amount) > 0) {
        lines.push(padTwoColumns('Pajak', formatRp(tx.tax_amount), width));
    }
    if (Number(tx.rounding_amount) !== 0) {
        lines.push(padTwoColumns('Pembulatan', formatRp(tx.rounding_amount), width));
    }

    lines.push(doubleSep);
    lines.push(padTwoColumns('TOTAL', formatRp(tx.grand_total), width));
    lines.push(sep);

    if (Number(tx.paid_cash) > 0) {
        lines.push(padTwoColumns('Tunai Diterima', formatRp(tx.cash_received), width));
        lines.push(padTwoColumns('Kembalian', formatRp(tx.change_amount), width));
    }
    if (Number(tx.paid_qris) > 0) {
        lines.push(padTwoColumns('QRIS', formatRp(tx.paid_qris), width));
        if (tx.qris_buyer_note) {
            lines.push(padTwoColumns('Ref QRIS', tx.qris_buyer_note, width));
        }
    }
    if (Number(tx.debt_amount) > 0) {
        lines.push(padTwoColumns('Masuk Kasbon', formatRp(tx.debt_amount), width));
    }

    if (
        config.show_customer_total_debt &&
        tx.customer &&
        Number(tx.customer.current_debt_balance) > 0
    ) {
        lines.push(sep);
        lines.push(
            padTwoColumns(
                'Total Sisa Kasbon',
                formatRp(tx.customer.current_debt_balance),
                width,
            ),
        );
    }

    lines.push(sep);

    const footers =
        config.footer_lines && config.footer_lines.length > 0
            ? config.footer_lines
            : ['Terima kasih telah berbelanja!'];

    for (const f of footers) {
        for (const wrapped of wrapText(f, width)) {
            lines.push(centerLine(wrapped, width));
        }
    }

    return lines.join('\n');
}

/**
 * Generates clean WhatsApp-shareable receipt text.
 */
export function formatReceiptWhatsApp(
    tx: TransactionReceipt,
    config: ReceiptConfig,
): string {
    const lines: string[] = [];
    lines.push(`*${config.store_name || 'MyCasier Store'}*`);
    if (config.store_address) {
        lines.push(config.store_address);
    }
    lines.push(`No: *${tx.invoice_number}*`);
    lines.push(`Waktu: ${formatTimestamp(tx.transacted_at)}`);
    if (tx.customer) {
        lines.push(`Pelanggan: ${tx.customer.name}`);
    }
    lines.push('------------------------');
    for (const item of tx.items) {
        lines.push(
            `• ${item.product_name} (${formatQtyText(item.qty)} ${item.unit_code} x ${formatRp(item.unit_sell_price)}) = *${formatRp(item.line_total)}*`,
        );
    }
    lines.push('------------------------');
    if (Number(tx.discount_amount) > 0) {
        lines.push(`Diskon: -${formatRp(tx.discount_amount)}`);
    }
    lines.push(`*TOTAL: ${formatRp(tx.grand_total)}*`);
    if (Number(tx.paid_cash) > 0) {
        lines.push(`Tunai: ${formatRp(tx.cash_received)} | Kembali: ${formatRp(tx.change_amount)}`);
    }
    if (Number(tx.paid_qris) > 0) {
        lines.push(`QRIS: ${formatRp(tx.paid_qris)}`);
    }
    if (Number(tx.debt_amount) > 0) {
        lines.push(`Kasbon: ${formatRp(tx.debt_amount)}`);
    }
    if (
        config.show_customer_total_debt &&
        tx.customer &&
        Number(tx.customer.current_debt_balance) > 0
    ) {
        lines.push(`Total Sisa Kasbon: *${formatRp(tx.customer.current_debt_balance)}*`);
    }
    lines.push('');
    lines.push(config.footer_lines?.[0] || 'Terima kasih telah berbelanja!');
    return lines.join('\n');
}

export interface EscPosEncodeOptions {
    paperWidthMm?: number;
    kickDrawer?: boolean;
    cutPaper?: boolean;
    includeQr?: boolean;
}

/**
 * Pure TypeScript ESC/POS binary encoder for 58mm & 80mm thermal printers.
 * Runs 100% locally in the browser without server round-trips.
 */
export function encodeReceiptEscPos(
    tx: TransactionReceipt,
    config: ReceiptConfig,
    options: EscPosEncodeOptions = {},
): Uint8Array {
    const paperWidthMm = options.paperWidthMm ?? config.paper_width_mm;
    const width = getColumnsForPaperWidth(paperWidthMm);
    const shouldKickDrawer =
        options.kickDrawer ?? (config.auto_kick_drawer_on_cash && Number(tx.paid_cash) > 0);
    const shouldCut = options.cutPaper ?? true;
    const includeQr = options.includeQr ?? false;

    const chunks: Uint8Array[] = [];
    const pushBytes = (...bytes: number[]) => chunks.push(new Uint8Array(bytes));
    const pushLine = (text: string) => {
        chunks.push(textEncoder.encode(`${sanitizeAscii(text)}\n`));
    };

    // Initialize printer
    pushBytes(ESC, 0x40);

    // Optional cash drawer kick (ESC p 0 25 250)
    if (shouldKickDrawer) {
        pushBytes(ESC, 0x70, 0x00, 0x19, 0xfa);
    }

    // Header (Center + Bold)
    pushBytes(ESC, 0x61, 0x01); // Center
    pushBytes(ESC, 0x45, 0x01); // Bold ON
    pushBytes(GS, 0x21, 0x01); // Double Height

    const headers =
        config.header_lines && config.header_lines.length > 0
            ? config.header_lines
            : [config.store_name || 'MYCASIER STORE'];

    headers.forEach((h, idx) => {
        if (idx > 0) {
            pushBytes(GS, 0x21, 0x00);
        }
        for (const w of wrapText(h, width)) {
            pushLine(w);
        }
    });

    pushBytes(GS, 0x21, 0x00); // Normal size
    pushBytes(ESC, 0x45, 0x00); // Bold OFF

    if (config.store_address) {
        for (const w of wrapText(config.store_address, width)) {
            pushLine(w);
        }
    }
    if (config.store_phone) {
        pushLine(`Telp: ${config.store_phone}`);
    }

    // Body (Left Align)
    pushBytes(ESC, 0x61, 0x00);
    const sep = '-'.repeat(width);
    const doubleSep = '='.repeat(width);
    pushLine(doubleSep);
    pushLine(padTwoColumns(tx.invoice_number, formatTimestamp(tx.transacted_at), width));

    if (config.show_cashier_name) {
        pushLine(padTwoColumns(`Kasir: ${tx.cashier_name}`, paymentMethodLabel(tx.payment_method), width));
    }
    if (tx.customer) {
        pushLine(padTwoColumns(`Plg: ${tx.customer.name}`, tx.customer.is_member ? 'MEMBER' : '', width));
    }

    pushLine(sep);

    for (const item of tx.items) {
        for (const nameLine of wrapText(item.product_name, width)) {
            pushLine(nameLine);
        }
        const qtyUnit = `${formatQtyText(item.qty)} ${item.unit_code} x ${formatRp(item.unit_sell_price)}`;
        pushLine(padTwoColumns(`  ${qtyUnit}`, formatRp(item.line_total), width));
        if (Number(item.discount_amount) > 0) {
            pushLine(padTwoColumns('  Diskon item', `-${formatRp(item.discount_amount)}`, width));
        }
    }

    pushLine(sep);
    pushLine(padTwoColumns('Subtotal', formatRp(tx.subtotal), width));
    if (Number(tx.discount_amount) > 0) {
        pushLine(padTwoColumns('Diskon Nota', `-${formatRp(tx.discount_amount)}`, width));
    }
    if (Number(tx.tax_amount) > 0) {
        pushLine(padTwoColumns('Pajak', formatRp(tx.tax_amount), width));
    }
    if (Number(tx.rounding_amount) !== 0) {
        pushLine(padTwoColumns('Pembulatan', formatRp(tx.rounding_amount), width));
    }

    pushLine(doubleSep);
    pushBytes(ESC, 0x45, 0x01); // Bold ON
    pushLine(padTwoColumns('TOTAL', formatRp(tx.grand_total), width));
    pushBytes(ESC, 0x45, 0x00); // Bold OFF
    pushLine(sep);

    if (Number(tx.paid_cash) > 0) {
        pushLine(padTwoColumns('Tunai Diterima', formatRp(tx.cash_received), width));
        pushLine(padTwoColumns('Kembalian', formatRp(tx.change_amount), width));
    }
    if (Number(tx.paid_qris) > 0) {
        pushLine(padTwoColumns('QRIS', formatRp(tx.paid_qris), width));
        if (tx.qris_buyer_note) {
            pushLine(padTwoColumns('Ref QRIS', tx.qris_buyer_note, width));
        }
    }
    if (Number(tx.debt_amount) > 0) {
        pushLine(padTwoColumns('Masuk Kasbon', formatRp(tx.debt_amount), width));
    }
    if (
        config.show_customer_total_debt &&
        tx.customer &&
        Number(tx.customer.current_debt_balance) > 0
    ) {
        pushLine(sep);
        pushBytes(ESC, 0x45, 0x01);
        pushLine(padTwoColumns('Total Sisa Kasbon', formatRp(tx.customer.current_debt_balance), width));
        pushBytes(ESC, 0x45, 0x00);
    }

    pushLine(sep);

    // Optional Native ESC/POS QR Code for invoice reference
    if (includeQr) {
        const qrPayload = textEncoder.encode(tx.invoice_number);
        const storeLen = qrPayload.length + 3;
        const pL = storeLen & 0xff;
        const pH = (storeLen >> 8) & 0xff;

        pushBytes(ESC, 0x61, 0x01); // Center
        // Model 2
        pushBytes(GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
        // Module size 4
        pushBytes(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x04);
        // Error correction L
        pushBytes(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x30);
        // Store data
        pushBytes(GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30);
        chunks.push(qrPayload);
        // Print QR
        pushBytes(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
        pushBytes(LF);
    }

    // Footer (Center)
    pushBytes(ESC, 0x61, 0x01);
    const footers =
        config.footer_lines && config.footer_lines.length > 0
            ? config.footer_lines
            : ['Terima kasih telah berbelanja!'];
    for (const f of footers) {
        for (const w of wrapText(f, width)) {
            pushLine(w);
        }
    }

    // Feed 3 lines
    pushBytes(LF, LF, LF);

    if (shouldCut) {
        pushBytes(GS, 0x56, 0x42, 0x00);
    }

    const totalLength = chunks.reduce((sum, arr) => sum + arr.length, 0);
    const merged = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
    }

    return merged;
}

export function buildDrawerKickCommand(): Uint8Array {
    return new Uint8Array([ESC, 0x70, 0x00, 0x19, 0xfa]);
}

export interface EscPosBarcodeLabelOptions {
    productName: string;
    unitCode: string;
    barcode: string;
    sellPrice?: number | string | null;
    showPrice?: boolean;
    storeName?: string | null;
    paperWidthMm?: 58 | 80 | number;
    copies?: number;
    cutPaper?: boolean;
}

/**
 * Encodes 1..100 barcode shelf/item labels using native ESC/POS 1D barcode commands:
 * - GS h (height), GS w (module width), GS H (HRI digits below),
 * - GS k 67 (EAN-13), GS k 68 (EAN-8), or GS k 73 ({B Code 128 fallback).
 */
export function encodeBarcodeLabelsEscPos(
    options: EscPosBarcodeLabelOptions,
): Uint8Array {
    const paperWidthMm = options.paperWidthMm ?? 58;
    const width = getColumnsForPaperWidth(paperWidthMm);
    const copies = Math.max(1, Math.min(100, Math.trunc(options.copies ?? 1)));
    const showPrice = options.showPrice ?? true;
    const shouldCut = options.cutPaper ?? true;
    const normalized =
        normalizeBarcode(options.barcode) ?? sanitizeAscii(options.barcode);

    const chunks: Uint8Array[] = [];
    const pushBytes = (...bytes: number[]) => chunks.push(new Uint8Array(bytes));
    const pushLine = (text: string) => {
        chunks.push(textEncoder.encode(`${sanitizeAscii(text)}\n`));
    };

    // Initialize printer
    pushBytes(ESC, 0x40);

    for (let copy = 0; copy < copies; copy++) {
        pushBytes(ESC, 0x61, 0x01); // Center align

        if (options.storeName) {
            pushLine(options.storeName.slice(0, width));
        }

        // Product Name (Bold, max 2 wrapped lines)
        pushBytes(ESC, 0x45, 0x01);
        const nameLines = wrapText(options.productName, width).slice(0, 2);
        for (const nl of nameLines) {
            pushLine(nl);
        }
        pushBytes(ESC, 0x45, 0x00);

        // Optional Sell Price + Unit line
        const cleanUnit = sanitizeAscii(options.unitCode).toUpperCase() || 'PCS';
        if (showPrice && options.sellPrice !== null && options.sellPrice !== undefined) {
            pushBytes(ESC, 0x45, 0x01);
            pushLine(`${formatRp(options.sellPrice)} / ${cleanUnit}`);
            pushBytes(ESC, 0x45, 0x00);
        } else {
            pushLine(`[${cleanUnit}]`);
        }

        // 1D Barcode configuration
        pushBytes(GS, 0x68, 0x48); // Height = 72 dots
        pushBytes(GS, 0x77, paperWidthMm >= 80 ? 0x03 : 0x02); // Module width 2 (58mm) or 3 (80mm)
        pushBytes(GS, 0x48, 0x02); // Print HRI human-readable characters below barcode

        if (/^\d{13}$/.test(normalized) && isValidGs1CheckDigit(normalized) === true) {
            // GS k 67 12 d1..d12 (JAN13 / EAN-13 Function B; printer appends verified 13th check digit)
            const payload12 = textEncoder.encode(normalized.slice(0, 12));
            pushBytes(GS, 0x6b, 67, payload12.length);
            chunks.push(payload12);
        } else if (/^\d{8}$/.test(normalized) && isValidGs1CheckDigit(normalized) === true) {
            // GS k 68 7 d1..d7 (JAN8 / EAN-8 Function B)
            const payload7 = textEncoder.encode(normalized.slice(0, 7));
            pushBytes(GS, 0x6b, 68, payload7.length);
            chunks.push(payload7);
        } else {
            // GS k 73 n {B <Code128 Subset B ASCII>
            const safeCode = sanitizeAscii(normalized).slice(0, 22) || '000000';
            const escapedBytes: number[] = [0x7b, 0x42]; // "{B"
            for (let i = 0; i < safeCode.length; i++) {
                const ch = safeCode.charCodeAt(i);
                if (ch === 0x7b) {
                    escapedBytes.push(0x7b, 0x7b); // Escape literal '{'
                } else {
                    escapedBytes.push(ch);
                }
            }
            pushBytes(GS, 0x6b, 73, escapedBytes.length, ...escapedBytes);
        }

        pushBytes(LF, LF);

        if (copy < copies - 1) {
            pushLine('-'.repeat(Math.min(width, 24)));
        }
    }

    pushBytes(LF, LF);
    if (shouldCut) {
        pushBytes(GS, 0x56, 0x42, 0x00);
    }

    const totalLength = chunks.reduce((sum, arr) => sum + arr.length, 0);
    const merged = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
    }

    return merged;
}
