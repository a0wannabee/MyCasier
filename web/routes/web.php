<?php

use App\Http\Controllers\Admin\SettingsController;
use App\Http\Controllers\Admin\UserManagementController;
use App\Http\Controllers\Auth\AuthController;
use App\Http\Controllers\Catalog\CategoryController;
use App\Http\Controllers\Catalog\ProductController;
use App\Http\Controllers\Catalog\SupplierController;
use App\Http\Controllers\Catalog\UnitController;
use App\Http\Controllers\Finance\FinanceController;
use App\Http\Controllers\Inventory\StockInController;
use App\Http\Controllers\OverviewController;
use App\Http\Controllers\Pos\KasbonController;
use App\Http\Controllers\Pos\PosController;
use App\Http\Controllers\Pos\TransactionActionController;
use Illuminate\Support\Facades\Route;

// Lightweight CSRF refresh endpoint (updates XSRF-TOKEN cookie & returns current session token)
Route::get('/api/auth/csrf-cookie', fn () => response()->json([
    'csrf_token' => csrf_token(),
]))->name('auth.csrf-cookie');

// Guest routes
Route::middleware('guest')->group(function (): void {
    Route::get('/login', [AuthController::class, 'showLogin'])->name('login');
    Route::post('/login', [AuthController::class, 'login'])->name('login.attempt');
});

// Authenticated routes
Route::middleware('auth')->group(function (): void {
    Route::post('/logout', [AuthController::class, 'logout'])->name('logout');
    Route::post('/api/auth/verify-pin', [AuthController::class, 'verifyPin'])->name('auth.verify-pin');

    Route::get('/', [OverviewController::class, 'index'])->name('overview');
    Route::get('/api/system/rust-health', [OverviewController::class, 'rustHealth'])->name('system.rust-health');

    // Barcode linking, reactivation, & internal EAN-13 generation (authorizes products.manage or Manager PIN)
    Route::post('/products/units/{productUnit}/link-barcode', [ProductController::class, 'linkBarcode'])
        ->name('products.units.link-barcode');
    Route::post('/products/{product}/reactivate', [ProductController::class, 'reactivate'])
        ->name('products.reactivate');
    Route::post('/products/generate-internal-barcode', [ProductController::class, 'generateInternalBarcode'])
        ->name('products.generate-internal-barcode');

    // Catalog & Multi-Unit Management (Day 2)
    Route::middleware('permission:products.manage')->group(function (): void {
        Route::get('/products', [ProductController::class, 'index'])->name('products');
        Route::get('/products/export-excel', [ProductController::class, 'exportExcel'])->name('products.export-excel');
        Route::post('/products', [ProductController::class, 'store'])->name('products.store');
        Route::put('/products/{product}', [ProductController::class, 'update'])->name('products.update');
        Route::post('/products/{product}/toggle-pin', [ProductController::class, 'togglePin'])->name('products.toggle-pin');
        Route::delete('/products/{product}', [ProductController::class, 'destroy'])->name('products.destroy');

        Route::post('/categories', [CategoryController::class, 'store'])->name('categories.store');
        Route::put('/categories/{category}', [CategoryController::class, 'update'])->name('categories.update');
        Route::delete('/categories/{category}', [CategoryController::class, 'destroy'])->name('categories.destroy');

        Route::post('/units', [UnitController::class, 'store'])->name('units.store');
        Route::put('/units/{unit}', [UnitController::class, 'update'])->name('units.update');
        Route::delete('/units/{unit}', [UnitController::class, 'destroy'])->name('units.destroy');

        Route::post('/suppliers', [SupplierController::class, 'store'])->name('suppliers.store');
        Route::put('/suppliers/{supplier}', [SupplierController::class, 'update'])->name('suppliers.update');
        Route::delete('/suppliers/{supplier}', [SupplierController::class, 'destroy'])->name('suppliers.destroy');
    });

    // POS & Kasbon (Days 5-6)
    Route::middleware('permission:pos.access')->group(function (): void {
        Route::get('/pos', [PosController::class, 'index'])->name('pos');
        Route::post('/pos/shifts/open', [PosController::class, 'openShift'])->name('pos.shifts.open');
        Route::post('/pos/shifts/drawer-log', [PosController::class, 'addDrawerLog'])->name('pos.shifts.drawer-log');
        Route::post('/pos/shifts/close', [PosController::class, 'closeShift'])->name('pos.shifts.close');
        Route::post('/pos/checkout', [PosController::class, 'checkout'])->name('pos.checkout');
        Route::post('/pos/customers/quick', [PosController::class, 'quickCreateCustomer'])->name('pos.customers.quick');
        Route::post('/pos/transactions/{transaction}/void', [TransactionActionController::class, 'void'])->name('pos.transactions.void');
        Route::post('/pos/transactions/{transaction}/returns', [TransactionActionController::class, 'storeReturn'])->name('pos.transactions.returns');

        Route::get('/kasbon', [KasbonController::class, 'index'])->name('kasbon');
        Route::post('/kasbon/customers', [KasbonController::class, 'storeCustomer'])->name('kasbon.customers.store');
        Route::put('/kasbon/customers/{customer}', [KasbonController::class, 'updateCustomer'])
            ->middleware('permission:pos.override_debt_limit')
            ->name('kasbon.customers.update');
        Route::post('/kasbon/payments', [KasbonController::class, 'recordPayment'])->name('kasbon.payments.store');
    });

    // Stock-In Manual, Excel Rust Parser, & AI Receipt (Days 3-4)
    Route::middleware('permission:inventory.stock_in')->group(function (): void {
        Route::get('/stock-in', [StockInController::class, 'index'])->name('stock-in');
        Route::post('/stock-in', [StockInController::class, 'store'])->name('stock-in.store');
        Route::post('/stock-in/excel-preview', [StockInController::class, 'previewExcel'])->name('stock-in.excel-preview');
        Route::get('/stock-in/excel-template', [StockInController::class, 'downloadExcelTemplate'])->name('stock-in.excel-template');
        Route::post('/stock-in/ai-extract', [StockInController::class, 'extractAiReceipt'])->name('stock-in.ai-extract');
        Route::post('/stock-in/quick-product', [StockInController::class, 'quickCreateProduct'])->name('stock-in.quick-product');
        Route::post('/stock-in/quick-products-batch', [StockInController::class, 'quickCreateProductsBatch'])->name('stock-in.quick-products-batch');
        Route::get('/stock-in/receipt-image/{folder}/{filename}', [StockInController::class, 'showReceiptImage'])
            ->where('folder', 'receipts|receipts-webp')
            ->name('stock-in.receipt-image');
    });

    // Finance Macro Dashboard — STRICTLY BLOCKED (403) FOR STAFF
    Route::middleware('permission:finance.view_dashboard')->group(function (): void {
        Route::get('/finance', [FinanceController::class, 'index'])->name('finance');
        Route::post('/finance/entries', [FinanceController::class, 'storeEntry'])
            ->middleware('permission:finance.manage_expenses')
            ->name('finance.entries.store');
        Route::post('/finance/damage-writeoff', [FinanceController::class, 'recordDamage'])
            ->middleware('permission:finance.manage_expenses')
            ->name('finance.damage.store');
        Route::post('/finance/drawer-logs/{cashDrawerLog}/approve', [FinanceController::class, 'approveDrawerLog'])
            ->middleware('permission:finance.manage_expenses')
            ->name('finance.drawer-logs.approve');
        Route::get('/finance/qris-summary', [FinanceController::class, 'dailyQrisSummary'])
            ->middleware('permission:finance.reconcile_qris')
            ->name('finance.qris.summary');
        Route::post('/finance/qris-reconciliations', [FinanceController::class, 'storeQrisReconciliation'])
            ->middleware('permission:finance.reconcile_qris')
            ->name('finance.qris.store');
        Route::post('/finance/payables/{stockReceipt}/pay', [FinanceController::class, 'payPayable'])
            ->middleware('permission:finance.manage_expenses')
            ->name('finance.payables.pay');
    });

    // Public-to-authenticated QRIS static image stream (usable by POS cashiers)
    Route::get('/settings/qris-image/{filename}', [SettingsController::class, 'showQrisImage'])
        ->middleware('permission:pos.access')
        ->name('settings.qris-image');

    // Super Admin Users & Settings — STRICTLY BLOCKED (403) FOR STAFF & MANAGER
    Route::middleware('permission:admin.settings')->group(function (): void {
        Route::get('/users', [UserManagementController::class, 'index'])->name('users');
        Route::post('/users', [UserManagementController::class, 'store'])->name('users.store');
        Route::put('/users/{managedUser}', [UserManagementController::class, 'update'])->name('users.update');

        Route::get('/settings', [SettingsController::class, 'index'])->name('settings');
        Route::put('/settings/profile', [SettingsController::class, 'updateProfile'])->name('settings.profile');
        Route::put('/settings/receipt', [SettingsController::class, 'updateReceipt'])->name('settings.receipt');
        Route::put('/settings/inventory-rules', [SettingsController::class, 'updateInventoryRules'])->name('settings.inventory-rules');
        Route::post('/settings/qris', [SettingsController::class, 'updateQris'])->name('settings.qris');
        Route::put('/settings/ai-vision', [SettingsController::class, 'updateAiVision'])->name('settings.ai-vision');
        Route::post('/settings/ai-vision/test', [SettingsController::class, 'testAiVision'])->name('settings.ai-vision.test');
        Route::put('/settings/rbac', [SettingsController::class, 'updateRbac'])->name('settings.rbac');
        Route::get('/settings/backup-download', [SettingsController::class, 'downloadBackup'])->name('settings.backup');
    });
});
