export type BarcodeFormatKind = 'empty' | 'ean13' | 'ean8' | 'gtin14' | 'code128';

export interface BarcodeInspection {
    normalized: string | null;
    format: BarcodeFormatKind;
    wasUpca: boolean;
    checkDigitValid: boolean | null;
    expectedCheckDigit: number | null;
    isInternalEan13: boolean;
    warning: string | null;
}

/**
 * Canonicalize raw scanned or typed barcode string (mirrors App\Support\Barcode::normalize).
 */
export function normalizeBarcode(raw: string | null | undefined): string | null {
    if (raw === null || raw === undefined) {
        return null;
    }

    const cleaned = raw.replace(/[\x00-\x1F\x7F]+/g, '');
    let withoutSpaces = cleaned.trim().replace(/\s+/g, '');

    if (!withoutSpaces) {
        return null;
    }

    if (/^[\d-]+$/.test(withoutSpaces) && withoutSpaces.includes('-')) {
        const digitsOnly = withoutSpaces.replace(/-/g, '');
        if (
            digitsOnly.length === 8 ||
            digitsOnly.length === 12 ||
            digitsOnly.length === 13 ||
            digitsOnly.length === 14
        ) {
            withoutSpaces = digitsOnly;
        }
    }

    if (/^\d+$/.test(withoutSpaces)) {
        if (withoutSpaces.length === 12) {
            return `0${withoutSpaces}`;
        }
        return withoutSpaces;
    }

    return withoutSpaces.toUpperCase();
}

/**
 * Compute standard GS1 Modulo-10 check digit for payload digits (without check digit).
 */
export function computeGs1CheckDigit(payloadDigits: string): number | null {
    if (!payloadDigits || !/^\d+$/.test(payloadDigits)) {
        return null;
    }

    let sum = 0;
    let weightThree = true;
    for (let i = payloadDigits.length - 1; i >= 0; i--) {
        const digit = payloadDigits.charCodeAt(i) - 48;
        sum += weightThree ? digit * 3 : digit;
        weightThree = !weightThree;
    }

    return (10 - (sum % 10)) % 10;
}

export function isValidGs1CheckDigit(code: string): boolean | null {
    const trimmed = code.trim();
    if (
        !/^\d+$/.test(trimmed) ||
        ![8, 12, 13, 14].includes(trimmed.length)
    ) {
        return null;
    }

    const payload = trimmed.slice(0, -1);
    const actual = Number(trimmed.slice(-1));
    const expected = computeGs1CheckDigit(payload);
    return expected !== null && actual === expected;
}

export function inspectBarcode(raw: string | null | undefined): BarcodeInspection {
    const compactRaw = raw ? raw.trim().replace(/\s+/g, '') : '';
    const digitsIfHyphenStripped = /^[\d-]+$/.test(compactRaw)
        ? compactRaw.replace(/-/g, '')
        : '';
    const wasUpca =
        (/^\d+$/.test(compactRaw) && compactRaw.length === 12) ||
        (digitsIfHyphenStripped.length === 12);

    const normalized = normalizeBarcode(raw);
    if (!normalized) {
        return {
            normalized: null,
            format: 'empty',
            wasUpca: false,
            checkDigitValid: null,
            expectedCheckDigit: null,
            isInternalEan13: false,
            warning: null,
        };
    }

    if (/^\d+$/.test(normalized)) {
        const len = normalized.length;
        const format: BarcodeFormatKind =
            len === 13
                ? 'ean13'
                : len === 8
                  ? 'ean8'
                  : len === 14
                    ? 'gtin14'
                    : 'code128';

        if (len === 8 || len === 13 || len === 14) {
            const expected = computeGs1CheckDigit(normalized.slice(0, -1));
            const actual = Number(normalized.slice(-1));
            const valid = expected === actual;
            const label = format.toUpperCase();

            return {
                normalized,
                format,
                wasUpca,
                checkDigitValid: valid,
                expectedCheckDigit: expected,
                isInternalEan13:
                    format === 'ean13' && normalized.startsWith('20') && valid,
                warning: valid
                    ? null
                    : `Check digit ${label} tidak cocok (angka terakhir seharusnya ${expected}). Tetap bisa disimpan jika kode internal.`,
            };
        }
    }

    return {
        normalized,
        format: 'code128',
        wasUpca: false,
        checkDigitValid: null,
        expectedCheckDigit: null,
        isInternalEan13: false,
        warning: null,
    };
}

export function buildInternalEan13(sequence: number): string {
    const seq = Math.trunc(sequence);
    if (!Number.isFinite(seq) || seq < 1 || seq > 9_999_999_999) {
        throw new Error('Nomor urut barcode internal tidak valid.');
    }
    const payload = `20${String(seq).padStart(10, '0')}`;
    const check = computeGs1CheckDigit(payload) ?? 0;
    return `${payload}${check}`;
}

// --- Pure SVG 1D Barcode Bit-Pattern Encoder (EAN-13, EAN-8, Code 128B) ---

const EAN_L_CODES = [
    '0001101',
    '0011001',
    '0010011',
    '0111101',
    '0100011',
    '0110001',
    '0101111',
    '0111011',
    '0110111',
    '0001011',
];

const EAN_G_CODES = [
    '0100111',
    '0110011',
    '0011011',
    '0100001',
    '0011101',
    '0111001',
    '0000101',
    '0010001',
    '0001001',
    '0010111',
];

const EAN_R_CODES = [
    '1110010',
    '1100110',
    '1101100',
    '1000010',
    '1011100',
    '1001110',
    '1010000',
    '1000100',
    '1001000',
    '1110100',
];

const EAN13_PARITY = [
    'LLLLLL',
    'LLGLGG',
    'LLGGLG',
    'LLGGGL',
    'LGLLGG',
    'LGGLLG',
    'LGGGLL',
    'LGLGLG',
    'LGLGGL',
    'LGGLGL',
];

const CODE128_PATTERNS = [
    '11011001100', '11001101100', '11001100110', '10010011000', '10010001100',
    '10001001100', '10011001000', '10011000100', '10001100100', '11001001000',
    '11001000100', '11000100100', '10110011100', '10011011100', '10011001110',
    '10111001100', '10011101100', '10011100110', '11001110010', '11001011100',
    '11001001110', '11011100100', '11001110100', '11101101110', '11101001100',
    '11100101100', '11100100110', '11101100100', '11100110100', '11100110010',
    '11011011000', '11011000110', '11000110110', '10100011000', '10001011000',
    '10001000110', '10110001000', '10001101000', '10001100010', '11010001000',
    '11000101000', '11000100010', '10110111000', '10110001110', '10001101110',
    '10111011000', '10111000110', '10001110110', '11101110110', '11010001110',
    '11000101110', '11011101000', '11011100010', '11011101110', '11101011000',
    '11101000110', '11100010110', '11101101000', '11101100010', '11100011010',
    '11101111010', '11001000010', '11110001010', '10100110000', '10100001100',
    '10010110000', '10010000110', '10000101100', '10000100110', '10110010000',
    '10110000100', '10011010000', '10011000010', '10000110100', '10000110010',
    '11000010010', '11001010000', '11110111010', '11000010100', '10001111010',
    '10100111100', '10010111100', '10010011110', '10111100100', '10011110100',
    '10011110010', '11110100100', '11110010100', '11110010010', '11011011110',
    '11011110110', '11110110110', '10101111000', '10100011110', '10001011110',
    '10111101000', '10111100010', '11110101000', '11110100010', '10111011110',
    '10111101110', '11101011110', '11110101110', '11010000100', '11010010000',
    '11010011100', '1100011101011',
];

/**
 * Generates exact binary bar bitstring ('1' = black module, '0' = white module)
 * for rendering crisp offline SVG labels (EAN-13, EAN-8, or Code 128B fallback).
 */
export function encodeBarcodeBitPattern(rawCode: string): {
    bits: string;
    displayCode: string;
    symbology: 'ean13' | 'ean8' | 'code128';
} {
    const normalized = normalizeBarcode(rawCode) ?? rawCode.trim();

    // 1. Valid EAN-13
    if (/^\d{13}$/.test(normalized) && isValidGs1CheckDigit(normalized)) {
        const first = Number(normalized[0]);
        const parity = EAN13_PARITY[first];
        let bits = '101';
        for (let i = 0; i < 6; i++) {
            const digit = Number(normalized[i + 1]);
            bits += parity[i] === 'L' ? EAN_L_CODES[digit] : EAN_G_CODES[digit];
        }
        bits += '01010';
        for (let i = 0; i < 6; i++) {
            const digit = Number(normalized[i + 7]);
            bits += EAN_R_CODES[digit];
        }
        bits += '101';
        return { bits, displayCode: normalized, symbology: 'ean13' };
    }

    // 2. Valid EAN-8
    if (/^\d{8}$/.test(normalized) && isValidGs1CheckDigit(normalized)) {
        let bits = '101';
        for (let i = 0; i < 4; i++) {
            bits += EAN_L_CODES[Number(normalized[i])];
        }
        bits += '01010';
        for (let i = 4; i < 8; i++) {
            bits += EAN_R_CODES[Number(normalized[i])];
        }
        bits += '101';
        return { bits, displayCode: normalized, symbology: 'ean8' };
    }

    // 3. Fallback: Code 128 Subset B (supports any printable ASCII 32..126)
    const safeAscii = normalized.replace(/[^\x20-\x7E]/g, '') || '000000';
    let checksum = 104; // Start Code B
    let bits = CODE128_PATTERNS[104];

    for (let i = 0; i < safeAscii.length; i++) {
        const val = safeAscii.charCodeAt(i) - 32;
        checksum += val * (i + 1);
        bits += CODE128_PATTERNS[val];
    }

    const checkSymbol = checksum % 103;
    bits += CODE128_PATTERNS[checkSymbol];
    bits += CODE128_PATTERNS[106]; // Stop pattern

    return { bits, displayCode: safeAscii, symbology: 'code128' };
}
