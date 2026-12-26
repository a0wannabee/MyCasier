<?php

namespace Tests\Feature;

use App\Actions\Finance\FinanceReportService;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\StockMovement;
use App\Models\StoreSetting;
use App\Models\TransactionReturn;
use App\Models\Unit;
use App\Models\User;
use App\Services\LocalExcelFallbackParser;
use Brick\Math\BigDecimal;
use Carbon\CarbonImmutable;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Inertia\Testing\AssertableInertia;
use Tests\TestCase;

class DayTenMinorAccountingFixesTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_void_and_return_of_zero_cost_unverified_item_never_dilutes_positive_avg_cost(): void
    {
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $pcs = Unit::query()->where('code', 'pcs')->firstOrFail();

        // Allow selling unverified zero-cost items so snapshot base_unit_cost_snapshot = 0.0000
        StoreSetting::query()
            ->where('store_id', $manajer->store_id)
            ->where('namespace', 'inventory_rules')
            ->update([
                'payload' => [
                    'block_zero_cost_sale' => false,
                    'sell_price_rounding_step' => 500,
                    'tax_rate_percent' => 0,
                ],
            ]);

        $product = Product::query()->create([
            'store_id' => $manajer->store_id,
            'base_unit_id' => $pcs->id,
            'sku' => 'ZERO-COST-01',
            'name' => 'Produk Baru Belum Masuk Nota',
            'stock_qty' => '0.0000',
            'min_stock_qty' => '0.0000',
            'avg_cost' => '0.0000',
            'last_buy_cost' => '0.0000',
            'allow_negative_stock' => true,
            'is_active' => true,
        ]);

        $pcsUnit = ProductUnit::query()->create([
            'store_id' => $manajer->store_id,
            'product_id' => $product->id,
            'unit_id' => $pcs->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'sell_price' => '7500.00',
            'is_default_pos_unit' => true,
        ]);

        $this->actingAs($manajer)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        // Two separate sales of 2 pcs each BEFORE stock-in -> snapshot cost = 0.0000, stock becomes -4.0000
        $tx1 = $this->actingAs($manajer)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 15000,
            'cash_received' => 15000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $product->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 2],
            ],
        ])->assertCreated();

        $tx2 = $this->actingAs($manajer)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 15000,
            'cash_received' => 15000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $product->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 2],
            ],
        ])->assertCreated();

        $this->assertSame('-4.0000', (string) $product->fresh()->stock_qty);
        $this->assertSame('0.0000', (string) $product->fresh()->avg_cost);

        // Now stock-in 14 pcs @ Rp 5.000 -> stock becomes 10.0000, avg_cost = 5000.0000
        $this->actingAs($manajer)->post('/stock-in', [
            'source_type' => 'manual',
            'invoice_date' => CarbonImmutable::now('Asia/Jakarta')->format('Y-m-d'),
            'items' => [
                [
                    'product_id' => $product->id,
                    'product_unit_id' => $pcsUnit->id,
                    'qty_input' => '14',
                    'conversion_factor' => '1',
                    'save_conversion_as_default' => false,
                    'unit_buy_price' => '5000',
                    'line_discount' => '0',
                    'confirmed_base_sell_price' => '7500',
                ],
            ],
        ])->assertRedirect(route('stock-in'));

        $this->assertSame('10.0000', (string) $product->fresh()->stock_qty);
        $this->assertSame('5000.0000', (string) $product->fresh()->avg_cost);

        // 1. Void tx1 (2 pcs @ snapshot 0) -> stock becomes 12.0000, avg_cost MUST stay 5000.0000!
        $tx1Id = (int) $tx1->json('transaction.id');
        $this->actingAs($manajer)->postJson("/pos/transactions/{$tx1Id}/void", [
            'manager_pin' => '123456',
            'reason' => 'Salah input nota sebelum stok masuk',
        ])->assertOk();

        $this->assertSame('12.0000', (string) $product->fresh()->stock_qty);
        $this->assertSame('5000.0000', (string) $product->fresh()->avg_cost);

        // 2. Return tx2 (2 pcs @ snapshot 0, good_restock) -> stock becomes 14.0000, avg_cost MUST stay 5000.0000!
        $tx2Id = (int) $tx2->json('transaction.id');
        $tx2ItemId = (int) $tx2->json('transaction.items.0.id');

        $this->actingAs($manajer)->postJson("/pos/transactions/{$tx2Id}/returns", [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => 'Tukar barang layak jual',
            'refund_cash' => 15000,
            'refund_qris' => 0,
            'debt_reduction_amount' => 0,
            'items' => [
                [
                    'transaction_item_id' => $tx2ItemId,
                    'qty_returned' => 2,
                    'restock_condition' => 'good_restock',
                ],
            ],
        ])->assertCreated();

        $this->assertSame('14.0000', (string) $product->fresh()->stock_qty);
        $this->assertSame('5000.0000', (string) $product->fresh()->avg_cost);
    }

    public function test_refund_cap_distributes_excess_across_lines_without_making_any_line_negative(): void
    {
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $pcs = Unit::query()->where('code', 'pcs')->firstOrFail();

        $itemBig = Product::query()->create([
            'store_id' => $manajer->store_id,
            'base_unit_id' => $pcs->id,
            'sku' => 'CAP-BIG-01',
            'name' => 'Barang Utama Rp 10.300',
            'stock_qty' => '20.0000',
            'avg_cost' => '7000.0000',
            'last_buy_cost' => '7000.0000',
            'is_active' => true,
        ]);
        $unitBig = ProductUnit::query()->create([
            'store_id' => $manajer->store_id,
            'product_id' => $itemBig->id,
            'unit_id' => $pcs->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'sell_price' => '10300.00',
            'is_default_pos_unit' => true,
        ]);

        $itemTiny = Product::query()->create([
            'store_id' => $manajer->store_id,
            'base_unit_id' => $pcs->id,
            'sku' => 'CAP-TINY-01',
            'name' => 'Permen Ecer Rp 100',
            'stock_qty' => '50.0000',
            'avg_cost' => '50.0000',
            'last_buy_cost' => '50.0000',
            'is_active' => true,
        ]);
        $unitTiny = ProductUnit::query()->create([
            'store_id' => $manajer->store_id,
            'product_id' => $itemTiny->id,
            'unit_id' => $pcs->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'sell_price' => '100.00',
            'is_default_pos_unit' => true,
        ]);

        $this->actingAs($manajer)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        // Subtotal = 10.300 + 100 = 10.400, cash rounding = -400 -> grand_total = 10.000
        $txRes = $this->actingAs($manajer)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'rounding_amount' => -400,
            'payment_method' => 'cash',
            'paid_cash' => 10000,
            'cash_received' => 10000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $itemBig->id, 'product_unit_id' => $unitBig->id, 'qty' => 1],
                ['product_id' => $itemTiny->id, 'product_unit_id' => $unitTiny->id, 'qty' => 1],
            ],
        ])->assertCreated();

        $txId = (int) $txRes->json('transaction.id');
        $bigTxItemId = (int) $txRes->json('transaction.items.0.id');
        $tinyTxItemId = (int) $txRes->json('transaction.items.1.id');

        // Return both items with the Rp 100 item LAST: excess Rp 400 exceeds Rp 100!
        $retRes = $this->actingAs($manajer)->postJson("/pos/transactions/{$txId}/returns", [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => 'Retur penuh nota pembulatan tunai -400',
            'refund_cash' => 10000,
            'refund_qris' => 0,
            'debt_reduction_amount' => 0,
            'items' => [
                ['transaction_item_id' => $bigTxItemId, 'qty_returned' => 1, 'restock_condition' => 'good_restock'],
                ['transaction_item_id' => $tinyTxItemId, 'qty_returned' => 1, 'restock_condition' => 'good_restock'],
            ],
        ])->assertCreated();

        $returnModel = TransactionReturn::query()
            ->with('items')
            ->findOrFail($retRes->json('return.id'));

        $this->assertSame('10000.00', (string) $returnModel->total_refund_amount);

        $lineSum = BigDecimal::zero()->toScale(2);
        foreach ($returnModel->items as $retItem) {
            $lineVal = BigDecimal::of((string) $retItem->refund_line_total);
            $this->assertFalse(
                $lineVal->isNegative(),
                "refund_line_total must never be negative, got {$retItem->refund_line_total}"
            );
            $lineSum = $lineSum->plus($lineVal);
        }

        $this->assertSame('10000.00', (string) $lineSum);
        $tinyRetLine = $returnModel->items->firstWhere('transaction_item_id', $tinyTxItemId);
        $bigRetLine = $returnModel->items->firstWhere('transaction_item_id', $bigTxItemId);
        $this->assertSame('0.00', (string) $tinyRetLine?->refund_line_total);
        $this->assertSame('10000.00', (string) $bigRetLine?->refund_line_total);
    }

    public function test_damaged_writeoff_return_creates_balanced_two_step_stock_ledger_and_counts_loss_once(): void
    {
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $pcs = Unit::query()->where('code', 'pcs')->firstOrFail();
        $today = CarbonImmutable::now('Asia/Jakarta')->format('Y-m-d');

        $product = Product::query()->create([
            'store_id' => $manajer->store_id,
            'base_unit_id' => $pcs->id,
            'sku' => 'LEDGER-BAL-01',
            'name' => 'Susu Botol Kaca 250ml',
            'stock_qty' => '0.0000',
            'avg_cost' => '0.0000',
            'last_buy_cost' => '0.0000',
            'is_active' => true,
        ]);

        $pcsUnit = ProductUnit::query()->create([
            'store_id' => $manajer->store_id,
            'product_id' => $product->id,
            'unit_id' => $pcs->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'sell_price' => '6000.00',
            'is_default_pos_unit' => true,
        ]);

        // 1. Stock-in 10 pcs @ Rp 4.000 (0 -> 10)
        $this->actingAs($manajer)->post('/stock-in', [
            'source_type' => 'manual',
            'invoice_date' => $today,
            'items' => [
                [
                    'product_id' => $product->id,
                    'product_unit_id' => $pcsUnit->id,
                    'qty_input' => '10',
                    'conversion_factor' => '1',
                    'save_conversion_as_default' => false,
                    'unit_buy_price' => '4000',
                    'line_discount' => '0',
                    'confirmed_base_sell_price' => '6000',
                ],
            ],
        ])->assertRedirect(route('stock-in'));

        // 2. Sell 4 pcs @ Rp 6.000 (10 -> 6)
        $this->actingAs($manajer)->postJson('/pos/shifts/open', ['opening_cash' => 50000])->assertCreated();
        $txRes = $this->actingAs($manajer)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 24000,
            'cash_received' => 24000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $product->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 4],
            ],
        ])->assertCreated();

        $txId = (int) $txRes->json('transaction.id');
        $txItemId = (int) $txRes->json('transaction.items.0.id');

        // 3. Return 2 pcs as damaged_writeoff -> must log return_damaged_in (6 -> 8) then damage_out (8 -> 6)
        $retRes = $this->actingAs($manajer)->postJson("/pos/transactions/{$txId}/returns", [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => '2 botol retak waktu dibuka',
            'refund_cash' => 12000,
            'refund_qris' => 0,
            'debt_reduction_amount' => 0,
            'items' => [
                [
                    'transaction_item_id' => $txItemId,
                    'qty_returned' => 2,
                    'restock_condition' => 'damaged_writeoff',
                ],
            ],
        ])->assertCreated();

        $returnId = (int) $retRes->json('return.id');
        $product->refresh();
        $this->assertSame('6.0000', (string) $product->stock_qty);

        $movements = StockMovement::query()
            ->where('product_id', $product->id)
            ->orderBy('id')
            ->get();

        $this->assertCount(4, $movements);
        $this->assertSame(
            ['purchase_in', 'sale_out', 'return_damaged_in', 'damage_out'],
            $movements->pluck('movement_type')->all()
        );

        // Verify ledger balance invariant on EVERY movement row AND cumulative sum == products.stock_qty
        $runningBalance = BigDecimal::zero()->toScale(4);
        $sumQtyChange = BigDecimal::zero()->toScale(4);

        foreach ($movements as $mov) {
            $before = BigDecimal::of((string) $mov->balance_before);
            $change = BigDecimal::of((string) $mov->qty_change);
            $after = BigDecimal::of((string) $mov->balance_after);

            $this->assertTrue(
                $before->isEqualTo($runningBalance),
                "Expected balance_before {$runningBalance}, got {$before} on {$mov->movement_type}"
            );
            $this->assertTrue(
                $before->plus($change)->isEqualTo($after),
                "Broken row equation on {$mov->movement_type}: {$before} + {$change} != {$after}"
            );

            $runningBalance = $after;
            $sumQtyChange = $sumQtyChange->plus($change);
        }

        $this->assertSame((string) $product->stock_qty, (string) $sumQtyChange);
        $this->assertSame($returnId, (int) $movements[2]->reference_id);
        $this->assertSame($returnId, (int) $movements[3]->reference_id);

        // Verify P&L counts damaged loss EXACTLY ONCE (2 * 4.000 = 8.000)
        /** @var FinanceReportService $finance */
        $finance = app(FinanceReportService::class);
        $report = $finance->buildPeriodReport($manajer->store_id, $today, $today, 'Asia/Jakarta');

        $this->assertSame('12000.00', $report['pnl']['net_revenue']); // 24.000 - 12.000
        $this->assertSame('8000.00', $report['pnl']['net_cogs']); // 16.000 - 8.000
        $this->assertSame('4000.00', $report['pnl']['gross_profit']);
        $this->assertSame('8000.00', $report['pnl']['stock_damage_loss']); // counted 1x!
        $this->assertSame('-4000.00', $report['pnl']['net_profit']);
    }

    public function test_inertia_shares_rotated_csrf_token_after_login_and_csrf_cookie_endpoint_returns_fresh_token(): void
    {
        // 1. Visit /login as guest and capture pre-login guest session token
        $this->get('/login')->assertOk();
        $guestToken = session()->token();
        $this->assertNotEmpty($guestToken);

        // 2. Submit login -> session regenerates & CSRF token rotates
        $this->post('/login', [
            'username' => 'kasir',
            'password' => 'password123',
        ])->assertRedirect('/pos');

        $postLoginToken = session()->token();
        $this->assertNotEmpty($postLoginToken);
        $this->assertNotSame($guestToken, $postLoginToken);

        // 3. Inertia SPA visit to /pos MUST share the new rotated csrf_token in props
        $this->get('/pos')
            ->assertOk()
            ->assertInertia(fn (AssertableInertia $page) => $page
                ->component('Pos/Index')
                ->where('csrf_token', $postLoginToken)
            );

        // 4. Lightweight /api/auth/csrf-cookie returns the exact live session token for 419 self-healing
        $this->getJson('/api/auth/csrf-cookie')
            ->assertOk()
            ->assertJsonPath('csrf_token', $postLoginToken);
    }

    public function test_native_xlsx_export_roundtrips_multi_column_and_batch_auto_creates_missing_products_safely(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();

        // 1. Download native multi-column .xlsx template and parse it back via LocalExcelFallbackParser
        $tplRes = $this->actingAs($kasir)->get('/stock-in/excel-template');
        $tplRes->assertOk();
        $filePath = $tplRes->getFile()->getPathname();

        $parser = app(LocalExcelFallbackParser::class);
        $parsed = $parser->parse($filePath, [], ['pcs', 'dus', 'kg']);
        $this->assertSame(
            ['sku', 'nama_barang', 'satuan', 'isi_kemasan', 'qty', 'harga_beli', 'diskon'],
            $parsed['headers_detected']
        );
        $this->assertCount(3, $parsed['valid_rows']);
        $this->assertSame('IDM-GRG-01', $parsed['valid_rows'][0]['sku_or_barcode']);

        // 2. Product catalog Excel export works & hides HPP columns from staff!
        $expRes = $this->actingAs($kasir)->get('/products/export-excel');
        $expRes->assertOk();
        $expParsed = $parser->parse($expRes->getFile()->getPathname());
        $this->assertNotContains('hpp_rata_rata', $expParsed['headers_detected']);
        $this->assertNotContains('harga_beli_terakhir', $expParsed['headers_detected']);

        // 3. Batch auto-create missing products from Stock-In (with packaging unit dus isi 24) & zero cost leak to staff
        $batchRes = $this->actingAs($kasir)
            ->postJson('/stock-in/quick-products-batch', [
                'items' => [
                    [
                        'name' => 'Teh Botol Sosro Kotak 250ml',
                        'sku' => 'TBS-KTK-250',
                        'unit_code' => 'dus',
                        'conversion_factor' => 24,
                        'unit_buy_price' => 72000,
                    ],
                ],
            ])
            ->assertCreated();

        $createdProd = $batchRes->json('products.0');
        $this->assertSame('Teh Botol Sosro Kotak 250ml', $createdProd['name']);
        $this->assertCount(2, $createdProd['units']); // base pcs + packaging dus (24)
        $this->assertArrayNotHasKey('avg_cost', $createdProd);
        $this->assertArrayNotHasKey('last_buy_cost', $createdProd);
    }
}
