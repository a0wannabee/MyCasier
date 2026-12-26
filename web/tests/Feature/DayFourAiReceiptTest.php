<?php

namespace Tests\Feature;

use App\Models\Product;
use App\Models\ProductAlias;
use App\Models\ProductUnit;
use App\Models\StoreSetting;
use App\Models\Supplier;
use App\Models\Unit;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class DayFourAiReceiptTest extends TestCase
{
    use RefreshDatabase;

    private function fakePngUpload(string $filename = 'nota.png'): UploadedFile
    {
        // Minimal valid 1x1 PNG binary (does not require PHP GD extension)
        $png = base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
        );

        return UploadedFile::fake()->createWithContent($filename, $png);
    }

    public function test_ai_extract_demo_mode_extracts_items_and_streams_secure_image(): void
    {
        Storage::fake('local');
        $this->seed();
        $staff = User::query()->where('username', 'kasir')->firstOrFail();

        $response = $this->actingAs($staff)
            ->post('/stock-in/ai-extract', [
                'photo' => $this->fakePngUpload('nota-demo.png'),
                'demo_mode' => true,
            ])
            ->assertOk()
            ->assertJsonPath('engine', 'demo-simulation')
            ->assertJsonCount(4, 'items');

        $imageUrl = (string) $response->json('image_url');
        $this->assertNotEmpty($imageUrl);

        // Authenticated user can load receipt image for zoom viewer
        $this->actingAs($staff)->get($imageUrl)->assertOk();
    }

    public function test_ai_extract_forwards_decrypted_key_and_catalog_to_rust_sidecar(): void
    {
        Storage::fake('local');
        $this->seed();
        $manager = User::query()->where('username', 'manajer')->firstOrFail();

        StoreSetting::query()->updateOrCreate(
            ['store_id' => $manager->store_id, 'namespace' => 'ai_vision'],
            [
                'payload' => [
                    'provider' => 'gemini',
                    'model' => 'gemini-3.8-flash',
                    'api_key_encrypted' => Crypt::encryptString('AIza-test-secret-key-999'),
                ],
                'updated_by' => $manager->id,
            ]
        );

        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $dusUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('conversion_factor', '40.0000')->firstOrFail();

        Http::fake([
            '*/internal/v1/receipt-ocr/process' => Http::response([
                'engine' => 'rust-vision',
                'archived_webp_path' => 'receipts/nota-rust.png',
                'supplier_name' => 'Agen Sembako Makmur',
                'supplier_invoice_no' => 'INV-900',
                'invoice_date' => '2026-12-24',
                'items' => [
                    [
                        'raw_ocr_text' => 'IDM GRG 2 DS',
                        'qty_input' => '2',
                        'raw_unit' => 'ds',
                        'unit_buy_price' => '118000',
                        'line_discount' => '0',
                        'subtotal' => '236000',
                        'matched_product_id' => $indomie->id,
                        'matched_product_name' => $indomie->name,
                        'matched_product_unit_id' => $dusUnit->id,
                        'matched_unit_code' => 'dus',
                        'confidence_score' => 0.94,
                        'match_status' => 'high_confidence',
                        'top_candidates' => [],
                    ],
                ],
            ], 200),
        ]);

        $this->actingAs($manager)
            ->post('/stock-in/ai-extract', [
                'photo' => $this->fakePngUpload('nota-rust.png'),
                'demo_mode' => false,
            ])
            ->assertOk()
            ->assertJsonPath('engine', 'rust-vision')
            ->assertJsonPath('items.0.matched_product_id', $indomie->id);

        Http::assertSent(function (Request $request): bool {
            return str_ends_with($request->url(), '/internal/v1/receipt-ocr/process')
                && $request->data()['model'] === 'gemini-3.8-flash'
                && $request->data()['api_key'] === 'AIza-test-secret-key-999'
                && is_array($request->data()['catalog']);
        });
    }

    public function test_quick_create_product_from_ai_review_works_and_hides_historical_cost_for_staff(): void
    {
        $this->seed();
        $staff = User::query()->where('username', 'kasir')->firstOrFail();
        $pcs = Unit::query()->where('code', 'pcs')->firstOrFail();
        $rtg = Unit::query()->where('code', 'rtg')->firstOrFail();

        $res = $this->actingAs($staff)
            ->postJson('/stock-in/quick-product', [
                'name' => 'Kopi Kapal Api Mix',
                'base_unit_id' => $pcs->id,
                'base_sell_price' => '2000',
                'packaging_unit_id' => $rtg->id,
                'packaging_conversion' => '10',
                'packaging_sell_price' => '18500',
            ])
            ->assertCreated()
            ->assertJsonPath('product.name', 'Kopi Kapal Api Mix')
            ->assertJsonCount(2, 'product.units');

        $this->assertArrayNotHasKey('avg_cost', $res->json('product'));
        $this->assertArrayNotHasKey('last_buy_cost', $res->json('product'));
    }

    public function test_committing_ai_receipt_learns_alias_and_subsequent_extraction_hits_exact_alias(): void
    {
        Storage::fake('local');
        $this->seed();
        $staff = User::query()->where('username', 'kasir')->firstOrFail();
        $supplier = Supplier::query()->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $dusUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('conversion_factor', '40.0000')->firstOrFail();

        // Commit 1st AI receipt mapping "IDM GRG 2 DS" -> Indomie Goreng (dus)
        $this->actingAs($staff)
            ->post('/stock-in', [
                'source_type' => 'ai_receipt',
                'supplier_id' => $supplier->id,
                'invoice_date' => '2026-12-24',
                'items' => [
                    [
                        'product_id' => $indomie->id,
                        'product_unit_id' => $dusUnit->id,
                        'raw_ocr_text' => 'IDM GRG 2 DS',
                        'raw_unit_hint' => 'ds',
                        'ai_confidence' => 0.72,
                        'qty_input' => '2',
                        'conversion_factor' => '40',
                        'save_conversion_as_default' => false,
                        'unit_buy_price' => '118000',
                        'line_discount' => '0',
                        'confirmed_base_sell_price' => '3500',
                    ],
                ],
            ])
            ->assertRedirect(route('stock-in'));

        $alias = ProductAlias::query()
            ->where('alias_normalized', 'idm grg 2 ds')
            ->firstOrFail();
        $this->assertSame($indomie->id, $alias->product_id);
        $this->assertSame($dusUnit->id, $alias->product_unit_id);
        $this->assertSame(1, $alias->usage_count);

        // Next extraction with same text MUST hit 100% exact_alias!
        $this->actingAs($staff)
            ->post('/stock-in/ai-extract', [
                'photo' => $this->fakePngUpload('nota-kedua.png'),
                'supplier_id' => $supplier->id,
                'demo_mode' => true,
            ])
            ->assertOk()
            ->assertJsonPath('items.0.match_status', 'exact_alias')
            ->assertJsonPath('items.0.confidence_score', 1)
            ->assertJsonPath('items.0.matched_product_id', $indomie->id);

        // Second commit increments usage_count to 2
        $this->actingAs($staff)
            ->post('/stock-in', [
                'source_type' => 'ai_receipt',
                'supplier_id' => $supplier->id,
                'invoice_date' => '2026-12-24',
                'items' => [
                    [
                        'product_id' => $indomie->id,
                        'product_unit_id' => $dusUnit->id,
                        'raw_ocr_text' => 'IDM GRG 2 DS',
                        'raw_unit_hint' => 'ds',
                        'ai_confidence' => 1.0,
                        'qty_input' => '1',
                        'conversion_factor' => '40',
                        'save_conversion_as_default' => false,
                        'unit_buy_price' => '118000',
                        'line_discount' => '0',
                        'confirmed_base_sell_price' => '3500',
                    ],
                ],
            ])
            ->assertRedirect(route('stock-in'));

        $this->assertSame(2, $alias->fresh()?->usage_count);
    }
}
