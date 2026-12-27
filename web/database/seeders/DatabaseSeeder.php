<?php

namespace Database\Seeders;

use App\Models\Permission;
use App\Models\Role;
use App\Models\Store;
use App\Models\StoreSetting;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        // 1. Default Store (MAIN-01)
        $store = Store::query()->firstOrCreate(
            ['code' => 'MAIN-01'],
            [
                'name' => 'MyCasier Store',
                'address' => 'Alamat Toko (atur di Pengaturan)',
                'phone' => null,
                'timezone' => 'Asia/Jakarta',
                'is_active' => true,
            ]
        );

        // 2. System Roles
        $superAdminRole = Role::query()->firstOrCreate(
            ['slug' => 'super_admin'],
            ['name' => 'Super Admin', 'is_system' => true]
        );
        $managerRole = Role::query()->firstOrCreate(
            ['slug' => 'manager'],
            ['name' => 'Manajer', 'is_system' => true]
        );
        $staffRole = Role::query()->firstOrCreate(
            ['slug' => 'staff'],
            ['name' => 'Pegawai', 'is_system' => true]
        );

        // 3. Standard Permissions Matrix (sesuai schema.md & prd.md v1.4.1)
        $permissionsData = [
            ['slug' => 'pos.access', 'module' => 'Kasir (POS)', 'description' => 'Mengakses layar kasir, buka/tutup shift, transaksi, dan cetak struk'],
            ['slug' => 'pos.void_approve', 'module' => 'Kasir (POS)', 'description' => 'Memberikan otorisasi PIN untuk membatalkan (Void) transaksi di shift aktif'],
            ['slug' => 'pos.return_approve', 'module' => 'Kasir (POS)', 'description' => 'Memberikan otorisasi PIN untuk retur sebagian atau penuh'],
            ['slug' => 'pos.override_debt_limit', 'module' => 'Kasbon', 'description' => 'Memberikan otorisasi PIN untuk kasbon melebihi plafon pelanggan'],
            ['slug' => 'inventory.stock_in', 'module' => 'Inventori', 'description' => 'Input stok masuk (manual, Excel, foto nota AI) beserta konfirmasi isi kemasan & harga jual'],
            ['slug' => 'products.manage', 'module' => 'Inventori', 'description' => 'Mengelola master produk, kategori, satuan, dan konversi multi-satuan'],
            ['slug' => 'finance.view_dashboard', 'module' => 'Keuangan', 'description' => 'Melihat dashboard laba kotor/bersih, HPP historis, omzet toko, dan arus kas riil'],
            ['slug' => 'finance.manage_expenses', 'module' => 'Keuangan', 'description' => 'Mencatat pengeluaran operasional toko dan penyesuaian stok rusak'],
            ['slug' => 'finance.reconcile_qris', 'module' => 'Keuangan', 'description' => 'Melakukan rekonsiliasi harian QRIS statis terhadap mutasi rekening merchant'],
            ['slug' => 'admin.settings', 'module' => 'Super Admin', 'description' => 'Mengatur profil toko, tema, format struk, RBAC, konfigurasi AI, dan backup data'],
        ];

        $permissionIdsBySlug = [];
        foreach ($permissionsData as $perm) {
            $model = Permission::query()->firstOrCreate(
                ['slug' => $perm['slug']],
                ['module' => $perm['module'], 'description' => $perm['description']]
            );
            $permissionIdsBySlug[$perm['slug']] = $model->id;
        }

        // Attach Permissions per Role
        $superAdminRole->permissions()->sync(array_values($permissionIdsBySlug));

        $managerRole->permissions()->sync([
            $permissionIdsBySlug['pos.access'],
            $permissionIdsBySlug['pos.void_approve'],
            $permissionIdsBySlug['pos.return_approve'],
            $permissionIdsBySlug['pos.override_debt_limit'],
            $permissionIdsBySlug['inventory.stock_in'],
            $permissionIdsBySlug['products.manage'],
            $permissionIdsBySlug['finance.view_dashboard'],
            $permissionIdsBySlug['finance.manage_expenses'],
            $permissionIdsBySlug['finance.reconcile_qris'],
        ]);

        $staffRole->permissions()->sync([
            $permissionIdsBySlug['pos.access'],
            $permissionIdsBySlug['inventory.stock_in'],
            $permissionIdsBySlug['products.manage'],
        ]);

        // 4. Users (production-safe: demo accounts ONLY in local/testing or SEED_DEMO_USERS=true)
        $isDemoEnv = app()->environment(['local', 'testing'])
            || filter_var(env('SEED_DEMO_USERS', false), FILTER_VALIDATE_BOOL);

        $adminPassword = (string) env('ADMIN_PASSWORD', $isDemoEnv ? 'password123' : '');
        $adminPin = (string) env('ADMIN_PIN', $isDemoEnv ? '123456' : '');

        if (! $isDemoEnv) {
            if (strlen($adminPassword) < 10 || $adminPassword === 'password123') {
                throw new \RuntimeException(
                    'Production seeding diblokir: set ADMIN_PASSWORD (min 10 karakter, bukan default) di .env.'
                );
            }
            if (preg_match('/^\d{6}$/', $adminPin) !== 1 || $adminPin === '123456') {
                throw new \RuntimeException(
                    'Production seeding diblokir: set ADMIN_PIN (6 digit unik, bukan 123456) di .env.'
                );
            }
        }

        $superAdmin = User::query()->firstOrCreate(
            ['username' => (string) env('ADMIN_USERNAME', 'superadmin')],
            [
                'store_id' => $store->id,
                'role_id' => $superAdminRole->id,
                'name' => 'Super Admin Toko',
                'email' => (string) env('ADMIN_EMAIL', 'admin@mycasier.local'),
                'password' => Hash::make($adminPassword),
                'pin_hash' => Hash::make($adminPin),
                'is_active' => true,
            ]
        );

        if ($isDemoEnv) {
            User::query()->firstOrCreate(
                ['username' => 'manajer'],
                [
                    'store_id' => $store->id,
                    'role_id' => $managerRole->id,
                    'name' => 'Manajer Toko',
                    'email' => 'manajer@mycasier.local',
                    'password' => Hash::make('password123'),
                    'pin_hash' => Hash::make('123456'),
                    'is_active' => true,
                ]
            );

            User::query()->firstOrCreate(
                ['username' => 'kasir'],
                [
                    'store_id' => $store->id,
                    'role_id' => $staffRole->id,
                    'name' => 'Pegawai Kasir',
                    'email' => 'kasir@mycasier.local',
                    'password' => Hash::make('password123'),
                    'pin_hash' => null,
                    'is_active' => true,
                ]
            );
        }

        // 5. Default Units (termasuk barang curah allow_decimal = true)
        $units = [
            ['code' => 'pcs', 'name' => 'Pieces', 'allow_decimal' => false],
            ['code' => 'pack', 'name' => 'Pack', 'allow_decimal' => false],
            ['code' => 'rtg', 'name' => 'Renteng', 'allow_decimal' => false],
            ['code' => 'dus', 'name' => 'Dus / Karton', 'allow_decimal' => false],
            ['code' => 'kg', 'name' => 'Kilogram', 'allow_decimal' => true],
            ['code' => 'ons', 'name' => 'Ons', 'allow_decimal' => true],
            ['code' => 'gr', 'name' => 'Gram', 'allow_decimal' => true],
            ['code' => 'ltr', 'name' => 'Liter', 'allow_decimal' => true],
        ];

        foreach ($units as $unit) {
            DB::table('units')->updateOrInsert(
                ['store_id' => $store->id, 'code' => $unit['code']],
                ['name' => $unit['name'], 'allow_decimal' => $unit['allow_decimal']]
            );
        }

        // 6. Default Categories
        $categories = [
            ['name' => 'Sembako & Curah', 'color_hex' => '#16A34A', 'sort_order' => 1],
            ['name' => 'Makanan Instan', 'color_hex' => '#2563EB', 'sort_order' => 2],
            ['name' => 'Minuman', 'color_hex' => '#0EA5E9', 'sort_order' => 3],
            ['name' => 'Kebutuhan Rumah Tangga', 'color_hex' => '#EC4899', 'sort_order' => 4],
            ['name' => 'Rokok & Lainnya', 'color_hex' => '#F59E0B', 'sort_order' => 5],
        ];

        foreach ($categories as $category) {
            DB::table('categories')->updateOrInsert(
                ['store_id' => $store->id, 'name' => $category['name']],
                [
                    'color_hex' => $category['color_hex'],
                    'sort_order' => $category['sort_order'],
                    'is_active' => true,
                ]
            );
        }

        // 7. Default Store Settings (No-Code Config JSONB)
        $defaultSettings = [
            'branding' => [
                'accent_preset' => 'royal_cobalt',
                'primary_hex' => '#2563EB',
                'default_theme' => 'light',
            ],
            'receipt' => [
                'paper_width_mm' => 58,
                'header_lines' => ['MYCASIER STORE'],
                'footer_lines' => ['Terima kasih telah berbelanja!'],
                'show_cashier_name' => true,
                'show_customer_total_debt' => true,
                'auto_kick_drawer_on_cash' => true,
            ],
            'inventory_rules' => [
                'block_zero_cost_sale' => true,
                'sell_price_rounding_step' => 500,
            ],
            'ai_vision' => [
                'provider' => 'gemini',
                'model' => 'gemini-3.5-flash-lite',
                'api_key_encrypted' => null,
            ],
            'barcode_rules' => [
                'internal_prefix' => '20',
                'last_internal_seq' => 0,
            ],
        ];

        foreach ($defaultSettings as $namespace => $payload) {
            StoreSetting::query()->updateOrCreate(
                ['store_id' => $store->id, 'namespace' => $namespace],
                ['payload' => $payload, 'updated_by' => $superAdmin->id]
            );
        }

        // 8. Starter Supplier & Demo Multi-Unit Products (Day 2 Catalog Ready)
        DB::table('suppliers')->updateOrInsert(
            ['store_id' => $store->id, 'name' => 'Agen Sembako Makmur'],
            [
                'phone' => '0812-3456-7890',
                'address' => 'Pasar Induk Blok B-14',
                'notes' => 'Pengiriman rutin setiap Senin & Kamis',
                'created_at' => now(),
                'updated_at' => now(),
            ]
        );

        $unitIds = DB::table('units')
            ->where('store_id', $store->id)
            ->pluck('id', 'code');

        $categoryIds = DB::table('categories')
            ->where('store_id', $store->id)
            ->pluck('id', 'name');

        if (isset($unitIds['pcs'], $unitIds['pack'], $unitIds['dus'], $unitIds['kg'], $unitIds['ons'])) {
            // Produk 1: Indomie Goreng Multi-Satuan (pcs / pack 10 / dus 40)
            $indomieId = DB::table('products')->where('store_id', $store->id)->where('sku', 'IDM-GRG-01')->value('id');
            if (! $indomieId) {
                $indomieId = DB::table('products')->insertGetId([
                    'store_id' => $store->id,
                    'category_id' => $categoryIds['Makanan Instan'] ?? null,
                    'base_unit_id' => $unitIds['pcs'],
                    'sku' => 'IDM-GRG-01',
                    'name' => 'Indomie Goreng Original',
                    'stock_qty' => '120.0000',
                    'min_stock_qty' => '20.0000',
                    'avg_cost' => '2960.0000',
                    'last_buy_cost' => '3000.0000',
                    'is_pinned_pos' => true,
                    'allow_negative_stock' => false,
                    'is_active' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                DB::table('product_units')->insert([
                    [
                        'store_id' => $store->id,
                        'product_id' => $indomieId,
                        'unit_id' => $unitIds['pcs'],
                        'is_base' => true,
                        'conversion_factor' => '1.0000',
                        'barcode' => '089686010947',
                        'sell_price' => '3500.00',
                        'is_default_pos_unit' => true,
                    ],
                    [
                        'store_id' => $store->id,
                        'product_id' => $indomieId,
                        'unit_id' => $unitIds['pack'],
                        'is_base' => false,
                        'conversion_factor' => '10.0000',
                        'barcode' => '089686010948',
                        'sell_price' => '33500.00',
                        'is_default_pos_unit' => false,
                    ],
                    [
                        'store_id' => $store->id,
                        'product_id' => $indomieId,
                        'unit_id' => $unitIds['dus'],
                        'is_base' => false,
                        'conversion_factor' => '40.0000',
                        'barcode' => '089686010949',
                        'sell_price' => '128000.00',
                        'is_default_pos_unit' => false,
                    ],
                ]);
            }

            // Produk 2: Beras Ramos Curah (kg desimal & ons)
            $berasId = DB::table('products')->where('store_id', $store->id)->where('sku', 'BRS-RMS-01')->value('id');
            if (! $berasId) {
                $berasId = DB::table('products')->insertGetId([
                    'store_id' => $store->id,
                    'category_id' => $categoryIds['Sembako & Curah'] ?? null,
                    'base_unit_id' => $unitIds['kg'],
                    'sku' => 'BRS-RMS-01',
                    'name' => 'Beras Ramos Super Curah',
                    'stock_qty' => '48.5000',
                    'min_stock_qty' => '10.0000',
                    'avg_cost' => '13200.0000',
                    'last_buy_cost' => '13500.0000',
                    'is_pinned_pos' => true,
                    'allow_negative_stock' => false,
                    'is_active' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                DB::table('product_units')->insert([
                    [
                        'store_id' => $store->id,
                        'product_id' => $berasId,
                        'unit_id' => $unitIds['kg'],
                        'is_base' => true,
                        'conversion_factor' => '1.0000',
                        'barcode' => null,
                        'sell_price' => '15000.00',
                        'is_default_pos_unit' => true,
                    ],
                    [
                        'store_id' => $store->id,
                        'product_id' => $berasId,
                        'unit_id' => $unitIds['ons'],
                        'is_base' => false,
                        'conversion_factor' => '0.1000',
                        'barcode' => null,
                        'sell_price' => '1600.00',
                        'is_default_pos_unit' => false,
                    ],
                ]);
            }

            // Produk 3: Telur Ayam Negeri (kg desimal — fluktuatif)
            $telurId = DB::table('products')->where('store_id', $store->id)->where('sku', 'TLR-AYM-01')->value('id');
            if (! $telurId) {
                $telurId = DB::table('products')->insertGetId([
                    'store_id' => $store->id,
                    'category_id' => $categoryIds['Sembako & Curah'] ?? null,
                    'base_unit_id' => $unitIds['kg'],
                    'sku' => 'TLR-AYM-01',
                    'name' => 'Telur Ayam Negeri',
                    'stock_qty' => '25.2500',
                    'min_stock_qty' => '5.0000',
                    'avg_cost' => '25500.0000',
                    'last_buy_cost' => '26000.0000',
                    'is_pinned_pos' => true,
                    'allow_negative_stock' => false,
                    'is_active' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                DB::table('product_units')->insert([
                    [
                        'store_id' => $store->id,
                        'product_id' => $telurId,
                        'unit_id' => $unitIds['kg'],
                        'is_base' => true,
                        'conversion_factor' => '1.0000',
                        'barcode' => null,
                        'sell_price' => '28500.00',
                        'is_default_pos_unit' => true,
                    ],
                ]);
            }
        }

        // 9. Demo Customers (for POS Member Pricing & Kasbon testing)
        DB::table('customers')->updateOrInsert(
            ['store_id' => $store->id, 'code' => 'CUST-001'],
            [
                'name' => 'Bu Sari (Warung Sebelah)',
                'phone' => '0813-2200-1188',
                'address' => 'Jl. Melati No. 12',
                'is_member' => true,
                'member_tier' => 'Langganan',
                'allow_debt' => true,
                'credit_limit' => '500000.00',
                'current_debt_balance' => '0.00',
                'created_at' => now(),
                'updated_at' => now(),
            ]
        );

        DB::table('customers')->updateOrInsert(
            ['store_id' => $store->id, 'code' => 'CUST-002'],
            [
                'name' => 'Pak Budi (Pelanggan Umum)',
                'phone' => '0856-9911-3344',
                'address' => 'Komplek Asri Blok C-4',
                'is_member' => false,
                'member_tier' => null,
                'allow_debt' => true,
                'credit_limit' => '250000.00',
                'current_debt_balance' => '0.00',
                'created_at' => now(),
                'updated_at' => now(),
            ]
        );
    }
}
