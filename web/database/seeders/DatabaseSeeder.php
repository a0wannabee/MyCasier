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

        // 4. Default Users (development credentials)
        $superAdmin = User::query()->firstOrCreate(
            ['username' => 'superadmin'],
            [
                'store_id' => $store->id,
                'role_id' => $superAdminRole->id,
                'name' => 'Super Admin Toko',
                'email' => 'admin@mycasier.local',
                'password' => Hash::make('password123'),
                'pin_hash' => Hash::make('123456'),
                'is_active' => true,
            ]
        );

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
                'model' => 'gemini-3.8-flash',
                'api_key_encrypted' => null,
            ],
        ];

        foreach ($defaultSettings as $namespace => $payload) {
            StoreSetting::query()->updateOrCreate(
                ['store_id' => $store->id, 'namespace' => $namespace],
                ['payload' => $payload, 'updated_by' => $superAdmin->id]
            );
        }
    }
}
