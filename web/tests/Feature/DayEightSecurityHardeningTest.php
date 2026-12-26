<?php

namespace Tests\Feature;

use App\Actions\Finance\FinanceReportService;
use App\Models\AuditLog;
use App\Models\Customer;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\User;
use Carbon\CarbonImmutable;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class DayEightSecurityHardeningTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_staff_cannot_modify_customer_credit_limit_or_create_customer_with_custom_limit(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $customer = Customer::query()->where('code', 'CUST-002')->firstOrFail();

        // 1. Staff trying to edit customer credit_limit -> 403 Forbidden
        $this->actingAs($kasir)->put("/kasbon/customers/{$customer->id}", [
            'name' => $customer->name,
            'credit_limit' => 99999999,
            'allow_debt' => true,
        ])->assertForbidden();

        $this->assertSame('250000.00', (string) $customer->fresh()->credit_limit);

        // 2. Staff quick-creating customer with inflated credit_limit & is_member -> forced to default Rp 0 & non-member
        $quickRes = $this->actingAs($kasir)->postJson('/pos/customers/quick', [
            'name' => 'Pelanggan Baru Dari Kasir',
            'credit_limit' => 50000000,
            'is_member' => true,
        ])->assertCreated();

        $this->assertSame('0.00', $quickRes->json('customer.credit_limit'));
        $this->assertFalse($quickRes->json('customer.is_member'));

        // 3. Manager updating credit_limit -> allowed & audited
        $this->actingAs($manajer)->put("/kasbon/customers/{$customer->id}", [
            'name' => $customer->name,
            'credit_limit' => 400000,
            'allow_debt' => true,
            'is_member' => false,
        ])->assertRedirect();

        $this->assertSame('400000.00', (string) $customer->fresh()->credit_limit);
        $this->assertTrue(AuditLog::query()->where('event_type', 'customer.limit_updated')->exists());
    }

    public function test_duplicate_return_item_in_same_request_is_rejected(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();

        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        $txRes = $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 14000,
            'cash_received' => 14000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 4],
            ],
        ])->assertCreated();

        $txId = (int) $txRes->json('transaction.id');
        $txItemId = (int) $txRes->json('transaction.items.0.id');

        // Send the exact same transaction_item_id twice in one return request (4 pcs x 2 = 8 pcs > 4!)
        $this->actingAs($kasir)->postJson("/pos/transactions/{$txId}/returns", [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => 'Percobaan duplikasi item retur',
            'refund_cash' => 28000,
            'refund_qris' => 0,
            'debt_reduction_amount' => 0,
            'items' => [
                ['transaction_item_id' => $txItemId, 'qty_returned' => 4, 'restock_condition' => 'good_restock'],
                ['transaction_item_id' => $txItemId, 'qty_returned' => 4, 'restock_condition' => 'good_restock'],
            ],
        ])->assertStatus(422);

        // Stock must remain untouched (120 - 4 = 116)
        $this->assertSame('116.0000', (string) $indomie->fresh()->stock_qty);
    }

    public function test_unpaid_kasbon_invoice_cannot_be_returned_as_cash_and_split_enforces_debt_first(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();
        $customer = Customer::query()->where('code', 'CUST-001')->firstOrFail();

        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        // Split checkout: 10 pcs = Rp 35.000 -> Rp 10.000 Cash + Rp 25.000 Kasbon
        $txRes = $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'customer_id' => $customer->id,
            'payment_method' => 'split',
            'paid_cash' => 10000,
            'cash_received' => 10000,
            'paid_qris' => 0,
            'debt_amount' => 25000,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertCreated();

        $txId = (int) $txRes->json('transaction.id');
        $txItemId = (int) $txRes->json('transaction.items.0.id');

        // Attempt returning 8 pcs (Rp 28.000) as pure cash -> REJECTED 422!
        $this->actingAs($kasir)->postJson("/pos/transactions/{$txId}/returns", [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => 'Coba tukar kasbon jadi cash',
            'refund_cash' => 28000,
            'refund_qris' => 0,
            'debt_reduction_amount' => 0,
            'items' => [
                ['transaction_item_id' => $txItemId, 'qty_returned' => 8, 'restock_condition' => 'good_restock'],
            ],
        ])->assertStatus(422)->assertJsonValidationErrors(['debt_reduction_amount']);

        // Proper Debt-First split for Rp 28.000: Rp 25.000 debt reduction + Rp 3.000 cash -> SUCCEEDS 201!
        $this->actingAs($kasir)->postJson("/pos/transactions/{$txId}/returns", [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => 'Retur potong kasbon dulu lalu sisa tunai',
            'refund_cash' => 3000,
            'refund_qris' => 0,
            'debt_reduction_amount' => 25000,
            'items' => [
                ['transaction_item_id' => $txItemId, 'qty_returned' => 8, 'restock_condition' => 'good_restock'],
            ],
        ])->assertCreated();

        $this->assertSame('0.00', (string) $customer->fresh()->current_debt_balance);
    }

    public function test_checkout_rounding_is_bounded_within_500_and_cannot_zero_bill(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();

        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        // Attempt -35000 rounding to make grand_total = 0 -> REJECTED 422!
        $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'rounding_amount' => -35000,
            'payment_method' => 'cash',
            'paid_cash' => 0,
            'cash_received' => 0,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertStatus(422)->assertJsonValidationErrors(['rounding_amount']);

        // Valid -200 rounding (within ±500) -> SUCCEEDS 201!
        $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'rounding_amount' => -200,
            'payment_method' => 'cash',
            'paid_cash' => 34800,
            'cash_received' => 35000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertCreated()->assertJsonPath('transaction.grand_total', '34800.00');
    }

    public function test_login_is_rate_limited_after_five_failed_attempts(): void
    {
        for ($i = 0; $i < 5; $i++) {
            $this->post('/login', [
                'username' => 'kasir',
                'password' => 'wrong-password',
            ])->assertSessionHasErrors('username');
        }

        // 6th attempt even with VALID password must be throttled!
        $res = $this->post('/login', [
            'username' => 'kasir',
            'password' => 'password123',
        ]);
        $res->assertSessionHasErrors('username');
        $this->assertGuest();
    }

    public function test_one_click_backup_contains_all_27_domain_tables_and_cash_flow_deducts_stock_purchases(): void
    {
        $superAdmin = User::query()->where('username', 'superadmin')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();
        $today = CarbonImmutable::now('Asia/Jakarta')->format('Y-m-d');

        // 1. Commit a Rp 50.000 stock-in receipt
        $this->actingAs($superAdmin)->post('/stock-in', [
            'source_type' => 'manual',
            'invoice_date' => $today,
            'items' => [
                [
                    'product_id' => $indomie->id,
                    'product_unit_id' => $pcsUnit->id,
                    'qty_input' => 20,
                    'conversion_factor' => 1,
                    'unit_buy_price' => 2500,
                    'line_discount' => 0,
                    'confirmed_base_sell_price' => 3500,
                ],
            ],
        ])->assertRedirect();

        // 2. Open shift & sell Rp 35.000 cash
        $this->actingAs($superAdmin)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();
        $this->actingAs($superAdmin)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 35000,
            'cash_received' => 35000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertCreated();

        // 3. Verify Cash Flow deducts stock purchases (35.000 inflow - 50.000 stock purchase = -15.000)
        /** @var FinanceReportService $service */
        $service = app(FinanceReportService::class);
        $report = $service->buildPeriodReport($superAdmin->store_id, $today, $today, 'Asia/Jakarta');

        $this->assertSame('35000.00', $report['cash_flow']['net_cash_flow_before_stock']);
        $this->assertSame('50000.00', $report['cash_flow']['stock_purchases_total']);
        $this->assertSame('-15000.00', $report['cash_flow']['net_operating_cash_flow']);

        // 4. Verify 1-click backup includes ALL 27 domain tables
        $backupRes = $this->actingAs($superAdmin)->get('/settings/backup-download')->assertOk();
        $decoded = json_decode($backupRes->streamedContent(), true);

        $this->assertCount(27, $decoded['tables']);
        $this->assertNotEmpty($decoded['tables']['users']);
        $this->assertNotEmpty($decoded['tables']['transaction_items']);
        $this->assertNotEmpty($decoded['tables']['stock_receipt_items']);
        $this->assertNotEmpty($decoded['tables']['stock_movements']);
        $this->assertNotEmpty($decoded['tables']['audit_logs']);
    }
}
