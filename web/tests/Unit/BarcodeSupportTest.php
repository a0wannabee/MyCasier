<?php

namespace Tests\Unit;

use App\Support\Barcode;
use PHPUnit\Framework\TestCase;

class BarcodeSupportTest extends TestCase
{
    public function test_normalizes_whitespace_hyphens_upca_and_code128(): void
    {
        $this->assertNull(Barcode::normalize(null));
        $this->assertNull(Barcode::normalize('   '));

        // 12-digit UPC-A canonicalizes to 13-digit EAN-13 with leading zero
        $this->assertSame('0036000291452', Barcode::normalize('036000291452'));
        $this->assertSame('0036000291452', Barcode::normalize(' 036000-291452 '));
        $this->assertTrue(Barcode::isValidGs1CheckDigit('0036000291452'));

        // 13-digit EAN-13 with spaces/hyphens
        $check = Barcode::computeGs1CheckDigit('899276111111');
        $validEan13 = '899276111111'.$check;
        $this->assertSame($validEan13, Barcode::normalize("899-2761-11111-{$check}"));
        $this->assertTrue(Barcode::isValidGs1CheckDigit($validEan13));

        // 8-digit EAN-8 stays 8 digits (not padded to 13)
        $ean8Check = Barcode::computeGs1CheckDigit('8991234');
        $validEan8 = '8991234'.$ean8Check;
        $this->assertSame($validEan8, Barcode::normalize($validEan8));
        $this->assertTrue(Barcode::isValidGs1CheckDigit($validEan8));

        // Alphanumeric Code128 preserves internal hyphens and uppercases
        $this->assertSame('PRD-IDM-01', Barcode::normalize(' prd-idm-01 '));
        $this->assertNull(Barcode::isValidGs1CheckDigit('PRD-IDM-01'));
    }

    public function test_inspect_detects_invalid_check_digit_and_internal_20_prefix(): void
    {
        $internal = Barcode::buildInternalEan13(1);
        $this->assertSame(13, strlen($internal));
        $this->assertStringStartsWith('200000000001', $internal);
        $this->assertTrue(Barcode::isValidGs1CheckDigit($internal));

        $info = Barcode::inspect($internal);
        $this->assertSame('ean13', $info['format']);
        $this->assertTrue($info['check_digit_valid']);
        $this->assertTrue($info['is_internal_ean13']);
        $this->assertNull($info['warning']);

        // Flip last digit to trigger check-digit warning
        $wrongLast = ((int) substr($internal, -1) + 1) % 10;
        $corrupted = substr($internal, 0, 12).$wrongLast;
        $badInfo = Barcode::inspect($corrupted);
        $this->assertFalse($badInfo['check_digit_valid']);
        $this->assertFalse($badInfo['is_internal_ean13']);
        $this->assertNotNull($badInfo['warning']);
    }
}
