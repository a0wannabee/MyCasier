<?php

namespace App\Http\Controllers;

use App\Models\Permission;
use App\Models\Role;
use App\Models\Store;
use App\Models\User;
use App\Services\RustEngineClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Inertia\Inertia;
use Inertia\Response;

class OverviewController extends Controller
{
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

    public function index(Request $request, RustEngineClient $rustEngine): Response|RedirectResponse
    {
        if (! $request->user()?->hasPermission('finance.view_dashboard')) {
            return redirect()->route('pos');
        }

        $installedDomainTables = collect(self::DOMAIN_TABLES)
            ->filter(fn (string $table): bool => Schema::hasTable($table))
            ->count();

        return Inertia::render('Overview', [
            'systemStatus' => [
                'databaseDriver' => DB::getDriverName(),
                'domainTablesCount' => $installedDomainTables,
                'domainTablesExpected' => count(self::DOMAIN_TABLES),
                'storesCount' => Store::query()->count(),
                'rolesCount' => Role::query()->count(),
                'permissionsCount' => Permission::query()->count(),
                'usersCount' => User::query()->count(),
                'unitsCount' => DB::table('units')->count(),
                'categoriesCount' => DB::table('categories')->count(),
                'cacheDriver' => config('cache.default'),
                'sessionDriver' => config('session.driver'),
                'queueDriver' => config('queue.default'),
                'rustEngine' => $rustEngine->health(),
            ],
        ]);
    }

    public function modulePreview(string $module): Response
    {
        $modules = [
            'pos' => ['title' => 'Terminal Kasir (POS)', 'schedule' => 'Hari 5', 'desc' => 'Keranjang Zustand idempoten (client_uuid), multi-satuan, kalkulator Rp -> Kg, Cash/QRIS Statis/Kasbon, & ESC/POS browser.'],
            'stock-in' => ['title' => 'Stok Masuk & AI Foto Nota', 'schedule' => 'Hari 3–4', 'desc' => 'Input manual, streaming Excel Rust (calamine), & ekstraksi foto nota Vision AI dengan konfirmasi isi kemasan & harga jual.'],
            'products' => ['title' => 'Katalog & Multi-Satuan', 'schedule' => 'Hari 2', 'desc' => 'Master produk, kategori, satuan pecahan, barcode unik per toko, & isolasi HPP historis dari role Pegawai.'],
            'kasbon' => ['title' => 'Buku Kasbon & Pelanggan', 'schedule' => 'Hari 6', 'desc' => 'Plafon piutang pelanggan, cicilan idempoten, serta retur sebagian prorata diskon & pajak.'],
            'finance' => ['title' => 'Keuangan & Rekonsiliasi QRIS', 'schedule' => 'Hari 7', 'desc' => 'Dashboard Laba Kotor/Bersih, pengeluaran operasional, stok rusak, & rekonsiliasi harian QRIS Statis vs mutasi bank.'],
            'settings' => ['title' => 'Pengaturan Super Admin', 'schedule' => 'Hari 7', 'desc' => 'Profil & tema warna toko, teks & preview struk 58/80mm, matriks toggle RBAC, upload QRIS, & API Key AI terenkripsi.'],
        ];

        $meta = $modules[$module] ?? $modules['pos'];

        return Inertia::render('ModuleComingSoon', [
            'moduleKey' => $module,
            'title' => $meta['title'],
            'schedule' => $meta['schedule'],
            'description' => $meta['desc'],
        ]);
    }

    public function rustHealth(RustEngineClient $rustEngine): JsonResponse
    {
        return response()->json($rustEngine->health());
    }
}
