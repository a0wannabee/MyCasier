<?php

namespace Tests\Feature;

use App\Actions\Auth\VerifyManagerPinAction;
use App\Models\Permission;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\Role;
use App\Models\StoreSetting;
use App\Models\Unit;
use App\Models\User;
use App\Services\RustEngineClient;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;
use Tests\TestCase;

class DayNineAuditRoundTwoTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_staff_cannot_give_manual_discount_server_computes_tax_and_rounding_only_for_cash(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();

        // 1. Staff attempting 100% manual discount -> REJECTED 422!
        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'discount_amount' => 35000,
            'payment_method' => 'cash',
            'paid_cash' => 0,
            'cash_received' => 0,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertStatus(422)->assertJsonValidationErrors(['discount_amount']);

        // 2. Rounding ±Rp 500 rejected on QRIS and Kasbon (only allowed on pure cash!)
        $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'rounding_amount' => -200,
            'payment_method' => 'qris_static',
            'paid_cash' => 0,
            'cash_received' => 0,
            'paid_qris' => 34800,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertStatus(422)->assertJsonValidationErrors(['rounding_amount']);

        // 3. Server-side 11% tax cannot be tampered to 0 by client!
        StoreSetting::query()
            ->where('store_id', $kasir->store_id)
            ->where('namespace', 'inventory_rules')
            ->update([
                'payload' => [
                    'block_zero_cost_sale' => true,
                    'sell_price_rounding_step' => 500,
                    'tax_rate_percent' => 11,
                ],
            ]);

        // Client tries to pay 35.000 ignoring 11% tax (35.000 + 3.850 = 38.850) -> REJECTED 422!
        $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'tax_amount' => 0,
            'payment_method' => 'qris_static',
            'paid_cash' => 0,
            'cash_received' => 0,
            'paid_qris' => 35000,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertStatus(422);

        // Manager gives Rp 5.000 manual discount -> net 30.000 + 11% server tax (3.300) = 33.300 -> SUCCEEDS!
        $this->actingAs($manajer)->postJson('/pos/shifts/open', ['opening_cash' => 50000])->assertCreated();
        $this->actingAs($manajer)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'discount_amount' => 5000,
            'payment_method' => 'qris_static',
            'paid_cash' => 0,
            'cash_received' => 0,
            'paid_qris' => 33300,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertCreated()
            ->assertJsonPath('transaction.tax_amount', '3300.00')
            ->assertJsonPath('transaction.grand_total', '33300.00');
    }

    public function test_rbac_cache_flushes_immediately_and_pin_rate_limit_blocks_across_different_ips(): void
    {
        $superAdmin = User::query()->where('username', 'superadmin')->firstOrFail();
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $staffRole = Role::query()->where('slug', 'staff')->firstOrFail();

        // Warm permission cache for staff
        $this->assertTrue($kasir->hasPermission('products.manage'));

        // Super Admin revokes products.manage from staff
        $remainingPermIds = Permission::query()
            ->whereIn('slug', ['pos.access', 'inventory.stock_in'])
            ->pluck('id')
            ->all();

        $this->actingAs($superAdmin)->put('/settings/rbac', [
            'role_id' => $staffRole->id,
            'permission_ids' => $remainingPermIds,
        ])->assertRedirect();

        // Immediately (0s delay) kasir MUST get 403 on /products!
        $this->actingAs($kasir->fresh())->get('/products')->assertForbidden();

        // Manager PIN rate limit across 5 DIFFERENT device IPs must lock on the 6th attempt!
        /** @var VerifyManagerPinAction $pinVerifier */
        $pinVerifier = app(VerifyManagerPinAction::class);

        for ($i = 1; $i <= 5; $i++) {
            try {
                $pinVerifier->execute($kasir, '000000', 'pos.void_approve', "192.168.1.{$i}");
                $this->fail('Expected ValidationException for wrong PIN');
            } catch (ValidationException) {
                // expected
            }
        }

        // 6th attempt from a brand-new IP (10.10.10.99) MUST throw TooManyRequestsHttpException!
        $this->expectException(TooManyRequestsHttpException::class);
        $pinVerifier->execute($kasir, '123456', 'pos.void_approve', '10.10.10.99');
    }

    public function test_uppercase_login_succeeds_and_empty_rust_token_fails_closed(): void
    {
        // Uppercase "Kasir" login works
        $this->post('/login', [
            'username' => 'Kasir',
            'password' => 'password123',
        ])->assertRedirect('/pos');
        $this->assertAuthenticated();

        // Empty Rust token fails closed without sending weak fallback token
        config(['rust_engine.internal_token' => '']);
        $client = new RustEngineClient;
        $health = $client->health();
        $this->assertFalse($health['online']);
        $this->assertSame('unconfigured', $health['status']);
        $this->assertNull($client->parseExcel('imports/test.xlsx'));
    }

    public function test_excel_matching_avoids_ambiguous_substring_and_unreadable_ai_qty_becomes_zero_needs_review(): void
    {
        Storage::fake('local');
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $kg = Unit::query()->where('code', 'kg')->firstOrFail();

        // Create two products containing the word "Gula"
        foreach (['GULA-01' => 'Gula Merah Aren', 'GULA-02' => 'Permen Gula Asam'] as $sku => $name) {
            $p = Product::query()->create([
                'store_id' => $manajer->store_id,
                'base_unit_id' => $kg->id,
                'sku' => $sku,
                'name' => $name,
                'stock_qty' => '5.0000',
                'min_stock_qty' => '1.0000',
                'avg_cost' => '10000.0000',
                'last_buy_cost' => '10000.0000',
                'is_active' => true,
            ]);
            ProductUnit::query()->create([
                'store_id' => $manajer->store_id,
                'product_id' => $p->id,
                'unit_id' => $kg->id,
                'is_base' => true,
                'conversion_factor' => '1.0000',
                'sell_price' => '14000.00',
                'is_default_pos_unit' => true,
            ]);
        }

        // Upload CSV with ambiguous short name "Gula" (no SKU) -> MUST NOT blindly match Gula Merah or Permen Gula!
        config(['rust_engine.internal_token' => '']); // force local CSV parser
        $csv = "sku,nama_barang,satuan,isi_kemasan,qty,harga_beli,diskon\n,Gula,kg,1,5,12000,0\n";
        $csvFile = UploadedFile::fake()->createWithContent('import.csv', $csv);

        $excelRes = $this->actingAs($manajer)->post('/stock-in/excel-preview', [
            'file' => $csvFile,
        ]);
        $excelRes->assertOk();
        $this->assertNull($excelRes->json('valid_rows.0.matched_product_id'));

        // Unreadable AI qty (null / "??") via fallback Gemini -> returns qty_input = "0" & needs_review (NOT "1"!)
        StoreSetting::query()
            ->where('store_id', $manajer->store_id)
            ->where('namespace', 'ai_vision')
            ->update([
                'payload' => [
                    'provider' => 'gemini',
                    'model' => 'gemini-3.8-flash',
                    'api_key_encrypted' => encrypt('dummy-gemini-key'),
                ],
            ]);

        Http::fake([
            'generativelanguage.googleapis.com/*' => Http::response([
                'candidates' => [[
                    'content' => [
                        'parts' => [[
                            'text' => json_encode([
                                'supplier_name' => 'Agen Test',
                                'items' => [[
                                    'raw_item_text' => 'Indomie Goreng Original',
                                    'qty' => null,
                                    'raw_unit' => 'dus',
                                    'unit_buy_price' => 118000,
                                ]],
                            ]),
                        ]],
                    ],
                ]],
            ], 200),
        ]);

        $tinyPng = (string) base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
        );
        $photo = UploadedFile::fake()->createWithContent('nota.png', $tinyPng);
        $aiRes = $this->actingAs($manajer)->post('/stock-in/ai-extract', [
            'photo' => $photo,
            'demo_mode' => '0',
        ]);

        $aiRes->assertOk()
            ->assertJsonPath('items.0.qty_input', '0')
            ->assertJsonPath('items.0.match_status', 'needs_review');
    }
}
