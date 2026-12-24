<?php

use App\Http\Controllers\OverviewController;
use Illuminate\Support\Facades\Route;

Route::get('/', [OverviewController::class, 'index'])->name('overview');
Route::get('/api/system/rust-health', [OverviewController::class, 'rustHealth'])->name('system.rust-health');

// Preview placeholder routes for Day 1 AppShell navigation (implemented on Days 2-7)
Route::get('/pos', [OverviewController::class, 'modulePreview'])->defaults('module', 'pos')->name('pos');
Route::get('/stock-in', [OverviewController::class, 'modulePreview'])->defaults('module', 'stock-in')->name('stock-in');
Route::get('/products', [OverviewController::class, 'modulePreview'])->defaults('module', 'products')->name('products');
Route::get('/kasbon', [OverviewController::class, 'modulePreview'])->defaults('module', 'kasbon')->name('kasbon');
Route::get('/finance', [OverviewController::class, 'modulePreview'])->defaults('module', 'finance')->name('finance');
Route::get('/settings', [OverviewController::class, 'modulePreview'])->defaults('module', 'settings')->name('settings');
