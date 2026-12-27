import { isValidGs1CheckDigit, normalizeBarcode } from '@/lib/barcode';

/**
 * Pure TypeScript zero-CDN offline 1D scanline barcode decoder (EAN-13, UPC-A, EAN-8, Code 128).
 * Used automatically when browser lacks native window.BarcodeDetector (e.g. Chrome Windows/Linux or Firefox).
 */

// Edge-to-similar-edge (AT1, AT2) lookup table for EAN/UPC digits: key = `${at1},${at2}`
// L-codes and R-codes share identical (AT1, AT2) pairs except for ambiguity in {1,7} and {2,8} resolved by bar ratio.
function decodeEanDigit(
    r0: number,
    r1: number,
    r2: number,
    r3: number,
    isLeft: boolean,
): { digit: number; parity: 'L' | 'G' | 'R' } | null {
    const total = r0 + r1 + r2 + r3;
    if (total <= 0) {
        return null;
    }

    // Check individual module bounds (each bar is 1..4 modules of total/7)
    const unit = total / 7;
    if (
        r0 < unit * 0.42 ||
        r1 < unit * 0.42 ||
        r2 < unit * 0.42 ||
        r3 < unit * 0.42 ||
        r0 > unit * 4.65 ||
        r1 > unit * 4.65 ||
        r2 > unit * 4.65 ||
        r3 > unit * 4.65
    ) {
        return null;
    }

    const at1 = Math.round(((r0 + r1) * 7) / total);
    const at2 = Math.round(((r1 + r2) * 7) / total);

    // Canonical module widths for L, G, R digits 0..9
    const L: ReadonlyArray<[number, number, number, number]> = [
        [3, 2, 1, 1],
        [2, 2, 2, 1],
        [2, 1, 2, 2],
        [1, 4, 1, 1],
        [1, 1, 3, 2],
        [1, 2, 3, 1],
        [1, 1, 1, 4],
        [1, 3, 1, 2],
        [1, 2, 1, 3],
        [3, 1, 1, 2],
    ];
    const G: ReadonlyArray<[number, number, number, number]> = [
        [1, 1, 2, 3],
        [1, 2, 2, 2],
        [2, 2, 1, 2],
        [1, 1, 4, 1],
        [2, 3, 1, 1],
        [1, 3, 2, 1],
        [4, 1, 1, 1],
        [2, 1, 3, 1],
        [3, 1, 2, 1],
        [2, 1, 1, 3],
    ];

    let bestDigit = -1;
    let bestParity: 'L' | 'G' | 'R' = isLeft ? 'L' : 'R';
    let bestErr = 0.62; // Max normalized L1 error threshold

    const scoreCandidate = (
        pattern: [number, number, number, number],
        digit: number,
        parity: 'L' | 'G' | 'R',
    ) => {
        if (pattern[0] + pattern[1] !== at1 && Math.abs((r0 + r1) / unit - (pattern[0] + pattern[1])) > 0.7) {
            return;
        }
        if (pattern[1] + pattern[2] !== at2 && Math.abs((r1 + r2) / unit - (pattern[1] + pattern[2])) > 0.7) {
            return;
        }
        const err =
            (Math.abs(r0 / unit - pattern[0]) +
                Math.abs(r1 / unit - pattern[1]) +
                Math.abs(r2 / unit - pattern[2]) +
                Math.abs(r3 / unit - pattern[3])) /
            7;
        if (err < bestErr) {
            bestErr = err;
            bestDigit = digit;
            bestParity = parity;
        }
    };

    if (isLeft) {
        for (let d = 0; d <= 9; d++) {
            scoreCandidate(L[d], d, 'L');
            scoreCandidate(G[d], d, 'G');
        }
    } else {
        // Right-hand R codes have identical bar widths to L codes (inverted black/white, starting on black)
        for (let d = 0; d <= 9; d++) {
            scoreCandidate(L[d], d, 'R');
        }
    }

    return bestDigit >= 0 ? { digit: bestDigit, parity: bestParity } : null;
}

const PARITY_TO_FIRST_DIGIT: Record<string, number> = {
    LLLLLL: 0,
    LLGLGG: 1,
    LLGGLG: 2,
    LLGGGL: 3,
    LGLLGG: 4,
    LGGLLG: 5,
    LGGGLL: 6,
    LGLGLG: 7,
    LGLGGL: 8,
    LGGLGL: 9,
};

function isUniformGuard(runs: number[], offset: number, count: number): number | null {
    let sum = 0;
    for (let i = 0; i < count; i++) {
        sum += runs[offset + i];
    }
    const avg = sum / count;
    if (avg < 0.75) {
        return null;
    }
    for (let i = 0; i < count; i++) {
        if (Math.abs(runs[offset + i] - avg) > avg * 0.65) {
            return null;
        }
    }
    return avg;
}

function tryDecodeEan13FromRuns(runs: number[], firstIsBlack: boolean): string | null {
    const startParity = firstIsBlack ? 0 : 1;
    for (let s = startParity; s + 58 < runs.length; s += 2) {
        const startUnit = isUniformGuard(runs, s, 3);
        if (startUnit === null) {
            continue;
        }
        // Left quiet zone check
        if (s > 0 && runs[s - 1] < startUnit * 2.1) {
            continue;
        }

        const centerUnit = isUniformGuard(runs, s + 27, 5);
        if (centerUnit === null || Math.abs(centerUnit - startUnit) > startUnit * 0.5) {
            continue;
        }

        const endUnit = isUniformGuard(runs, s + 56, 3);
        if (endUnit === null || Math.abs(endUnit - startUnit) > startUnit * 0.5) {
            continue;
        }
        // Right quiet zone check
        if (s + 59 < runs.length && runs[s + 59] < endUnit * 2.1) {
            continue;
        }

        let parityStr = '';
        let digits = '';
        let ok = true;

        for (let i = 0; i < 6; i++) {
            const idx = s + 3 + i * 4;
            const res = decodeEanDigit(runs[idx], runs[idx + 1], runs[idx + 2], runs[idx + 3], true);
            if (!res) {
                ok = false;
                break;
            }
            parityStr += res.parity;
            digits += String(res.digit);
        }

        if (!ok) {
            continue;
        }

        const firstDigit = PARITY_TO_FIRST_DIGIT[parityStr];
        if (firstDigit === undefined) {
            continue;
        }

        for (let i = 0; i < 6; i++) {
            const idx = s + 32 + i * 4;
            const res = decodeEanDigit(runs[idx], runs[idx + 1], runs[idx + 2], runs[idx + 3], false);
            if (!res) {
                ok = false;
                break;
            }
            digits += String(res.digit);
        }

        if (!ok) {
            continue;
        }

        const fullCode = `${firstDigit}${digits}`;
        if (isValidGs1CheckDigit(fullCode) === true) {
            return fullCode;
        }
    }
    return null;
}

function tryDecodeEan8FromRuns(runs: number[], firstIsBlack: boolean): string | null {
    const startParity = firstIsBlack ? 0 : 1;
    for (let s = startParity; s + 42 < runs.length; s += 2) {
        const startUnit = isUniformGuard(runs, s, 3);
        if (startUnit === null) {
            continue;
        }
        if (s > 0 && runs[s - 1] < startUnit * 2.1) {
            continue;
        }

        const centerUnit = isUniformGuard(runs, s + 19, 5);
        if (centerUnit === null || Math.abs(centerUnit - startUnit) > startUnit * 0.5) {
            continue;
        }

        const endUnit = isUniformGuard(runs, s + 40, 3);
        if (endUnit === null || Math.abs(endUnit - startUnit) > startUnit * 0.5) {
            continue;
        }
        if (s + 43 < runs.length && runs[s + 43] < endUnit * 2.1) {
            continue;
        }

        let digits = '';
        let ok = true;

        for (let i = 0; i < 4; i++) {
            const idx = s + 3 + i * 4;
            const res = decodeEanDigit(runs[idx], runs[idx + 1], runs[idx + 2], runs[idx + 3], true);
            if (!res || res.parity !== 'L') {
                ok = false;
                break;
            }
            digits += String(res.digit);
        }
        if (!ok) {
            continue;
        }

        for (let i = 0; i < 4; i++) {
            const idx = s + 24 + i * 4;
            const res = decodeEanDigit(runs[idx], runs[idx + 1], runs[idx + 2], runs[idx + 3], false);
            if (!res) {
                ok = false;
                break;
            }
            digits += String(res.digit);
        }
        if (!ok) {
            continue;
        }

        if (isValidGs1CheckDigit(digits) === true) {
            return digits;
        }
    }
    return null;
}

const CODE128_WIDTHS: ReadonlyArray<string> = [
    '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
    '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
    '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
    '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
    '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
    '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
    '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
    '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
    '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
    '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
    '114131', '311141', '411131', '211412', '211214', '211232',
];

function decodeCode128Symbol(runs: number[], offset: number): number {
    let total = 0;
    for (let i = 0; i < 6; i++) {
        total += runs[offset + i];
    }
    const unit = total / 11;
    if (unit < 0.7) {
        return -1;
    }

    let bestSym = -1;
    let bestErr = 0.45;

    for (let sym = 0; sym < CODE128_WIDTHS.length; sym++) {
        const pat = CODE128_WIDTHS[sym];
        let err = 0;
        let validBars = true;
        for (let i = 0; i < 6; i++) {
            const diff = Math.abs(runs[offset + i] / unit - (pat.charCodeAt(i) - 48));
            if (diff > 0.75) {
                validBars = false;
                break;
            }
            err += diff;
        }
        if (!validBars) {
            continue;
        }
        err /= 11;
        if (err < bestErr) {
            bestErr = err;
            bestSym = sym;
        }
    }
    return bestSym;
}

function isCode128Stop(runs: number[], offset: number): boolean {
    if (offset + 6 >= runs.length) {
        return false;
    }
    let total = 0;
    for (let i = 0; i < 7; i++) {
        total += runs[offset + i];
    }
    const unit = total / 13;
    if (unit < 0.7) {
        return false;
    }
    // Right quiet zone check after 7-bar Stop pattern
    if (offset + 7 < runs.length && runs[offset + 7] < unit * 4.2) {
        return false;
    }
    const stopPat = [2, 3, 3, 1, 1, 1, 2];
    let err = 0;
    for (let i = 0; i < 7; i++) {
        const diff = Math.abs(runs[offset + i] / unit - stopPat[i]);
        if (diff > 0.75) {
            return false;
        }
        err += diff;
    }
    return err / 13 < 0.45;
}

function tryDecodeCode128FromRuns(runs: number[], firstIsBlack: boolean): string | null {
    const startParity = firstIsBlack ? 0 : 1;
    for (let s = startParity; s + 18 < runs.length; s += 2) {
        const startSym = decodeCode128Symbol(runs, s);
        if (startSym !== 103 && startSym !== 104 && startSym !== 105) {
            continue;
        }

        const startModule =
            (runs[s] + runs[s + 1] + runs[s + 2] + runs[s + 3] + runs[s + 4] + runs[s + 5]) / 11;
        if (s > 0 && runs[s - 1] < startModule * 4.5) {
            continue;
        }

        const symbols: number[] = [];
        let cursor = s + 6;
        let foundStop = false;

        while (cursor + 6 < runs.length && symbols.length <= 42) {
            if (isCode128Stop(runs, cursor)) {
                foundStop = true;
                break;
            }
            const sym = decodeCode128Symbol(runs, cursor);
            if (sym < 0) {
                break;
            }
            symbols.push(sym);
            cursor += 6;
        }

        if (!foundStop || symbols.length < 2) {
            continue;
        }

        const checkSymbol = symbols[symbols.length - 1];
        const dataSymbols = symbols.slice(0, -1);

        let checksum = startSym;
        for (let i = 0; i < dataSymbols.length; i++) {
            checksum += dataSymbols[i] * (i + 1);
        }
        if (checksum % 103 !== checkSymbol) {
            continue;
        }

        let subset: 'A' | 'B' | 'C' = startSym === 103 ? 'A' : startSym === 104 ? 'B' : 'C';
        let out = '';

        for (const sym of dataSymbols) {
            if (subset === 'C') {
                if (sym === 100) {
                    subset = 'B';
                } else if (sym === 101) {
                    subset = 'A';
                } else if (sym < 100) {
                    out += String(sym).padStart(2, '0');
                }
            } else if (subset === 'B') {
                if (sym === 99) {
                    subset = 'C';
                } else if (sym === 101) {
                    subset = 'A';
                } else if (sym < 96) {
                    out += String.fromCharCode(sym + 32);
                }
            } else {
                if (sym === 99) {
                    subset = 'C';
                } else if (sym === 100) {
                    subset = 'B';
                } else if (sym < 64) {
                    out += String.fromCharCode(sym + 32);
                } else if (sym < 96) {
                    out += String.fromCharCode(sym - 64);
                }
            }
        }

        const normalized = normalizeBarcode(out);
        if (normalized && normalized.length >= 4) {
            return normalized;
        }
    }
    return null;
}

export function extractRunsFromGrayRow(gray: Uint8Array): {
    runs: number[];
    firstIsBlack: boolean;
} {
    const len = gray.length;
    const smoothed = new Uint8Array(len);
    smoothed[0] = gray[0];
    smoothed[len - 1] = gray[len - 1];
    for (let i = 1; i < len - 1; i++) {
        smoothed[i] = (gray[i - 1] + (gray[i] << 1) + gray[i + 1]) >> 2;
    }

    // Bernsen local (min + max) / 2 adaptive threshold: immune to 4-module bar/space duty-cycle skew in Code 128
    const radius = Math.max(24, Math.min(56, Math.floor(len / 14)));
    const runs: number[] = [];
    let firstIsBlack = false;
    let prevBlack = false;
    let runLen = 0;

    for (let i = 0; i < len; i++) {
        const left = Math.max(0, i - radius);
        const right = Math.min(len - 1, i + radius);
        let localMin = 255;
        let localMax = 0;
        for (let j = left; j <= right; j++) {
            const v = smoothed[j];
            if (v < localMin) localMin = v;
            if (v > localMax) localMax = v;
        }

        const contrast = localMax - localMin;
        const threshold = (localMin + localMax) >> 1;
        // In low-contrast flat regions (quiet zones), default to white (false) unless pixel is very dark (< 85)
        const isBlack = contrast >= 32 ? smoothed[i] < threshold : smoothed[i] < 85;

        if (i === 0) {
            firstIsBlack = isBlack;
            prevBlack = isBlack;
            runLen = 1;
        } else if (isBlack === prevBlack) {
            runLen++;
        } else {
            runs.push(runLen);
            prevBlack = isBlack;
            runLen = 1;
        }
    }
    if (runLen > 0) {
        runs.push(runLen);
    }

    return { runs, firstIsBlack };
}

export function decode1DBarcodeFromRuns(
    runs: number[],
    firstIsBlack: boolean,
): string | null {
    const ean13 = tryDecodeEan13FromRuns(runs, firstIsBlack);
    if (ean13) {
        return ean13;
    }

    const ean8 = tryDecodeEan8FromRuns(runs, firstIsBlack);
    if (ean8) {
        return ean8;
    }

    return tryDecodeCode128FromRuns(runs, firstIsBlack);
}

/**
 * Scans 9 horizontal scanlines across the middle aiming zone of a video/canvas frame.
 * Returns normalized barcode only when verified by GS1/Mod-103 checksum (and 2+ scanlines agree or reversed scan agrees).
 */
export function decode1DBarcodeFromImageData(imageData: ImageData): string | null {
    const { data, width, height } = imageData;
    if (width < 120 || height < 20) {
        return null;
    }

    const rowRatios = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7];
    const grayRow = new Uint8Array(width);
    const hits = new Map<string, number>();

    for (const ratio of rowRatios) {
        const y = Math.min(height - 1, Math.max(0, Math.floor(height * ratio)));
        const rowOffset = y * width * 4;
        for (let x = 0; x < width; x++) {
            const p = rowOffset + x * 4;
            grayRow[x] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
        }

        const { runs, firstIsBlack } = extractRunsFromGrayRow(grayRow);
        let decoded = decode1DBarcodeFromRuns(runs, firstIsBlack);

        // Also support upside-down barcode orientation!
        if (!decoded && runs.length >= 20) {
            const revRuns = [...runs].reverse();
            const lastIsBlack = runs.length % 2 === 1 ? firstIsBlack : !firstIsBlack;
            decoded = decode1DBarcodeFromRuns(revRuns, lastIsBlack);
        }

        if (decoded) {
            const normalized = normalizeBarcode(decoded);
            if (normalized) {
                const count = (hits.get(normalized) ?? 0) + 1;
                if (count >= 2) {
                    return normalized;
                }
                hits.set(normalized, count);
            }
        }
    }

    return null;
}
