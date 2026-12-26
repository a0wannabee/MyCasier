<?php

namespace Tests\Feature;

use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\StockMovement;
use App\Models\StockReceipt;
use App\Models\Unit;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class DayThreeStockInTest extends TestCase
{
    use RefreshDatabase;

    public function test_three_pcs_for_10000_stores_exact_four_decimal_avg_cost(): void
    {
        $this->seed();

        $manager = User::query()->where('username', 'manajer')->firstOrFail();
        $pcs = Unit::query()->where('code', 'pcs')->firstOrFail();
        $pack = Unit::query()->where('code', 'pack')->firstOrFail();

        $product = Product::query()->create([
            'store_id' => $manager->store_id,
            'base_unit_id' => $pcs->id,
            'sku' => 'TEST-3PCS-10K',
            'name' => 'Sabun Paket 3',
            'stock_qty' => '0.0000',
            'avg_cost' => '0.0000',
            'last_buy_cost' => '0.0000',
            'is_active' => true,
        ]);

        ProductUnit::query()->create([
            'store_id' => $manager->store_id,
            'product_id' => $product->id,
            'unit_id' => $pcs->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'sell_price' => '4000.00',
            'is_default_pos_unit' => true,
        ]);

        $packUnit = ProductUnit::query()->create([
            'store_id' => $manager->store_id,
            'product_id' => $product->id,
            'unit_id' => $pack->id,
            'is_base' => false,
            'conversion_factor' => '3.0000',
            'sell_price' => '11500.00',
            'is_default_pos_unit' => false,
        ]);

        $this->actingAs($manager)
            ->post('/stock-in', [
                'source_type' => 'manual',
                'invoice_date' => '2026-12-24',
                'items' => [
                    [
                        'product_id' => $product->id,
                        'product_unit_id' => $packUnit->id,
                        'qty_input' => '1',
                        'conversion_factor' => '3',
                        'save_conversion_as_default' => false,
                        'unit_buy_price' => '10000',
                        'line_discount' => '0',
                        'confirmed_base_sell_price' => '4000',
                    ],
                ],
            ])
            ->assertRedirect(route('stock-in'));

        $product->refresh();
        $this->assertSame('3.0000', (string) $product->stock_qty);
        $this->assertSame('3333.3333', (string) $product->avg_cost);
        $this->assertSame('3333.3333', (string) $product->last_buy_cost);

        $movement = StockMovement::query()->where('product_id', $product->id)->firstOrFail();
        $this->assertSame('purchase_in', $movement->movement_type);
        $this->assertSame('3.0000', (string) $movement->qty_change);
        $this->assertSame('3333.3333', (string) $movement->unit_cost);
    }

    public function test_moving_average_hpp_formula_across_multiple_receipts(): void
    {
        $this->seed();

        $manager = User::query()->where('username', 'manajer')->firstOrFail();
        $product = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();

        // Set exact PRD example starting state: 20 pcs @ Rp 2.800
        $product->update([
            'stock_qty' => '20.0000',
            'avg_cost' => '2800.0000',
            'last_buy_cost' => '2800.0000',
        ]);

        $dusUnit = ProductUnit::query()
            ->where('product_id', $product->id)
            ->where('conversion_factor', '40.0000')
            ->firstOrFail();

        // Enter 2 dus (80 pcs) @ Rp 120.000/dus -> Rp 3.000/pcs
        // Expected Moving Average: ((20 * 2800) + (80 * 3000)) / 100 = 2960.0000
        $this->actingAs($manager)
            ->post('/stock-in', [
                'source_type' => 'manual',
                'invoice_date' => '2026-12-24',
                'items' => [
                    [
                        'product_id' => $product->id,
                        'product_unit_id' => $dusUnit->id,
                        'qty_input' => '2',
                        'conversion_factor' => '40',
                        'save_conversion_as_default' => false,
                        'unit_buy_price' => '120000',
                        'line_discount' => '0',
                        'confirmed_base_sell_price' => '3500',
                    ],
                ],
            ])
            ->assertRedirect(route('stock-in'));

        $product->refresh();
        $this->assertSame('100.0000', (string) $product->stock_qty);
        $this->assertSame('2960.0000', (string) $product->avg_cost);
    }

    public function test_saving_changed_packaging_conversion_as_default_requires_reconfirming_packaging_sell_price(): void
    {
        $this->seed();

        $manager = User::query()->where('username', 'manajer')->firstOrFail();
        $product = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $dusUnit = ProductUnit::query()
            ->where('product_id', $product->id)
            ->where('conversion_factor', '40.0000')
            ->firstOrFail();

        // Attempt saving changed conversion (40 -> 12) as default WITHOUT new dus sell_price -> MUST FAIL
        $this->actingAs($manager)
            ->post('/stock-in', [
                'source_type' => 'manual',
                'invoice_date' => '2026-12-24',
                'items' => [
                    [
                        'product_id' => $product->id,
                        'product_unit_id' => $dusUnit->id,
                        'qty_input' => '1',
                        'conversion_factor' => '12',
                        'save_conversion_as_default' => true,
                        'unit_buy_price' => '58000',
                        'line_discount' => '0',
                        'confirmed_base_sell_price' => '5000',
                    ],
                ],
            ])
            ->assertSessionHasErrors('items.0.unit_sell_price_updates');

        // Confirming new dus sell_price (58000) succeeds & updates both conversion and dus sell_price
        $this->actingAs($manager)
            ->post('/stock-in', [
                'source_type' => 'manual',
                'invoice_date' => '2026-12-24',
                'items' => [
                    [
                        'product_id' => $product->id,
                        'product_unit_id' => $dusUnit->id,
                        'qty_input' => '1',
                        'conversion_factor' => '12',
                        'save_conversion_as_default' => true,
                        'unit_buy_price' => '58000',
                        'line_discount' => '0',
                        'confirmed_base_sell_price' => '5000',
                        'unit_sell_price_updates' => [
                            ['product_unit_id' => $dusUnit->id, 'new' => '59000'],
                        ],
                    ],
                ],
            ])
            ->assertRedirect(route('stock-in'));

        $dusUnit->refresh();
        $this->assertSame('12.0000', (string) $dusUnit->conversion_factor);
        $this->assertSame('59000.00', (string) $dusUnit->sell_price);
    }

    public function test_staff_can_commit_stock_and_update_selling_price_without_pin_and_never_receives_avg_cost(): void
    {
        $this->seed();

        $staff = User::query()->where('username', 'kasir')->firstOrFail();
        $telur = Product::query()->where('sku', 'TLR-AYM-01')->firstOrFail();
        $kgUnit = ProductUnit::query()->where('product_id', $telur->id)->where('is_base', true)->firstOrFail();

        // Staff directly updates fluctuating egg selling price (28500 -> 30000) without PIN block
        $this->actingAs($staff)
            ->post('/stock-in', [
                'source_type' => 'manual',
                'invoice_date' => '2026-12-24',
                'items' => [
                    [
                        'product_id' => $telur->id,
                        'product_unit_id' => $kgUnit->id,
                        'qty_input' => '10',
                        'conversion_factor' => '1',
                        'save_conversion_as_default' => false,
                        'unit_buy_price' => '27500',
                        'line_discount' => '0',
                        'confirmed_base_sell_price' => '30000',
                    ],
                ],
            ])
            ->assertRedirect(route('stock-in'));

        $kgUnit->refresh();
        $this->assertSame('30000.00', (string) $kgUnit->sell_price);

        $receipt = StockReceipt::query()->latest('id')->firstOrFail();
        $this->assertTrue($receipt->has_price_or_cost_alert);
        $this->assertDatabaseHas('audit_logs', ['event_type' => 'product.sell_price_changed']);

        // Staff sees net_base_buy_cost from the invoice, NEVER prev_avg_cost / new_avg_cost
        Http::fake(['*/internal/v1/health' => Http::response([], 503)]);

        $this->actingAs($staff)
            ->get('/stock-in')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('Inventory/StockIn')
                ->has('recentReceipts.0.items.0', fn (Assert $item) => $item
                    ->has('net_base_buy_cost')
                    ->missing('prev_avg_cost')
                    ->missing('new_avg_cost')
                    ->etc()
                )
            );
    }

    public function test_excel_preview_uses_rust_sidecar_when_online(): void
    {
        Storage::fake('local');
        $this->seed();
        $manager = User::query()->where('username', 'manajer')->firstOrFail();

        Http::fake([
            '*/internal/v1/excel/parse' => Http::response([
                'engine' => 'rust-calamine',
                'headers_detected' => ['sku', 'nama_barang', 'satuan', 'isi_kemasan', 'qty', 'harga_beli', 'diskon'],
                'total_rows' => 1,
                'valid_rows' => [
                    [
                        'row_number' => 2,
                        'sku_or_barcode' => 'IDM-GRG-01',
                        'product_name' => 'Indomie Goreng Original',
                        'unit_code' => 'dus',
                        'conversion_factor' => '40',
                        'qty_input' => '2',
                        'unit_buy_price' => '120000',
                        'line_discount' => '0',
                        'warnings' => [],
                    ],
                ],
                'warning_rows' => [],
                'error_rows' => [],
            ], 200),
        ]);

        $csvContent = "sku,nama_barang,satuan,isi_kemasan,qty,harga_beli,diskon\nIDM-GRG-01,Indomie Goreng Original,dus,40,2,120000,0\n";
        $file = UploadedFile::fake()->createWithContent('stok.csv', $csvContent);

        $this->actingAs($manager)
            ->post('/stock-in/excel-preview', ['file' => $file])
            ->assertOk()
            ->assertJsonPath('engine', 'rust-calamine')
            ->assertJsonPath('valid_rows.0.matched_product_name', 'Indomie Goreng Original');
    }

    public function test_excel_preview_falls_back_to_local_csv_when_rust_offline(): void
    {
        Storage::fake('local');
        $this->seed();
        $manager = User::query()->where('username', 'manajer')->firstOrFail();

        Http::fake([
            '*/internal/v1/excel/parse' => Http::response([], 503),
        ]);

        $csvContent = "sku,nama_barang,satuan,isi_kemasan,qty,harga_beli,diskon\nIDM-GRG-01,Indomie Goreng Original,dus,40,2,Rp 120.000,0\n";
        $file = UploadedFile::fake()->createWithContent('stok-fallback.csv', $csvContent);

        $this->actingAs($manager)
            ->post('/stock-in/excel-preview', ['file' => $file])
            ->assertOk()
            ->assertJsonPath('engine', 'php-local-fallback')
            ->assertJsonPath('valid_rows.0.matched_product_name', 'Indomie Goreng Original');
    }
}
