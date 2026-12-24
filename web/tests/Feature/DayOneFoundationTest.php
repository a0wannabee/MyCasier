<?php

namespace Tests\Feature;

use App\Models\Store;
use App\Models\User;
use App\Services\RustEngineClient;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class DayOneFoundationTest extends TestCase
{
    use RefreshDatabase;

    /** @var array<int, string> */
    private const DOMAIN_TABLES = [
        'stores',
        'roles',
        'permissions',
        'role_permissions',
        'users',
        'store_settings',
        'categories',
        'units',
        'products',
        'product_units',
        'suppliers',
        'product_aliases',
        'stock_receipts',
        'stock_receipt_items',
        'stock_movements',
        'customers',
        'cashier_shifts',
        'cash_drawer_logs',
        'transactions',
        'transaction_items',
        'transaction_returns',
        'transaction_return_items',
        'customer_debts',
        'debt_payments',
        'qris_reconciliations',
        'financial_entries',
        'audit_logs',
    ];

    public function test_all_27_domain_tables_and_laravel_infra_tables_exist(): void
    {
        foreach (self::DOMAIN_TABLES as $table) {
            $this->assertTrue(Schema::hasTable($table), "Tabel domain '{$table}' tidak ditemukan.");
        }

        $this->assertTrue(Schema::hasTable('sessions'));
        $this->assertTrue(Schema::hasTable('cache'));
        $this->assertTrue(Schema::hasTable('jobs'));
    }

    public function test_database_seeder_populates_store_roles_permissions_and_units(): void
    {
        $this->seed();

        $this->assertDatabaseHas('stores', ['code' => 'MAIN-01', 'timezone' => 'Asia/Jakarta']);
        $this->assertDatabaseCount('roles', 3);
        $this->assertDatabaseCount('permissions', 10);
        $this->assertDatabaseCount('units', 8);

        $staff = User::query()->where('username', 'kasir')->firstOrFail();
        $manager = User::query()->where('username', 'manajer')->firstOrFail();
        $superAdmin = User::query()->where('username', 'superadmin')->firstOrFail();

        $this->assertTrue($staff->hasPermission('pos.access'));
        $this->assertTrue($staff->hasPermission('inventory.stock_in'));
        $this->assertFalse($staff->hasPermission('finance.view_dashboard'));
        $this->assertFalse($staff->hasPermission('admin.settings'));

        $this->assertTrue($manager->hasPermission('finance.view_dashboard'));
        $this->assertTrue($manager->hasPermission('pos.void_approve'));
        $this->assertFalse($manager->hasPermission('admin.settings'));

        $this->assertTrue($superAdmin->hasPermission('admin.settings'));
    }

    public function test_barcode_uniqueness_is_scoped_per_store_id(): void
    {
        $this->seed();

        $store1 = Store::query()->where('code', 'MAIN-01')->firstOrFail();
        $store2 = Store::query()->create([
            'code' => 'BRANCH-02',
            'name' => 'Cabang Dua',
            'timezone' => 'Asia/Jakarta',
        ]);

        $unit1Id = DB::table('units')->where('store_id', $store1->id)->where('code', 'pcs')->value('id');
        $unit2Id = DB::table('units')->insertGetId([
            'store_id' => $store2->id,
            'code' => 'pcs',
            'name' => 'Pieces',
            'allow_decimal' => false,
        ]);

        $product1Id = DB::table('products')->insertGetId([
            'store_id' => $store1->id,
            'base_unit_id' => $unit1Id,
            'sku' => 'IDM-001',
            'name' => 'Indomie Goreng',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $product2Id = DB::table('products')->insertGetId([
            'store_id' => $store2->id,
            'base_unit_id' => $unit2Id,
            'sku' => 'IDM-001',
            'name' => 'Indomie Goreng',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Barcode identik di 2 toko berbeda HARUS diperbolehkan
        DB::table('product_units')->insert([
            'store_id' => $store1->id,
            'product_id' => $product1Id,
            'unit_id' => $unit1Id,
            'is_base' => true,
            'conversion_factor' => 1,
            'barcode' => '9998887776661',
            'sell_price' => 3500,
        ]);
        DB::table('product_units')->insert([
            'store_id' => $store2->id,
            'product_id' => $product2Id,
            'unit_id' => $unit2Id,
            'is_base' => true,
            'conversion_factor' => 1,
            'barcode' => '9998887776661',
            'sell_price' => 3600,
        ]);

        $this->assertSame(
            2,
            DB::table('product_units')->where('barcode', '9998887776661')->count()
        );

        // Barcode duplikat di toko yang SAMA harus gagal constraint
        $unit1PackId = DB::table('units')->where('store_id', $store1->id)->where('code', 'pack')->value('id');
        $this->expectException(QueryException::class);
        DB::table('product_units')->insert([
            'store_id' => $store1->id,
            'product_id' => $product1Id,
            'unit_id' => $unit1PackId,
            'is_base' => false,
            'conversion_factor' => 10,
            'barcode' => '9998887776661',
            'sell_price' => 33500,
        ]);
    }

    public function test_rust_engine_client_sends_internal_token_and_parses_health(): void
    {
        Http::fake([
            'http://127.0.0.1:8081/internal/v1/health' => Http::response([
                'status' => 'ok',
                'service' => 'mycasier-rust-engine',
                'version' => '0.1.0',
                'uptime_seconds' => 42,
                'capabilities' => ['excel_parse', 'receipt_ocr_vision'],
            ], 200),
        ]);

        $client = new RustEngineClient(
            baseUrl: 'http://127.0.0.1:8081',
            internalToken: 'secret-token-for-testing-12345',
        );

        $health = $client->health();

        $this->assertTrue($health['online']);
        $this->assertSame('ok', $health['status']);
        $this->assertSame('0.1.0', $health['version']);
        $this->assertSame(42, $health['uptime_seconds']);

        Http::assertSent(function (Request $request): bool {
            return $request->url() === 'http://127.0.0.1:8081/internal/v1/health'
                && $request->hasHeader('X-Internal-Token', 'secret-token-for-testing-12345')
                && $request->hasHeader('X-Request-Id');
        });
    }

    public function test_overview_page_renders_with_live_foundation_props(): void
    {
        $this->seed();

        Http::fake([
            '*/internal/v1/health' => Http::response([
                'status' => 'ok',
                'service' => 'mycasier-rust-engine',
                'version' => '0.1.0',
                'uptime_seconds' => 10,
                'capabilities' => ['excel_parse', 'receipt_ocr_vision'],
            ], 200),
        ]);

        $admin = User::query()->where('username', 'superadmin')->firstOrFail();

        $this->actingAs($admin)
            ->get('/')
            ->assertStatus(200)
            ->assertInertia(fn (Assert $page) => $page
                ->component('Overview')
                ->where('systemStatus.domainTablesCount', 27)
                ->where('systemStatus.domainTablesExpected', 27)
                ->where('systemStatus.rolesCount', 3)
                ->where('systemStatus.permissionsCount', 10)
                ->where('systemStatus.rustEngine.online', true)
            );
    }
}
