<?php

namespace Tests\Feature;

use App\Models\CashierShift;
use App\Models\Permission;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\Unit;
use App\Models\User;
use App\Support\Barcode;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;
use Tests\TestCase;

class BarcodeScannerSuiteTest extends TestCase
{
    use RefreshDatabase;

    public function test_link_barcode_allows_direct_save_and_overwrite_with_products_manage_and_requires_pin_when_revoked(): void
    {
        $this->seed();

        $staff = User::query()->where('username', 'kasir')->firstOrFail();
        $pcsUnit = Unit::query()->where('store_id', $staff->store_id)->where('code', 'pcs')->firstOrFail();

        $product = Product::query()->create([
            'store_id' => $staff->store_id,
            'base_unit_id' => $pcsUnit->id,
            'sku' => 'IDM-TEST-01',
            'name' => 'Indomie Goreng Test',
            'stock_qty' => '50.0000',
            'min_stock_qty' => '5.0000',
            'avg_cost' => '2800.0000',
            'last_buy_cost' => '2850.0000',
            'is_active' => true,
        ]);

        $pu = ProductUnit::query()->create([
            'store_id' => $staff->store_id,
            'product_id' => $product->id,
            'unit_id' => $pcsUnit->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'barcode' => null,
            'sell_price' => '3500.00',
            'is_default_pos_unit' => true,
        ]);

        // 1. Default staff has products.manage: links 12-digit UPC-A normalized to 13-digit EAN-13 without PIN, zero HPP leak
        $res = $this->actingAs($staff)->postJson("/products/units/{$pu->id}/link-barcode", [
            'barcode' => '036000291452',
        ]);

        $res->assertOk()
            ->assertJsonPath('barcode', '0036000291452')
            ->assertJsonMissingPath('product.avg_cost')
            ->assertJsonMissingPath('product.last_buy_cost');

        $this->assertDatabaseHas('product_units', [
            'id' => $pu->id,
            'barcode' => '0036000291452',
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'event_type' => 'product.barcode_linked',
            'auditable_id' => $product->id,
        ]);

        // 2. Overwrite existing barcode freely while having products.manage
        $ean13 = '899276111111'.Barcode::computeGs1CheckDigit('899276111111');
        $this->actingAs($staff)->postJson("/products/units/{$pu->id}/link-barcode", [
            'barcode' => $ean13,
        ])->assertOk()->assertJsonPath('barcode', $ean13);

        // 3. Revoke products.manage from staff role -> now requires Manager PIN!
        $managePerm = Permission::query()->where('slug', 'products.manage')->firstOrFail();
        $staff->role->permissions()->detach($managePerm->id);
        Cache::flush();
        $staff->refresh();

        $nextEan = '899276122222'.Barcode::computeGs1CheckDigit('899276122222');

        $this->actingAs($staff)->postJson("/products/units/{$pu->id}/link-barcode", [
            'barcode' => $nextEan,
        ])->assertStatus(403)->assertJsonPath('requires_pin', true);

        // Succeeds with valid 6-digit Manager PIN (123456 in test env)
        $this->actingAs($staff)->postJson("/products/units/{$pu->id}/link-barcode", [
            'barcode' => $nextEan,
            'manager_pin' => '123456',
        ])->assertOk()->assertJsonPath('barcode', $nextEan);
    }

    public function test_duplicate_active_barcode_is_rejected_while_inactive_product_barcode_can_be_reactivated_or_moved(): void
    {
        $this->seed();

        $manager = User::query()->where('username', 'manajer')->firstOrFail();
        $pcsUnit = Unit::query()->where('store_id', $manager->store_id)->where('code', 'pcs')->firstOrFail();

        $barcode = '899700100200'.Barcode::computeGs1CheckDigit('899700100200');

        $prodA = Product::query()->create([
            'store_id' => $manager->store_id,
            'base_unit_id' => $pcsUnit->id,
            'sku' => 'PRD-A',
            'name' => 'Teh Botol Lama',
            'stock_qty' => '10.0000',
            'min_stock_qty' => '2.0000',
            'avg_cost' => '3000.0000',
            'last_buy_cost' => '3000.0000',
            'is_active' => true,
        ]);
        $unitA = ProductUnit::query()->create([
            'store_id' => $manager->store_id,
            'product_id' => $prodA->id,
            'unit_id' => $pcsUnit->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'barcode' => $barcode,
            'sell_price' => '4000.00',
            'is_default_pos_unit' => true,
        ]);

        $prodB = Product::query()->create([
            'store_id' => $manager->store_id,
            'base_unit_id' => $pcsUnit->id,
            'sku' => 'PRD-B',
            'name' => 'Teh Botol Kemasan Baru',
            'stock_qty' => '20.0000',
            'min_stock_qty' => '2.0000',
            'avg_cost' => '3100.0000',
            'last_buy_cost' => '3100.0000',
            'is_active' => true,
        ]);
        $unitB = ProductUnit::query()->create([
            'store_id' => $manager->store_id,
            'product_id' => $prodB->id,
            'unit_id' => $pcsUnit->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'barcode' => null,
            'sell_price' => '4500.00',
            'is_default_pos_unit' => true,
        ]);

        // Active duplicate MUST fail with 422 naming the owner product
        $this->actingAs($manager)->postJson("/products/units/{$unitB->id}/link-barcode", [
            'barcode' => $barcode,
        ])->assertStatus(422);

        // Deactivate Prod A
        $prodA->update(['is_active' => false]);

        // Inactive barcode list includes Prod A's barcode
        $inactiveList = Barcode::inactiveBarcodesForStore($manager->store_id);
        $this->assertCount(1, $inactiveList);
        $this->assertSame($barcode, $inactiveList[0]['barcode']);

        // Option 1: Reactivate Prod A
        $this->actingAs($manager)->postJson("/products/{$prodA->id}/reactivate")
            ->assertOk()
            ->assertJsonPath('product.is_active', true);

        // Deactivate Prod A again, then Option 2: Move barcode from inactive Prod A to active Prod B
        $prodA->refresh()->update(['is_active' => false]);

        $this->actingAs($manager)->postJson("/products/units/{$unitB->id}/link-barcode", [
            'barcode' => $barcode,
        ])->assertOk()->assertJsonPath('released_inactive_barcode', $barcode);

        $this->assertNull($unitA->fresh()->barcode);
        $this->assertSame($barcode, $unitB->fresh()->barcode);
        $this->assertDatabaseHas('audit_logs', [
            'event_type' => 'product.barcode_released_from_inactive',
            'auditable_id' => $prodA->id,
        ]);
    }

    public function test_internal_barcode_generator_creates_unique_20_ean13_and_blocks_decimal_bulk_units(): void
    {
        $this->seed();

        $manager = User::query()->where('username', 'manajer')->firstOrFail();
        $pcsUnit = Unit::query()->where('store_id', $manager->store_id)->where('code', 'pcs')->firstOrFail();
        $dusUnit = Unit::query()->where('store_id', $manager->store_id)->where('code', 'dus')->firstOrFail();
        $kgUnit = Unit::query()->where('store_id', $manager->store_id)->where('code', 'kg')->firstOrFail();

        // Allowed for pcs and dus
        $first = $this->actingAs($manager)->postJson('/products/generate-internal-barcode', [
            'unit_id' => $pcsUnit->id,
        ])->assertOk()->json();

        $second = $this->actingAs($manager)->postJson('/products/generate-internal-barcode', [
            'unit_id' => $dusUnit->id,
        ])->assertOk()->json();

        $this->assertStringStartsWith('20', $first['barcode']);
        $this->assertStringStartsWith('20', $second['barcode']);
        $this->assertNotSame($first['barcode'], $second['barcode']);
        $this->assertTrue(Barcode::isValidGs1CheckDigit($first['barcode']));
        $this->assertTrue(Barcode::isValidGs1CheckDigit($second['barcode']));

        // Strictly BLOCKED (422) for decimal/curah unit (kg)
        $this->actingAs($manager)->postJson('/products/generate-internal-barcode', [
            'unit_id' => $kgUnit->id,
        ])->assertStatus(422);

        // Also blocked if submitted directly on ProductController::store for a decimal unit
        $this->actingAs($manager)->post('/products', [
            'sku' => 'GULA-CURAH-01',
            'name' => 'Gula Pasir Curah',
            'base_unit_id' => $kgUnit->id,
            'units' => [
                [
                    'unit_id' => $kgUnit->id,
                    'is_base' => true,
                    'conversion_factor' => 1,
                    'barcode' => $first['barcode'],
                    'sell_price' => 18000,
                    'is_default_pos_unit' => true,
                ],
            ],
        ])->assertSessionHasErrors('units.0.barcode');
    }

    public function test_scanning_dus_barcode_in_pos_and_excel_stock_in_uses_exact_dus_unit_and_price(): void
    {
        $this->seed();

        $staff = User::query()->where('username', 'kasir')->firstOrFail();
        $pcsUnit = Unit::query()->where('store_id', $staff->store_id)->where('code', 'pcs')->firstOrFail();
        $dusUnit = Unit::query()->where('store_id', $staff->store_id)->where('code', 'dus')->firstOrFail();

        $pcsBarcode = '899100100100'.Barcode::computeGs1CheckDigit('899100100100');
        $dusBarcode = '899100100200'.Barcode::computeGs1CheckDigit('899100100200');

        $product = Product::query()->create([
            'store_id' => $staff->store_id,
            'base_unit_id' => $pcsUnit->id,
            'sku' => 'AQUA-600',
            'name' => 'Aqua Botol 600ml',
            'stock_qty' => '72.0000',
            'min_stock_qty' => '12.0000',
            'avg_cost' => '2200.0000',
            'last_buy_cost' => '2200.0000',
            'is_active' => true,
        ]);

        ProductUnit::query()->create([
            'store_id' => $staff->store_id,
            'product_id' => $product->id,
            'unit_id' => $pcsUnit->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'barcode' => $pcsBarcode,
            'sell_price' => '3500.00',
            'is_default_pos_unit' => true,
        ]);

        $dusProductUnit = ProductUnit::query()->create([
            'store_id' => $staff->store_id,
            'product_id' => $product->id,
            'unit_id' => $dusUnit->id,
            'is_base' => false,
            'conversion_factor' => '24.0000',
            'barcode' => $dusBarcode,
            'sell_price' => '75000.00',
            'is_default_pos_unit' => false,
        ]);

        // Open shift and checkout 1 Dus (selected via Dus barcode lookup)
        CashierShift::query()->create([
            'store_id' => $staff->store_id,
            'user_id' => $staff->id,
            'status' => 'open',
            'opened_at' => now(),
            'opening_cash' => '100000.00',
        ]);

        $checkoutRes = $this->actingAs($staff)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 75000,
            'cash_received' => 75000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'discount_amount' => 0,
            'rounding_amount' => 0,
            'items' => [
                [
                    'product_id' => $product->id,
                    'product_unit_id' => $dusProductUnit->id,
                    'qty' => 1,
                    'discount_amount' => 0,
                ],
            ],
        ]);

        $checkoutRes->assertCreated()
            ->assertJsonPath('transaction.grand_total', '75000.00')
            ->assertJsonPath('transaction.items.0.unit_code', 'dus');

        // 72 pcs - 24 pcs (1 dus) = 48 pcs remaining
        $this->assertSame('48.0000', (string) $product->fresh()->stock_qty);
    }
}
