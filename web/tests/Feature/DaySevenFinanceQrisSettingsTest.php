<?php

namespace Tests\Feature;

use App\Actions\Finance\FinanceReportService;
use App\Models\AuditLog;
use App\Models\FinancialEntry;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\QrisReconciliation;
use App\Models\StoreSetting;
use App\Models\User;
use Carbon\CarbonImmutable;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class DaySevenFinanceQrisSettingsTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_rbac_strictly_blocks_staff_from_finance_and_manager_from_admin_settings(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $superAdmin = User::query()->where('username', 'superadmin')->firstOrFail();

        $this->actingAs($kasir)->get('/finance')->assertForbidden();
        $this->actingAs($kasir)->post('/finance/entries', [])->assertForbidden();
        $this->actingAs($kasir)->post('/finance/qris-reconciliations', [])->assertForbidden();
        $this->actingAs($kasir)->get('/settings')->assertForbidden();
        $this->actingAs($kasir)->get('/settings/backup-download')->assertForbidden();

        $this->actingAs($manajer)->get('/finance')->assertOk();
        $this->actingAs($manajer)->get('/settings')->assertForbidden();
        $this->actingAs($manajer)->put('/settings/rbac', [])->assertForbidden();

        $this->actingAs($superAdmin)->get('/finance')->assertOk();
        $this->actingAs($superAdmin)->get('/settings')->assertOk();
    }

    public function test_pnl_formula_excludes_tax_on_returns_and_counts_damaged_return_loss_exactly_once(): void
    {
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();

        $today = CarbonImmutable::now('Asia/Jakarta')->format('Y-m-d');

        // Configure 10% server-side tax rate in store_settings
        StoreSetting::query()
            ->where('store_id', $manajer->store_id)
            ->where('namespace', 'inventory_rules')
            ->update([
                'payload' => [
                    'block_zero_cost_sale' => true,
                    'sell_price_rounding_step' => 500,
                    'tax_rate_percent' => 10,
                ],
            ]);

        $this->actingAs($manajer)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        // 1. Sell 10 pcs Indomie: subtotal 35.000, server computes 10% tax = 3.500 -> grand_total 38.500, COGS = 10 * 2960 = 29.600
        $txRes = $this->actingAs($manajer)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 38500,
            'cash_received' => 40000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertCreated();

        $txId = (int) $txRes->json('transaction.id');
        $txItemId = (int) $txRes->json('transaction.items.0.id');

        // 2. Return 2 pcs as damaged_writeoff:
        //    line_sub = 7.000, tax_share = 700 -> total_refund = 7.700, cogs_reversed = 5.920, damage_out = 5.920
        $this->actingAs($manajer)->postJson("/pos/transactions/{$txId}/returns", [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => '2 bungkus pecah',
            'refund_cash' => 7700,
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

        // 3. Record Expense Rp 2.000 & Other Income Rp 1.000
        $this->actingAs($manajer)->post('/finance/entries', [
            'entry_type' => 'expense',
            'category' => 'listrik_air',
            'amount' => 2000,
            'payment_source' => 'store_bank_or_safe',
            'entry_date' => $today,
            'description' => 'Token listrik harian',
        ])->assertRedirect();

        $this->actingAs($manajer)->post('/finance/entries', [
            'entry_type' => 'other_income',
            'category' => 'lainnya',
            'amount' => 1000,
            'payment_source' => 'store_bank_or_safe',
            'entry_date' => $today,
            'description' => 'Jual kardus bekas',
        ])->assertRedirect();

        /** @var FinanceReportService $service */
        $service = app(FinanceReportService::class);
        $report = $service->buildPeriodReport($manajer->store_id, $today, $today, 'Asia/Jakarta');

        $this->assertSame('35000.00', $report['pnl']['gross_revenue']);
        $this->assertSame('7000.00', $report['pnl']['return_revenue_deduction']);
        $this->assertSame('28000.00', $report['pnl']['net_revenue']);
        $this->assertSame('23680.00', $report['pnl']['net_cogs']);
        $this->assertSame('4320.00', $report['pnl']['gross_profit']);
        $this->assertSame('5920.00', $report['pnl']['stock_damage_loss']);
        $this->assertSame('2000.00', $report['pnl']['expenses']);
        $this->assertSame('1000.00', $report['pnl']['other_income']);
        // 4320 + 1000 - 2000 - 5920 = -2600.00 (exact, zero double-count!)
        $this->assertSame('-2600.00', $report['pnl']['net_profit']);
    }

    public function test_qris_reconciliation_handles_matched_mdr_expense_and_discrepancy_audit(): void
    {
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();
        $today = CarbonImmutable::now('Asia/Jakarta')->format('Y-m-d');

        $this->actingAs($manajer)->postJson('/pos/shifts/open', ['opening_cash' => 0])->assertCreated();

        // QRIS sale Rp 35.000
        $this->actingAs($manajer)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'qris_static',
            'paid_cash' => 0,
            'cash_received' => 0,
            'paid_qris' => 35000,
            'qris_buyer_note' => 'OVO Budi',
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertCreated();

        // 1. Matched with 0.7% MDR (Rp 245) auto-booked as expense
        $this->actingAs($manajer)->post('/finance/qris-reconciliations', [
            'reconciliation_date' => $today,
            'actual_settled_amount' => 34755,
            'mdr_fee_amount' => 245,
            'record_mdr_as_expense' => true,
            'notes' => 'Settlement BCA Merchant',
        ])->assertRedirect();

        $matched = QrisReconciliation::query()->latest('id')->firstOrFail();
        $this->assertSame('matched', $matched->status);
        $this->assertSame('0.00', (string) $matched->difference_amount);
        $this->assertTrue(
            FinancialEntry::query()
                ->where('category', 'biaya_mdr_qris')
                ->where('amount', '245.00')
                ->exists()
        );

        // 2. Discrepancy (missing Rp 5.000 — possible fake confirmation!)
        $this->actingAs($manajer)->post('/finance/qris-reconciliations', [
            'reconciliation_date' => $today,
            'actual_settled_amount' => 30000,
            'mdr_fee_amount' => 0,
            'record_mdr_as_expense' => false,
            'notes' => 'Selisih 5rb belum cair',
        ])->assertRedirect();

        $discrepancy = QrisReconciliation::query()->latest('id')->firstOrFail();
        $this->assertSame('discrepancy', $discrepancy->status);
        $this->assertSame('-5000.00', (string) $discrepancy->difference_amount);
        $this->assertTrue(AuditLog::query()->where('event_type', 'qris.discrepancy')->exists());
    }

    public function test_super_admin_can_save_encrypted_ai_key_and_download_one_click_backup(): void
    {
        $superAdmin = User::query()->where('username', 'superadmin')->firstOrFail();

        $this->actingAs($superAdmin)->put('/settings/ai-vision', [
            'provider' => 'gemini',
            'model' => 'gemini-3.5-flash-lite',
            'custom_prompt' => 'IDM = Indomie Goreng',
            'api_key' => 'AIzaSy-SUPER-SECRET-TEST-KEY',
        ])->assertRedirect();

        $setting = StoreSetting::query()
            ->where('store_id', $superAdmin->store_id)
            ->where('namespace', 'ai_vision')
            ->firstOrFail();

        $encrypted = (string) ($setting->payload['api_key_encrypted'] ?? '');
        $this->assertNotSame('AIzaSy-SUPER-SECRET-TEST-KEY', $encrypted);
        $this->assertSame('AIzaSy-SUPER-SECRET-TEST-KEY', Crypt::decryptString($encrypted));
        $this->assertSame('IDM = Indomie Goreng', $setting->payload['custom_prompt'] ?? null);

        // Live API Key Connection Tester verifies stored encrypted key & generateContent probe
        Http::fake([
            'generativelanguage.googleapis.com/v1beta/models*' => Http::response([
                'models' => [
                    [
                        'name' => 'models/gemini-3.5-flash-lite',
                        'supportedGenerationMethods' => ['generateContent'],
                    ],
                    [
                        'name' => 'models/gemini-3.5-flash',
                        'supportedGenerationMethods' => ['generateContent'],
                    ],
                ],
                'candidates' => [[
                    'content' => ['parts' => [['text' => 'OK']]],
                ]],
            ], 200),
        ]);

        $this->actingAs($superAdmin)
            ->postJson('/settings/ai-vision/test', [
                'provider' => 'gemini',
                'model' => 'gemini-3.5-flash-lite',
            ])
            ->assertOk()
            ->assertJsonPath('ok', true)
            ->assertJsonPath('model_valid', true)
            ->assertJsonPath('available_models.0', 'gemini-3.5-flash-lite');

        // Raw key must NEVER appear on settings page response
        $pageRes = $this->actingAs($superAdmin)->get('/settings')->assertOk();
        $this->assertStringNotContainsString('AIzaSy-SUPER-SECRET-TEST-KEY', $pageRes->getContent());

        // 1-Click JSON Backup download
        $backupRes = $this->actingAs($superAdmin)->get('/settings/backup-download');
        $backupRes->assertOk();
        $decoded = json_decode($backupRes->streamedContent(), true);
        $this->assertSame('MyCasier', $decoded['app'] ?? null);
        $this->assertArrayHasKey('products', $decoded['tables'] ?? []);
        $this->assertTrue(AuditLog::query()->where('event_type', 'admin.backup_downloaded')->exists());
    }
}
