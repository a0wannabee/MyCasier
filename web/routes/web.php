<?php

use App\Http\Controllers\Admin\UserManagementController;
use App\Http\Controllers\Auth\AuthController;
use App\Http\Controllers\Catalog\CategoryController;
use App\Http\Controllers\Catalog\ProductController;
use App\Http\Controllers\Catalog\SupplierController;
use App\Http\Controllers\Catalog\UnitController;
use App\Http\Controllers\Inventory\StockInController;
use App\Http\Controllers\OverviewController;
use App\Http\Controllers\Pos\KasbonController;
use App\Http\Controllers\Pos\PosController;
use App\Http\Controllers\Pos\TransactionActionController;
use Illuminate\Support\Facades\Route;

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

    // Catalog & Multi-Unit Management (Day 2)
    Route::middleware('permission:products.manage')->group(function (): void {
        Route::get('/products', [ProductController::class, 'index'])->name('products');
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
        Route::put('/kasbon/customers/{customer}', [KasbonController::class, 'updateCustomer'])->name('kasbon.customers.update');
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
        Route::get('/stock-in/receipt-image/{folder}/{filename}', [StockInController::class, 'showReceiptImage'])
            ->where('folder', 'receipts|receipts-webp')
            ->name('stock-in.receipt-image');
    });

    // Finance Macro Dashboard — STRICTLY BLOCKED (403) FOR STAFF
    Route::middleware('permission:finance.view_dashboard')->group(function (): void {
        Route::get('/finance', [OverviewController::class, 'modulePreview'])->defaults('module', 'finance')->name('finance');
    });

    // Super Admin Users & Settings — STRICTLY BLOCKED (403) FOR STAFF & MANAGER
    Route::middleware('permission:admin.settings')->group(function (): void {
        Route::get('/users', [UserManagementController::class, 'index'])->name('users');
        Route::post('/users', [UserManagementController::class, 'store'])->name('users.store');
        Route::put('/users/{managedUser}', [UserManagementController::class, 'update'])->name('users.update');

        Route::get('/settings', [OverviewController::class, 'modulePreview'])->defaults('module', 'settings')->name('settings');
    });
});
