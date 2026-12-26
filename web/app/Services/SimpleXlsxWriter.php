<?php

namespace App\Services;

use RuntimeException;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use ZipArchive;

/**
 * Dependency-free native OpenXML (.xlsx) workbook writer using PHP ZipArchive.
 * Produces multi-column Excel files with bold styled headers and auto-fit widths
 * so spreadsheets never open squished into a single comma-delimited column.
 */
class SimpleXlsxWriter
{
    /**
     * @param  array<int, string>  $headers
     * @param  array<int, array<int, string|int|float|null>>  $rows
     */
    public function buildTempFile(string $sheetTitle, array $headers, array $rows): string
    {
        $baseTmp = tempnam(sys_get_temp_dir(), 'mycasier_xlsx_');
        if ($baseTmp === false) {
            throw new RuntimeException('Gagal menyiapkan file sementara untuk Excel (.xlsx).');
        }
        @unlink($baseTmp);
        $tmpFile = $baseTmp.'.xlsx';

        $zip = new ZipArchive;
        if ($zip->open($tmpFile, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new RuntimeException('Gagal membuat arsip Excel (.xlsx).');
        }

        $allRows = array_merge([$headers], $rows);
        $sharedStrings = [];
        $sharedIndex = [];

        $addSharedString = function (string $val) use (&$sharedStrings, &$sharedIndex): int {
            if (! array_key_exists($val, $sharedIndex)) {
                $idx = count($sharedStrings);
                $sharedStrings[] = $val;
                $sharedIndex[$val] = $idx;
            }

            return $sharedIndex[$val];
        };

        $colWidths = array_fill(0, max(1, count($headers)), 12);
        foreach ($allRows as $row) {
            foreach (array_values($row) as $cIdx => $cellVal) {
                $strLen = mb_strlen((string) ($cellVal ?? ''));
                $colWidths[$cIdx] = min(44, max($colWidths[$cIdx] ?? 12, $strLen + 4));
            }
        }

        $colsXml = '<cols>';
        foreach ($colWidths as $cIdx => $width) {
            $colNum = $cIdx + 1;
            $colsXml .= sprintf('<col min="%d" max="%d" width="%d" customWidth="1"/>', $colNum, $colNum, $width);
        }
        $colsXml .= '</cols>';

        $sheetDataXml = '<sheetData>';
        foreach ($allRows as $rIdx => $row) {
            $rowNum = $rIdx + 1;
            $isHeader = $rIdx === 0;
            $sheetDataXml .= sprintf('<row r="%d"%s>', $rowNum, $isHeader ? ' ht="22" customHeight="1"' : '');

            foreach (array_values($row) as $cIdx => $cellVal) {
                $cellRef = $this->indexToColLetters($cIdx).$rowNum;
                $styleAttr = $isHeader ? ' s="1"' : ' s="0"';

                if ($cellVal === null || $cellVal === '') {
                    $sIdx = $addSharedString('');
                    $sheetDataXml .= sprintf('<c r="%s" t="s"%s><v>%d</v></c>', $cellRef, $styleAttr, $sIdx);
                } elseif (! $isHeader && (is_int($cellVal) || is_float($cellVal))) {
                    $sheetDataXml .= sprintf('<c r="%s"%s><v>%s</v></c>', $cellRef, $styleAttr, (string) $cellVal);
                } else {
                    $sIdx = $addSharedString((string) $cellVal);
                    $sheetDataXml .= sprintf('<c r="%s" t="s"%s><v>%d</v></c>', $cellRef, $styleAttr, $sIdx);
                }
            }

            $sheetDataXml .= '</row>';
        }
        $sheetDataXml .= '</sheetData>';

        $ssCount = count($sharedStrings);
        $ssXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .sprintf('<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="%d" uniqueCount="%d">', $ssCount, $ssCount);
        foreach ($sharedStrings as $str) {
            $escaped = htmlspecialchars($str, ENT_XML1 | ENT_QUOTES, 'UTF-8');
            $preserve = (trim($str) !== $str) ? ' xml:space="preserve"' : '';
            $ssXml .= "<si><t{$preserve}>{$escaped}</t></si>";
        }
        $ssXml .= '</sst>';

        $safeTitle = htmlspecialchars(mb_substr(preg_replace('/[:\\\\\/?*\\[\\]]/', ' ', $sheetTitle) ?: 'Sheet1', 0, 31), ENT_XML1 | ENT_QUOTES, 'UTF-8');

        $zip->addFromString('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            .'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            .'<Default Extension="xml" ContentType="application/xml"/>'
            .'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            .'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            .'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            .'<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
            .'</Types>');

        $zip->addFromString('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            .'</Relationships>');

        $zip->addFromString('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            ."<sheets><sheet name=\"{$safeTitle}\" sheetId=\"1\" r:id=\"rId1\"/></sheets>"
            .'</workbook>');

        $zip->addFromString('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            .'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
            .'<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>'
            .'</Relationships>');

        $zip->addFromString('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            .'<fonts count="2">'
            .'<font><sz val="11"/><color rgb="FF111318"/><name val="Calibri"/></font>'
            .'<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
            .'</fonts>'
            .'<fills count="3">'
            .'<fill><patternFill patternType="none"/></fill>'
            .'<fill><patternFill patternType="gray125"/></fill>'
            .'<fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/></patternFill></fill>'
            .'</fills>'
            .'<borders count="2">'
            .'<border><left/><right/><top/><bottom/><diagonal/></border>'
            .'<border><left style="thin"><color rgb="FFD4D4D8"/></left><right style="thin"><color rgb="FFD4D4D8"/></right><top style="thin"><color rgb="FFD4D4D8"/></top><bottom style="thin"><color rgb="FFD4D4D8"/></bottom><diagonal/></border>'
            .'</borders>'
            .'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            .'<cellXfs count="2">'
            .'<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>'
            .'<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>'
            .'</cellXfs>'
            .'</styleSheet>');

        $zip->addFromString('xl/sharedStrings.xml', $ssXml);

        $zip->addFromString('xl/worksheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            .$colsXml
            .$sheetDataXml
            .'</worksheet>');

        $zip->close();

        return $tmpFile;
    }

    /**
     * @param  array<int, string>  $headers
     * @param  array<int, array<int, string|int|float|null>>  $rows
     */
    public function download(string $downloadFilename, string $sheetTitle, array $headers, array $rows): BinaryFileResponse
    {
        $tmpFile = $this->buildTempFile($sheetTitle, $headers, $rows);

        return response()
            ->download($tmpFile, $downloadFilename, [
                'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            ])
            ->deleteFileAfterSend(true);
    }

    private function indexToColLetters(int $index): string
    {
        $letters = '';
        $n = $index + 1;
        while ($n > 0) {
            $rem = ($n - 1) % 26;
            $letters = chr(65 + $rem).$letters;
            $n = intdiv($n - 1, 26);
        }

        return $letters;
    }
}
