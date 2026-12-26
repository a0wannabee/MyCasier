<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\CashierShift;
use App\Models\Customer;
use App\Models\CustomerDebt;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\StoreSetting;
use App\Models\Transaction;
use App\Models\Unit;
use App\Models\User;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class DayFivePosCheckoutTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_shift_lifecycle_enforces_blind_count_and_exact_official_drawer_formula(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();

        // 1. Open shift with Rp 200.000
        $openRes = $this->actingAs($kasir)->postJson('/pos/shifts/open', [
            'opening_cash' => 200000,
        ]);
        $openRes->assertCreated();
        $openRes->assertJsonMissingPath('shift.expected_closing_cash'); // Blind Count!

        // 2. Cash checkout: 10 pcs x Rp 3.500 = Rp 35.000 (cash_received 50.000, change 15.000)
        $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 35000,
            'cash_received' => 50000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertCreated();

        // 3. QRIS checkout: 2 pcs x Rp 3.500 = Rp 7.000 (must NOT inflate cash drawer!)
        $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'qris_static',
            'paid_cash' => 0,
            'cash_received' => 0,
            'paid_qris' => 7000,
            'qris_buyer_note' => 'BCA Andi',
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 2],
            ],
        ])->assertCreated();

        // 4. Drawer logs: +50.000 cash_in, -20.000 cash_out (submitted by staff -> pending Manager approval!)
        $this->actingAs($kasir)->postJson('/pos/shifts/drawer-log', [
            'type' => 'cash_in',
            'amount' => 50000,
            'reason' => 'Tambah uang receh',
        ])->assertCreated();

        $cashOutRes = $this->actingAs($kasir)->postJson('/pos/shifts/drawer-log', [
            'type' => 'cash_out',
            'amount' => 20000,
            'reason' => 'Beli galon air toko',
        ])->assertCreated();

        // 5. Close shift with Blind Count Rp 260.000 BEFORE manager approves cash_out:
        // Unapproved cash_out does NOT reduce expected_closing_cash yet (200.000 + 35.000 + 50.000 = 285.000)
        $closeRes = $this->actingAs($kasir)->postJson('/pos/shifts/close', [
            'actual_closing_cash' => 260000,
            'closing_notes' => 'Hitung akhir shift sore',
        ]);

        $closeRes->assertOk()
            ->assertJsonPath('closed_shift.expected_closing_cash', '285000.00')
            ->assertJsonPath('closed_shift.breakdown.pending_cash_out', '20000.00')
            ->assertJsonPath('closed_shift.actual_closing_cash', '260000.00')
            ->assertJsonPath('closed_shift.cash_difference', '-25000.00');

        // 6. Manager approves the Rp 20.000 cash_out -> expected becomes 265.000 & difference -5.000!
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $logId = (int) $cashOutRes->json('log.id');
        $this->actingAs($manajer)->post("/finance/drawer-logs/{$logId}/approve")->assertRedirect();

        $closedShiftModel = CashierShift::query()->findOrFail($closeRes->json('closed_shift.id'));
        $this->assertSame('265000.00', (string) $closedShiftModel->expected_closing_cash);
        $this->assertSame('-5000.00', (string) $closedShiftModel->cash_difference);

        $this->assertTrue(AuditLog::query()->where('event_type', 'shift.opened')->exists());
        $this->assertTrue(AuditLog::query()->where('event_type', 'shift.closed')->exists());
    }

    public function test_checkout_idempotency_prevents_duplicate_transaction_and_double_stock_deduction(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();

        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        $clientUuid = (string) Str::uuid();
        $payload = [
            'client_uuid' => $clientUuid,
            'payment_method' => 'cash',
            'paid_cash' => 17500,
            'cash_received' => 20000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 5],
            ],
        ];

        $first = $this->actingAs($kasir)->postJson('/pos/checkout', $payload);
        $first->assertCreated()->assertJsonPath('idempotent_replay', false);

        // Retry with the exact same client_uuid (e.g. double-click or network retry)
        $second = $this->actingAs($kasir)->postJson('/pos/checkout', $payload);
        $second->assertOk()
            ->assertJsonPath('idempotent_replay', true)
            ->assertJsonPath('transaction.id', $first->json('transaction.id'))
            ->assertJsonPath('transaction.invoice_number', $first->json('transaction.invoice_number'));

        $this->assertSame(1, Transaction::query()->where('client_uuid', $clientUuid)->count());
        // Initial 120 - 5 = 115 (NOT 110!)
        $this->assertSame('115.0000', (string) $indomie->fresh()->stock_qty);
    }

    public function test_multi_unit_and_decimal_kg_checkout_freezes_4_decimal_cogs_and_never_leaks_cost_to_staff(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $packUnit = ProductUnit::query()
            ->where('product_id', $indomie->id)
            ->where('conversion_factor', '10.0000')
            ->firstOrFail();

        $beras = Product::query()->where('sku', 'BRS-RMS-01')->firstOrFail();
        $kgUnit = ProductUnit::query()->where('product_id', $beras->id)->where('is_base', true)->firstOrFail();

        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        // 1 pack Indomie (33.500) + 0.5 kg Beras (7.500) = 41.000
        $res = $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 41000,
            'cash_received' => 50000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $packUnit->id, 'qty' => 1],
                ['product_id' => $beras->id, 'product_unit_id' => $kgUnit->id, 'qty' => 0.5],
            ],
        ]);

        $res->assertCreated()
            ->assertJsonPath('transaction.grand_total', '41000.00')
            ->assertJsonPath('transaction.change_amount', '9000.00');

        // Zero COGS leakage in staff JSON response
        $rawBody = $res->getContent();
        $this->assertStringNotContainsString('total_cogs_snapshot', $rawBody);
        $this->assertStringNotContainsString('base_unit_cost_snapshot', $rawBody);
        $this->assertStringNotContainsString('line_cogs_snapshot', $rawBody);
        $this->assertStringNotContainsString('avg_cost', $rawBody);

        // Stock accurately deducted in base units: 120 - 10 = 110; 48.5 - 0.5 = 48.0
        $this->assertSame('110.0000', (string) $indomie->fresh()->stock_qty);
        $this->assertSame('48.0000', (string) $beras->fresh()->stock_qty);

        // COGS frozen in DB: (10 * 2960.0000) + (0.5 * 13200.0000) = 29600 + 6600 = 36200.00
        $tx = Transaction::query()->with('items')->findOrFail($res->json('transaction.id'));
        $this->assertSame('36200.00', (string) $tx->total_cogs_snapshot);
        $this->assertFalse($tx->has_unverified_cost);
    }

    public function test_zero_cost_guard_blocks_by_default_uses_fallback_and_flags_when_disabled(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $pcs = Unit::query()->where('code', 'pcs')->firstOrFail();

        $zeroProduct = Product::query()->create([
            'store_id' => $kasir->store_id,
            'base_unit_id' => $pcs->id,
            'sku' => 'ZERO-01',
            'name' => 'Barang Tanpa HPP',
            'stock_qty' => '10.0000',
            'min_stock_qty' => '1.0000',
            'avg_cost' => '0.0000',
            'last_buy_cost' => '0.0000',
            'is_active' => true,
        ]);
        $zeroUnit = ProductUnit::query()->create([
            'store_id' => $kasir->store_id,
            'product_id' => $zeroProduct->id,
            'unit_id' => $pcs->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'sell_price' => '5000.00',
            'is_default_pos_unit' => true,
        ]);

        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 0])->assertCreated();

        // 1. Blocked by default (block_zero_cost_sale = true)
        $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 5000,
            'cash_received' => 5000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $zeroProduct->id, 'product_unit_id' => $zeroUnit->id, 'qty' => 1],
            ],
        ])->assertStatus(422);

        // 2. Fallback to last_buy_cost when avg_cost = 0
        $zeroProduct->update(['last_buy_cost' => '3333.3333']);
        $fallbackRes = $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 5000,
            'cash_received' => 5000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $zeroProduct->id, 'product_unit_id' => $zeroUnit->id, 'qty' => 1],
            ],
        ])->assertCreated();

        $txFallback = Transaction::query()->with('items')->findOrFail($fallbackRes->json('transaction.id'));
        $this->assertSame('fallback_last_buy', $txFallback->items->first()->cost_status);
        $this->assertSame('3333.3333', (string) $txFallback->items->first()->base_unit_cost_snapshot);

        // 3. Allow unverified_zero when setting block_zero_cost_sale = false
        $zeroProduct->update(['avg_cost' => '0.0000', 'last_buy_cost' => '0.0000']);
        StoreSetting::query()
            ->where('store_id', $kasir->store_id)
            ->where('namespace', 'inventory_rules')
            ->update(['payload' => ['block_zero_cost_sale' => false]]);

        $unverifiedRes = $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 5000,
            'cash_received' => 5000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $zeroProduct->id, 'product_unit_id' => $zeroUnit->id, 'qty' => 1],
            ],
        ])->assertCreated();

        $txUnverified = Transaction::query()->with('items')->findOrFail($unverifiedRes->json('transaction.id'));
        $this->assertTrue($txUnverified->has_unverified_cost);
        $this->assertSame('unverified_zero', $txUnverified->items->first()->cost_status);
    }

    public function test_kasbon_over_credit_limit_requires_manager_pin_and_split_payment_updates_balances(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();

        $customer = Customer::query()->where('code', 'CUST-002')->firstOrFail();
        $customer->update([
            'credit_limit' => '50000.00',
            'current_debt_balance' => '30000.00',
        ]);

        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        // Buy 10 pcs Indomie = Rp 35.000 -> Split: Rp 5.000 Cash + Rp 30.000 Kasbon (projected debt 60.000 > limit 50.000)
        $basePayload = [
            'customer_id' => $customer->id,
            'payment_method' => 'split',
            'paid_cash' => 5000,
            'cash_received' => 5000,
            'paid_qris' => 0,
            'debt_amount' => 30000,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ];

        // Without PIN -> rejected 422
        $this->actingAs($kasir)->postJson('/pos/checkout', [
            ...$basePayload,
            'client_uuid' => (string) Str::uuid(),
        ])->assertStatus(422)->assertJsonValidationErrors(['manager_pin']);

        // With invalid PIN -> rejected 422
        $this->actingAs($kasir)->postJson('/pos/checkout', [
            ...$basePayload,
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '999999',
        ])->assertStatus(422);

        // With valid Manager PIN 123456 -> succeeds 201
        $okRes = $this->actingAs($kasir)->postJson('/pos/checkout', [
            ...$basePayload,
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
        ])->assertCreated();

        $this->assertSame('60000.00', (string) $customer->fresh()->current_debt_balance);

        $debt = CustomerDebt::query()
            ->where('transaction_id', $okRes->json('transaction.id'))
            ->firstOrFail();
        $this->assertNotNull($debt->debt_limit_approved_by);
        $this->assertSame('30000.00', (string) $debt->remaining_amount);

        // Verify shift drawer only counts paid_cash (5.000), NOT debt_amount (30.000)
        $shift = CashierShift::query()->where('user_id', $kasir->id)->where('status', 'open')->firstOrFail();
        $closeRes = $this->actingAs($kasir)->postJson('/pos/shifts/close', [
            'actual_closing_cash' => 105000,
        ])->assertOk();

        $this->assertSame('105000.00', $closeRes->json('closed_shift.expected_closing_cash'));
        $this->assertSame('0.00', $closeRes->json('closed_shift.cash_difference'));
        $this->assertSame('closed', $shift->fresh()->status);
    }
}
