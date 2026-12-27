<?php

namespace App\Support;

use App\Models\ProductUnit;

final class Barcode
{
    /**
     * Canonicalize raw scanned or typed barcode string.
     * - Trims control characters and all whitespace.
     * - Strips hyphens ONLY when remaining characters form an 8, 12, 13, or 14-digit numeric GS1 code.
     * - Canonicalizes 12-digit numeric UPC-A into 13-digit EAN-13 by prepending '0'.
     * - Uppercases alphanumeric Code128 / Code39 strings while preserving internal hyphens.
     */
    public static function normalize(?string $raw): ?string
    {
        if ($raw === null) {
            return null;
        }

        $cleaned = preg_replace('/[\x00-\x1F\x7F]+/', '', $raw) ?? '';
        $withoutSpaces = preg_replace('/\s+/', '', trim($cleaned)) ?? '';

        if ($withoutSpaces === '') {
            return null;
        }

        if (preg_match('/^[\d-]+$/', $withoutSpaces) === 1 && str_contains($withoutSpaces, '-')) {
            $digitsOnly = str_replace('-', '', $withoutSpaces);
            if (in_array(strlen($digitsOnly), [8, 12, 13, 14], true)) {
                $withoutSpaces = $digitsOnly;
            }
        }

        if (ctype_digit($withoutSpaces)) {
            if (strlen($withoutSpaces) === 12) {
                return '0'.$withoutSpaces;
            }

            return $withoutSpaces;
        }

        return strtoupper($withoutSpaces);
    }

    /**
     * Compute standard GS1 Modulo-10 check digit for payload digits (without check digit).
     * Works for EAN-8 (7 payload digits), UPC-A (11), EAN-13 (12), and GTIN-14 (13).
     */
    public static function computeGs1CheckDigit(string $payloadDigits): ?int
    {
        if ($payloadDigits === '' || ! ctype_digit($payloadDigits)) {
            return null;
        }

        $sum = 0;
        $len = strlen($payloadDigits);
        $weightThree = true;

        for ($i = $len - 1; $i >= 0; $i--) {
            $digit = (int) $payloadDigits[$i];
            $sum += $weightThree ? ($digit * 3) : $digit;
            $weightThree = ! $weightThree;
        }

        return (10 - ($sum % 10)) % 10;
    }

    /**
     * Validate GS1 check digit for 8, 12, 13, or 14-digit numeric barcodes.
     * Returns null when barcode is alphanumeric (Code128/Code39) or non-GS1 numeric length.
     */
    public static function isValidGs1CheckDigit(string $code): ?bool
    {
        $trimmed = trim($code);
        if (! ctype_digit($trimmed) || ! in_array(strlen($trimmed), [8, 12, 13, 14], true)) {
            return null;
        }

        $payload = substr($trimmed, 0, -1);
        $actual = (int) substr($trimmed, -1);
        $expected = self::computeGs1CheckDigit($payload);

        return $expected !== null && $actual === $expected;
    }

    /**
     * Inspect raw barcode and return normalized code, detected format, and check-digit warning.
     *
     * @return array{
     *     normalized: ?string,
     *     format: 'empty'|'ean13'|'ean8'|'gtin14'|'code128',
     *     was_upca: bool,
     *     check_digit_valid: ?bool,
     *     expected_check_digit: ?int,
     *     is_internal_ean13: bool,
     *     warning: ?string
     * }
     */
    public static function inspect(?string $raw): array
    {
        $compactRaw = $raw !== null ? (preg_replace('/\s+/', '', trim($raw)) ?? '') : '';
        $digitsIfHyphenStripped = preg_match('/^[\d-]+$/', $compactRaw) === 1
            ? str_replace('-', '', $compactRaw)
            : '';
        $wasUpca = (ctype_digit($compactRaw) && strlen($compactRaw) === 12)
            || ($digitsIfHyphenStripped !== '' && strlen($digitsIfHyphenStripped) === 12);

        $normalized = self::normalize($raw);

        if ($normalized === null) {
            return [
                'normalized' => null,
                'format' => 'empty',
                'was_upca' => false,
                'check_digit_valid' => null,
                'expected_check_digit' => null,
                'is_internal_ean13' => false,
                'warning' => null,
            ];
        }

        if (ctype_digit($normalized)) {
            $len = strlen($normalized);
            $format = match ($len) {
                13 => 'ean13',
                8 => 'ean8',
                14 => 'gtin14',
                default => 'code128',
            };

            if (in_array($len, [8, 13, 14], true)) {
                $expected = self::computeGs1CheckDigit(substr($normalized, 0, -1));
                $actual = (int) substr($normalized, -1);
                $valid = $expected === $actual;
                $label = strtoupper($format);

                return [
                    'normalized' => $normalized,
                    'format' => $format,
                    'was_upca' => $wasUpca,
                    'check_digit_valid' => $valid,
                    'expected_check_digit' => $expected,
                    'is_internal_ean13' => $format === 'ean13' && str_starts_with($normalized, '20') && $valid,
                    'warning' => $valid
                        ? null
                        : "Check digit {$label} tidak cocok (angka terakhir seharusnya {$expected}). Tetap bisa disimpan jika kode internal.",
                ];
            }
        }

        return [
            'normalized' => $normalized,
            'format' => 'code128',
            'was_upca' => false,
            'check_digit_valid' => null,
            'expected_check_digit' => null,
            'is_internal_ean13' => false,
            'warning' => null,
        ];
    }

    /**
     * Build canonical 13-digit internal store EAN-13 with GS1 in-store prefix '20'.
     */
    public static function buildInternalEan13(int $sequence): string
    {
        if ($sequence < 1 || $sequence > 9_999_999_999) {
            throw new \InvalidArgumentException('Nomor urut barcode internal harus antara 1 s/d 9.999.999.999.');
        }

        $payload = '20'.str_pad((string) $sequence, 10, '0', STR_PAD_LEFT);
        $check = self::computeGs1CheckDigit($payload);

        return $payload.(string) $check;
    }

    /**
     * List all barcodes currently held by deactivated (is_active = false) products in a store.
     *
     * @return array<int, array{
     *     barcode: string,
     *     product_id: int,
     *     product_name: string,
     *     product_sku: string,
     *     product_unit_id: int,
     *     unit_id: int,
     *     unit_code: string,
     *     unit_name: string,
     *     sell_price: string
     * }>
     */
    public static function inactiveBarcodesForStore(int $storeId): array
    {
        return ProductUnit::query()
            ->with(['product', 'unit'])
            ->where('store_id', $storeId)
            ->whereNotNull('barcode')
            ->whereHas('product', fn ($q) => $q->where('store_id', $storeId)->where('is_active', false))
            ->get()
            ->map(function (ProductUnit $pu): ?array {
                $norm = self::normalize($pu->barcode);
                if ($norm === null) {
                    return null;
                }

                return [
                    'barcode' => $norm,
                    'product_id' => (int) $pu->product_id,
                    'product_name' => (string) ($pu->product?->name ?? 'Produk Nonaktif'),
                    'product_sku' => (string) ($pu->product?->sku ?? ''),
                    'product_unit_id' => (int) $pu->id,
                    'unit_id' => (int) $pu->unit_id,
                    'unit_code' => (string) ($pu->unit?->code ?? 'pcs'),
                    'unit_name' => (string) ($pu->unit?->name ?? 'Pieces'),
                    'sell_price' => (string) $pu->sell_price,
                ];
            })
            ->filter()
            ->values()
            ->all();
    }
}
