<?php

namespace App\Services;

use Brick\Math\BigDecimal;
use Brick\Math\Exception\MathException;
use ZipArchive;

/**
 * Local CSV/XLSX parser fallback used ONLY when the Rust Axum sidecar (:8081)
 * is offline during local development without Docker/Cargo.
 */
class LocalExcelFallbackParser
{
    /**
     * @param  array<string, string>  $columnMapping
     * @param  array<int, string>  $validUnitCodes
     * @return array<string, mixed>
     */
    public function parse(string $absolutePath, array $columnMapping = [], array $validUnitCodes = []): array
    {
        $ext = strtolower(pathinfo($absolutePath, PATHINFO_EXTENSION));

        [$headers, $rawRows] = match ($ext) {
            'csv', 'txt' => $this->readCsv($absolutePath),
            'xlsx' => $this->readSimpleXlsx($absolutePath),
            default => [[], []],
        };

        $headerIndex = [];
        foreach ($headers as $idx => $header) {
            $headerIndex[$this->normalizeHeader($header)] = $idx;
        }

        $validUnitsLookup = array_flip(array_map(fn (string $u): string => strtolower(trim($u)), $validUnitCodes));

        $validRows = [];
        $warningRows = [];
        $errorRows = [];

        foreach ($rawRows as $idx => $row) {
            $rowNumber = $idx + 2;
            $nonEmpty = array_filter($row, fn (string $v): bool => trim($v) !== '');
            if ($nonEmpty === []) {
                continue;
            }

            $skuOrBarcode = $this->getCell($row, $headerIndex, $columnMapping, 'sku_or_barcode', ['sku', 'barcode', 'kode', 'sku_or_barcode', 'kode_barang']);
            $productName = $this->getCell($row, $headerIndex, $columnMapping, 'product_name', ['product_name', 'nama', 'nama_barang', 'nama_produk', 'item']) ?? '';

            if ($productName === '' && ($skuOrBarcode === null || $skuOrBarcode === '')) {
                $errorRows[] = [
                    'row_number' => $rowNumber,
                    'raw_name' => '',
                    'message' => 'Nama produk dan SKU/Barcode kosong.',
                ];

                continue;
            }

            $unitCode = strtolower($this->getCell($row, $headerIndex, $columnMapping, 'unit_code', ['unit_code', 'satuan', 'unit']) ?: 'pcs');
            $qtyRaw = $this->getCell($row, $headerIndex, $columnMapping, 'qty_input', ['qty_input', 'qty', 'jumlah', 'kuantitas']) ?? '';
            $buyRaw = $this->getCell($row, $headerIndex, $columnMapping, 'unit_buy_price', ['unit_buy_price', 'harga_beli', 'harga', 'price', 'modal']) ?? '';
            $discRaw = $this->getCell($row, $headerIndex, $columnMapping, 'line_discount', ['line_discount', 'diskon', 'potongan', 'discount']) ?? '';
            $convRaw = $this->getCell($row, $headerIndex, $columnMapping, 'conversion_factor', ['conversion_factor', 'isi_kemasan', 'isi', 'konversi']) ?? '';

            $qty = $this->parseIndonesianDecimal($qtyRaw);
            if ($qty === null || $qty->compareTo(BigDecimal::zero()) <= 0) {
                $errorRows[] = [
                    'row_number' => $rowNumber,
                    'raw_name' => $productName,
                    'message' => "Kuantitas tidak valid: '{$qtyRaw}'",
                ];

                continue;
            }

            $buyPrice = $this->parseIndonesianDecimal($buyRaw);
            if ($buyPrice === null || $buyPrice->compareTo(BigDecimal::zero()) < 0) {
                $errorRows[] = [
                    'row_number' => $rowNumber,
                    'raw_name' => $productName,
                    'message' => "Harga beli tidak valid: '{$buyRaw}'",
                ];

                continue;
            }

            $discount = $discRaw === '' ? BigDecimal::zero() : $this->parseIndonesianDecimal($discRaw);
            if ($discount === null || $discount->compareTo(BigDecimal::zero()) < 0) {
                $errorRows[] = [
                    'row_number' => $rowNumber,
                    'raw_name' => $productName,
                    'message' => "Diskon tidak valid: '{$discRaw}'",
                ];

                continue;
            }

            $conversion = null;
            if ($convRaw !== '') {
                $conversion = $this->parseIndonesianDecimal($convRaw);
                if ($conversion === null || $conversion->compareTo(BigDecimal::zero()) <= 0) {
                    $errorRows[] = [
                        'row_number' => $rowNumber,
                        'raw_name' => $productName,
                        'message' => "Isi per kemasan tidak valid: '{$convRaw}'",
                    ];

                    continue;
                }
            }

            $warnings = [];
            if ($validUnitsLookup !== [] && ! isset($validUnitsLookup[$unitCode])) {
                $warnings[] = "Satuan '{$unitCode}' belum terdaftar di toko";
            }
            if (! in_array($unitCode, ['pcs', 'kg'], true) && $conversion === null) {
                $warnings[] = "Isi per kemasan '{$unitCode}' kosong — wajib dikonfirmasi";
            }

            $parsed = [
                'row_number' => $rowNumber,
                'sku_or_barcode' => $skuOrBarcode !== '' ? $skuOrBarcode : null,
                'product_name' => $productName,
                'unit_code' => $unitCode,
                'conversion_factor' => $conversion !== null ? (string) $conversion : null,
                'qty_input' => (string) $qty,
                'unit_buy_price' => (string) $buyPrice,
                'line_discount' => (string) $discount,
                'warnings' => $warnings,
            ];

            if ($warnings === []) {
                $validRows[] = $parsed;
            } else {
                $warningRows[] = $parsed;
            }
        }

        return [
            'engine' => 'php-local-fallback',
            'headers_detected' => $headers,
            'total_rows' => count($validRows) + count($warningRows) + count($errorRows),
            'valid_rows' => $validRows,
            'warning_rows' => $warningRows,
            'error_rows' => $errorRows,
        ];
    }

    /**
     * @return array{0: array<int, string>, 1: array<int, array<int, string>>}
     */
    private function readCsv(string $path): array
    {
        $handle = fopen($path, 'rb');
        if (! $handle) {
            return [[], []];
        }

        $firstLine = fgets($handle) ?: '';
        rewind($handle);
        $delimiter = substr_count($firstLine, ';') > substr_count($firstLine, ',') ? ';' : ',';

        $headers = fgetcsv($handle, 0, $delimiter) ?: [];
        $headers = array_map(
            fn (?string $h): string => trim(ltrim((string) $h, "\xEF\xBB\xBF")),
            $headers
        );

        $rows = [];
        while (($line = fgetcsv($handle, 0, $delimiter)) !== false) {
            $rows[] = array_map(fn (?string $v): string => trim((string) $v), $line);
        }

        fclose($handle);

        return [$headers, $rows];
    }

    /**
     * Minimal XML reader for standard .xlsx workbooks when Rust sidecar is offline.
     *
     * @return array{0: array<int, string>, 1: array<int, array<int, string>>}
     */
    private function readSimpleXlsx(string $path): array
    {
        $zip = new ZipArchive;
        if ($zip->open($path) !== true) {
            return [[], []];
        }

        $sharedStrings = [];
        $ssXml = $zip->getFromName('xl/sharedStrings.xml');
        if ($ssXml !== false) {
            $xml = @simplexml_load_string($ssXml);
            if ($xml !== false) {
                foreach ($xml->si as $si) {
                    $text = '';
                    if (isset($si->t)) {
                        $text = (string) $si->t;
                    } else {
                        foreach ($si->r as $run) {
                            $text .= (string) $run->t;
                        }
                    }
                    $sharedStrings[] = $text;
                }
            }
        }

        $sheetXml = $zip->getFromName('xl/worksheets/sheet1.xml');
        $zip->close();

        if ($sheetXml === false) {
            return [[], []];
        }

        $xml = @simplexml_load_string($sheetXml);
        if ($xml === false || ! isset($xml->sheetData)) {
            return [[], []];
        }

        $allRows = [];
        foreach ($xml->sheetData->row as $row) {
            $cells = [];
            foreach ($row->c as $c) {
                $ref = (string) $c['r'];
                $colLetters = preg_replace('/\d+/', '', $ref) ?? 'A';
                $colIdx = $this->colLettersToIndex($colLetters);
                $type = (string) $c['t'];
                $val = (string) $c->v;

                if ($type === 's' && isset($sharedStrings[(int) $val])) {
                    $val = $sharedStrings[(int) $val];
                } elseif ($type === 'inlineStr' && isset($c->is->t)) {
                    $val = (string) $c->is->t;
                }

                while (count($cells) < $colIdx) {
                    $cells[] = '';
                }
                $cells[$colIdx] = trim($val);
            }
            $allRows[] = $cells;
        }

        if ($allRows === []) {
            return [[], []];
        }

        $headers = array_shift($allRows);

        return [$headers, $allRows];
    }

    private function colLettersToIndex(string $letters): int
    {
        $idx = 0;
        $len = strlen($letters);
        for ($i = 0; $i < $len; $i++) {
            $idx = $idx * 26 + (ord(strtoupper($letters[$i])) - 64);
        }

        return max(0, $idx - 1);
    }

    private function normalizeHeader(string $raw): string
    {
        return str_replace([' ', '-'], '_', strtolower(trim($raw)));
    }

    /**
     * @param  array<int, string>  $row
     * @param  array<string, int>  $headerIndex
     * @param  array<string, string>  $columnMapping
     * @param  array<int, string>  $aliases
     */
    private function getCell(
        array $row,
        array $headerIndex,
        array $columnMapping,
        string $canonicalKey,
        array $aliases,
    ): ?string {
        if (isset($columnMapping[$canonicalKey]) && trim($columnMapping[$canonicalKey]) !== '') {
            $norm = $this->normalizeHeader($columnMapping[$canonicalKey]);
            if (isset($headerIndex[$norm])) {
                return trim($row[$headerIndex[$norm]] ?? '');
            }
        }

        foreach ($aliases as $alias) {
            if (isset($headerIndex[$alias])) {
                return trim($row[$headerIndex[$alias]] ?? '');
            }
        }

        return null;
    }

    private function parseIndonesianDecimal(string $raw): ?BigDecimal
    {
        $cleaned = str_ireplace(['Rp', 'IDR', ' '], '', trim($raw));
        if ($cleaned === '') {
            return null;
        }

        $lastDot = strrpos($cleaned, '.');
        $lastComma = strrpos($cleaned, ',');

        if ($lastDot !== false && $lastComma !== false) {
            $normalized = $lastComma > $lastDot
                ? str_replace(['.', ','], ['', '.'], $cleaned)
                : str_replace(',', '', $cleaned);
        } elseif ($lastComma !== false) {
            $normalized = str_replace(',', '.', $cleaned);
        } elseif ($lastDot !== false) {
            $afterDot = substr($cleaned, $lastDot + 1);
            $dotCount = substr_count($cleaned, '.');
            $normalized = ($dotCount > 1 || (strlen($afterDot) === 3 && ! str_starts_with($cleaned, '0.')))
                ? str_replace('.', '', $cleaned)
                : $cleaned;
        } else {
            $normalized = $cleaned;
        }

        try {
            return BigDecimal::of($normalized);
        } catch (MathException) {
            return null;
        }
    }
}
