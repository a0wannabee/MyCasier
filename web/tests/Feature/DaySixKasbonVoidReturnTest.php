<?php

namespace Tests\Feature;

use App\Models\CashierShift;
use App\Models\Customer;
use App\Models\CustomerDebt;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\StockMovement;
use App\Models\StoreSetting;
use App\Models\Transaction;
use App\Models\TransactionReturn;
use App\Models\User;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class DaySixKasbonVoidReturnTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_idempotent_kasbon_payment_updates_debt_and_enters_shift_cash_drawer(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();
        $customer = Customer::query()->where('code', 'CUST-001')->firstOrFail();

        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 100000])->assertCreated();

        // Checkout 10 pcs = Rp 35.000 full Kasbon
        $txRes = $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'customer_id' => $customer->id,
            'payment_method' => 'debt',
            'paid_cash' => 0,
            'cash_received' => 0,
            'paid_qris' => 0,
            'debt_amount' => 35000,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertCreated();

        $debt = CustomerDebt::query()->where('transaction_id', $txRes->json('transaction.id'))->firstOrFail();
        $payUuid = (string) Str::uuid();

        // Pay Rp 15.000 cash twice with same client_uuid (idempotency check)
        $payPayload = [
            'client_uuid' => $payUuid,
            'customer_debt_id' => $debt->id,
            'amount' => 15000,
            'payment_method' => 'cash',
            'notes' => 'Cicilan pertama',
        ];

        $this->actingAs($kasir)->postJson('/kasbon/payments', $payPayload)
            ->assertCreated()
            ->assertJsonPath('idempotent_replay', false)
            ->assertJsonPath('debt.remaining_amount', '20000.00')
            ->assertJsonPath('debt.status', 'partial');

        $this->actingAs($kasir)->postJson('/kasbon/payments', $payPayload)
            ->assertOk()
            ->assertJsonPath('idempotent_replay', true)
            ->assertJsonPath('debt.remaining_amount', '20000.00');

        $this->assertSame('20000.00', (string) $customer->fresh()->current_debt_balance);

        // Close shift: expected_closing_cash = 100.000 (opening) + 15.000 (cash debt payment) = 115.000
        $this->actingAs($kasir)->postJson('/pos/shifts/close', [
            'actual_closing_cash' => 115000,
        ])->assertOk()
            ->assertJsonPath('closed_shift.expected_closing_cash', '115000.00')
            ->assertJsonPath('closed_shift.cash_difference', '0.00');
    }

    public function test_void_allowed_on_midnight_crossing_open_shift_recalculates_avg_cost_and_blocks_after_close(): void
    {
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();

        // Simulate shift opened yesterday at 23:00 (crossing midnight, still open)
        $shift = CashierShift::query()->create([
            'store_id' => $kasir->store_id,
            'user_id' => $kasir->id,
            'opened_at' => now()->subDay()->setTime(23, 0),
            'status' => 'open',
            'opening_cash' => '100000.00',
        ]);

        // Sell 20 pcs at avg_cost = 2960.0000 -> stock becomes 100 pcs
        $txRes = $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 70000,
            'cash_received' => 70000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 20],
            ],
        ])->assertCreated();

        $tx = Transaction::query()->findOrFail($txRes->json('transaction.id'));
        $tx->update(['transacted_at' => now()->subDay()->setTime(23, 45)]);

        // Suppose a restock changed current avg_cost to 3200.0000 while stock is 100 pcs
        $indomie->update(['avg_cost' => '3200.0000']);

        // Void transaction with Manager PIN 123456 -> MUST succeed (shift still open!)
        $this->actingAs($kasir)->postJson("/pos/transactions/{$tx->id}/void", [
            'manager_pin' => '123456',
            'reason' => 'Salah input item shift malam',
        ])->assertOk()
            ->assertJsonPath('transaction.status', 'voided');

        // Stock restored to 120 pcs, and avg_cost recalculated:
        // ((100 * 3200) + (20 * 2960)) / 120 = (320000 + 59200) / 120 = 379200 / 120 = 3160.0000
        $freshIndomie = $indomie->fresh();
        $this->assertSame('120.0000', (string) $freshIndomie->stock_qty);
        $this->assertSame('3160.0000', (string) $freshIndomie->avg_cost);

        // Create another transaction, close the shift, then attempt Void -> MUST FAIL 422!
        $tx2Res = $this->actingAs($kasir)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'payment_method' => 'cash',
            'paid_cash' => 3500,
            'cash_received' => 5000,
            'paid_qris' => 0,
            'debt_amount' => 0,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 1],
            ],
        ])->assertCreated();

        $this->actingAs($kasir)->postJson('/pos/shifts/close', [
            'actual_closing_cash' => 103500,
        ])->assertOk();

        $this->actingAs($kasir)->postJson('/pos/transactions/'.$tx2Res->json('transaction.id').'/void', [
            'manager_pin' => '123456',
            'reason' => 'Telat void setelah tutup shift',
        ])->assertStatus(422);

        $this->assertSame('closed', $shift->fresh()->status);
    }

    public function test_prorated_partial_return_separates_tax_allows_null_shift_for_debt_reduction_and_avoids_double_count_on_damaged_goods(): void
    {
        $manajer = User::query()->where('username', 'manajer')->firstOrFail();
        $kasir = User::query()->where('username', 'kasir')->firstOrFail();
        $indomie = Product::query()->where('sku', 'IDM-GRG-01')->firstOrFail();
        $pcsUnit = ProductUnit::query()->where('product_id', $indomie->id)->where('is_base', true)->firstOrFail();
        $customer = Customer::query()->where('code', 'CUST-001')->firstOrFail();

        // Enable 10% server-side sales tax in store_settings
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

        // Manager buys 10 pcs = subtotal 35.000, manual header discount 3.500 (10%), server 10% tax = 3.150 -> grand_total = 34.650 (Kasbon)
        $txRes = $this->actingAs($manajer)->postJson('/pos/checkout', [
            'client_uuid' => (string) Str::uuid(),
            'customer_id' => $customer->id,
            'discount_amount' => 3500,
            'payment_method' => 'debt',
            'paid_cash' => 0,
            'cash_received' => 0,
            'paid_qris' => 0,
            'debt_amount' => 34650,
            'items' => [
                ['product_id' => $indomie->id, 'product_unit_id' => $pcsUnit->id, 'qty' => 10],
            ],
        ])->assertCreated();

        $txId = (int) $txRes->json('transaction.id');
        $txItemId = (int) $txRes->json('transaction.items.0.id');

        // Close manager shift so NO shift is open!
        $this->actingAs($manajer)->postJson('/pos/shifts/close', ['actual_closing_cash' => 100000])->assertOk();

        // Return 5 pcs (50%) as good_restock via Debt Reduction ONLY (refund_cash = 0 -> cashier_shift_id MUST be nullable!)
        // Prorated: line_sub = 17.500, disc_share = 1.750, tax_share = 1.575 -> refund_line_total = 17.325
        $ret1 = $this->actingAs($kasir)->postJson("/pos/transactions/{$txId}/returns", [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => 'Kurangi pesanan 5 pcs masih bagus',
            'refund_cash' => 0,
            'refund_qris' => 0,
            'debt_reduction_amount' => 17325,
            'items' => [
                [
                    'transaction_item_id' => $txItemId,
                    'qty_returned' => 5,
                    'restock_condition' => 'good_restock',
                ],
            ],
        ]);

        $ret1->assertCreated()
            ->assertJsonPath('return.total_refund_amount', '17325.00')
            ->assertJsonPath('return.tax_refunded', '1575.00')
            ->assertJsonPath('return.debt_reduction_amount', '17325.00');

        // Zero COGS leak to staff
        $this->assertStringNotContainsString('total_cogs_reversed', $ret1->getContent());

        $ret1Model = TransactionReturn::query()->findOrFail($ret1->json('return.id'));
        $this->assertNull($ret1Model->cashier_shift_id);
        $this->assertSame('14800.00', (string) $ret1Model->total_cogs_reversed); // 5 * 2960.0000
        $this->assertSame('115.0000', (string) $indomie->fresh()->stock_qty); // 120 - 10 + 5
        $this->assertSame('17325.00', (string) $customer->fresh()->current_debt_balance); // 34650 - 17325

        // Return 2 more pcs as damaged_writeoff: because origin invoice still has unpaid Kasbon,
        // Debt-First rule enforces debt_reduction_amount = 6.930 (no cash payout on unpaid Kasbon!)
        $ret2 = $this->actingAs($kasir)->postJson("/pos/transactions/{$txId}/returns", [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => '2 bungkus sobek / rusak',
            'refund_cash' => 0,
            'refund_qris' => 0,
            'debt_reduction_amount' => 6930,
            'items' => [
                [
                    'transaction_item_id' => $txItemId,
                    'qty_returned' => 2,
                    'restock_condition' => 'damaged_writeoff',
                ],
            ],
        ])->assertCreated();

        $ret2Model = TransactionReturn::query()->findOrFail($ret2->json('return.id'));
        $this->assertNull($ret2Model->cashier_shift_id);
        // COGS reversed for damaged item too (2 * 2960 = 5920.00) -> removed from Net Sales COGS
        $this->assertSame('5920.00', (string) $ret2Model->total_cogs_reversed);
        // Sellable stock remains 115.0000 (NOT restocked!)
        $this->assertSame('115.0000', (string) $indomie->fresh()->stock_qty);
        // Exactly 1 damage_out movement recorded for Finance §5.5 Damage Loss (zero double-count!)
        $damageMovement = StockMovement::query()
            ->where('reference_type', 'transaction_return')
            ->where('reference_id', $ret2Model->id)
            ->where('movement_type', 'damage_out')
            ->firstOrFail();
        $this->assertSame('-2.0000', (string) $damageMovement->qty_change);
        $this->assertSame('2960.0000', (string) $damageMovement->unit_cost);

        // Reset tax to 0% for the pure-cash drawer refund check below
        StoreSetting::query()
            ->where('store_id', $manajer->store_id)
            ->where('namespace', 'inventory_rules')
            ->update([
                'payload' => [
                    'block_zero_cost_sale' => true,
                    'sell_price_rounding_step' => 500,
                    'tax_rate_percent' => 0,
                ],
            ]);

        // Now verify Cash Refund on a Cash-paid invoice reduces active shift drawer accurately
        $this->actingAs($kasir)->postJson('/pos/shifts/open', ['opening_cash' => 50000])->assertCreated();

        $cashTx = $this->actingAs($kasir)->postJson('/pos/checkout', [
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

        $this->actingAs($kasir)->postJson('/pos/transactions/'.$cashTx->json('transaction.id').'/returns', [
            'client_uuid' => (string) Str::uuid(),
            'manager_pin' => '123456',
            'reason' => 'Retur tunai 2 pcs',
            'refund_cash' => 7000,
            'refund_qris' => 0,
            'debt_reduction_amount' => 0,
            'items' => [
                [
                    'transaction_item_id' => (int) $cashTx->json('transaction.items.0.id'),
                    'qty_returned' => 2,
                    'restock_condition' => 'good_restock',
                ],
            ],
        ])->assertCreated();

        // Shift expected closing cash = 50.000 + 14.000 (cash sale) - 7.000 (cash refund) = 57.000
        $this->actingAs($kasir)->postJson('/pos/shifts/close', [
            'actual_closing_cash' => 57000,
        ])->assertOk()
            ->assertJsonPath('closed_shift.expected_closing_cash', '57000.00')
            ->assertJsonPath('closed_shift.cash_difference', '0.00');
    }
}
