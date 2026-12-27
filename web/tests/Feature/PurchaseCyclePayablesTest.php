<?php

namespace Tests\Feature;

use App\Actions\Finance\FinanceReportService;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\StockReceipt;
use App\Models\Supplier;
use App\Models\Unit;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class PurchaseCyclePayablesTest extends TestCase
{
    use RefreshDatabase;

    public function test_supplier_crud_stores_company_pic_products_wa_and_address(): void
    {
        $this->seed();
        $manager = User::query()->where('username', 'manajer')->firstOrFail();

        $this->actingAs($manager)->post('/suppliers', [
            'name' => 'PT Sumber Sembako Nusantara',
            'pic_name' => 'Pak Hendra',
            'products_supplied' => 'Indomie Goreng (IDM-01), Minyak Goreng Bimoli 1L',
            'phone' => '081234567890',
            'address' => 'Jl. Raya Industri No. 12, Bekasi',
            'notes' => 'Tempo 14 hari',
        ])->assertRedirect();

        $supplier = Supplier::query()->where('name', 'PT Sumber Sembako Nusantara')->firstOrFail();
        $this->assertSame('Pak Hendra', $supplier->pic_name);
        $this->assertSame('Indomie Goreng (IDM-01), Minyak Goreng Bimoli 1L', $supplier->products_supplied);
        $this->assertSame('081234567890', $supplier->phone);
        $this->assertSame('Jl. Raya Industri No. 12, Bekasi', $supplier->address);

        $this->actingAs($manager)->put("/suppliers/{$supplier->id}", [
            'name' => 'PT Sumber Sembako Nusantara Tbk',
            'pic_name' => 'Ibu Sari',
            'products_supplied' => 'Indomie Goreng, Gula Pasir',
            'phone' => '081299998888',
            'address' => 'Jl. Raya Industri No. 99, Bekasi',
            'notes' => 'Tempo 30 hari',
        ])->assertRedirect();

        $supplier->refresh();
        $this->assertSame('PT Sumber Sembako Nusantara Tbk', $supplier->name);
        $this->assertSame('Ibu Sari', $supplier->pic_name);
        $this->assertSame('Indomie Goreng, Gula Pasir', $supplier->products_supplied);
    }

    public function test_credit_purchase_requires_due_date_appears_on_dashboard_and_settles_with_cash_flow(): void
    {
        $this->seed();

        $staff = User::query()->where('username', 'kasir')->firstOrFail();
        $manager = User::query()->where('username', 'manajer')->firstOrFail();
        $pcsUnit = Unit::query()->where('store_id', $manager->store_id)->where('code', 'pcs')->firstOrFail();

        $supplier = Supplier::query()->create([
            'store_id' => $manager->store_id,
            'name' => 'CV Agen Berkah',
            'pic_name' => 'Mas Dimas',
            'products_supplied' => 'Mie Instan',
            'phone' => '081311112222',
            'address' => 'Pasar Induk Blok B',
        ]);

        $product = Product::query()->create([
            'store_id' => $manager->store_id,
            'base_unit_id' => $pcsUnit->id,
            'sku' => 'MIE-001',
            'name' => 'Mie Kuah Soto',
            'stock_qty' => '0.0000',
            'min_stock_qty' => '5.0000',
            'avg_cost' => '0.0000',
            'last_buy_cost' => '0.0000',
            'is_active' => true,
        ]);

        $pu = ProductUnit::query()->create([
            'store_id' => $manager->store_id,
            'product_id' => $product->id,
            'unit_id' => $pcsUnit->id,
            'is_base' => true,
            'conversion_factor' => '1.0000',
            'sell_price' => '3500.00',
            'is_default_pos_unit' => true,
        ]);

        $today = now('Asia/Jakarta')->format('Y-m-d');
        $dueDate = now('Asia/Jakarta')->addDays(14)->format('Y-m-d');

        // 1. Credit purchase WITHOUT due_date MUST fail validation
        $this->actingAs($staff)->post('/stock-in', [
            'source_type' => 'manual',
            'supplier_id' => $supplier->id,
            'invoice_date' => $today,
            'arrived_date' => $today,
            'payment_method' => 'credit',
            'items' => [
                [
                    'product_id' => $product->id,
                    'product_unit_id' => $pu->id,
                    'qty_input' => 100,
                    'conversion_factor' => 1,
                    'unit_buy_price' => 2500,
                    'line_discount' => 0,
                    'confirmed_base_sell_price' => 3500,
                ],
            ],
        ])->assertSessionHasErrors('due_date');

        // 2. Credit purchase WITH due_date & arrived_date succeeds (total = Rp 250.000)
        $this->actingAs($staff)->post('/stock-in', [
            'source_type' => 'manual',
            'supplier_id' => $supplier->id,
            'supplier_invoice_no' => 'INV-CR-001',
            'invoice_date' => $today,
            'arrived_date' => $today,
            'payment_method' => 'credit',
            'due_date' => $dueDate,
            'items' => [
                [
                    'product_id' => $product->id,
                    'product_unit_id' => $pu->id,
                    'qty_input' => 100,
                    'conversion_factor' => 1,
                    'unit_buy_price' => 2500,
                    'line_discount' => 0,
                    'confirmed_base_sell_price' => 3500,
                ],
            ],
        ])->assertRedirect('/stock-in');

        $receipt = StockReceipt::query()->where('supplier_invoice_no', 'INV-CR-001')->firstOrFail();
        $this->assertSame('credit', $receipt->payment_method);
        $this->assertSame('unpaid', $receipt->payment_status);
        $this->assertSame($dueDate, $receipt->due_date?->format('Y-m-d'));
        $this->assertSame($today, $receipt->arrived_date?->format('Y-m-d'));
        $this->assertSame('250000.00', (string) $receipt->total_amount);
        $this->assertSame('0.00', (string) $receipt->paid_amount);

        // Stock is immediately updated even on credit purchase
        $this->assertSame('100.0000', (string) $product->fresh()->stock_qty);

        // Unpaid credit purchase MUST NOT deduct Real Cash Flow yet
        $financeSvc = app(FinanceReportService::class);
        $reportBeforePay = $financeSvc->buildPeriodReport($manager->store_id, $today, $today, 'Asia/Jakarta');
        $this->assertSame('0.00', $reportBeforePay['cash_flow']['stock_purchases_total']);

        // Dashboard Overview shows exact total_unpaid = 250000 & next_due_date
        $this->actingAs($manager)
            ->get('/')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('Overview')
                ->where('liveMetrics.payables.total_unpaid', 250000)
                ->where('liveMetrics.payables.unpaid_count', 1)
                ->where('liveMetrics.payables.next_due_date', $dueDate)
                ->where('liveMetrics.payables.next_due_supplier', 'CV Agen Berkah')
            );

        // Staff is strictly BLOCKED (403) from settling payables
        $this->actingAs($staff)->post("/finance/payables/{$receipt->id}/pay", [
            'amount' => 100000,
        ])->assertForbidden();

        // Overpayment (> 250.000) is rejected
        $this->actingAs($manager)->post("/finance/payables/{$receipt->id}/pay", [
            'amount' => 300000,
        ])->assertSessionHasErrors('amount');

        // Partial payment (Rp 100.000) sets status = partial & deducts Rp 100.000 from Cash Flow
        $this->actingAs($manager)->post("/finance/payables/{$receipt->id}/pay", [
            'amount' => 100000,
            'notes' => 'Transfer cicilan 1',
        ])->assertRedirect();

        $receipt->refresh();
        $this->assertSame('partial', $receipt->payment_status);
        $this->assertSame('100000.00', (string) $receipt->paid_amount);

        $reportAfterPartial = $financeSvc->buildPeriodReport($manager->store_id, $today, $today, 'Asia/Jakarta');
        $this->assertSame('100000.00', $reportAfterPartial['cash_flow']['stock_purchases_total']);

        // Final payment (Rp 150.000) settles invoice completely
        $this->actingAs($manager)->post("/finance/payables/{$receipt->id}/pay", [
            'amount' => 150000,
            'notes' => 'Pelunasan akhir',
        ])->assertRedirect();

        $receipt->refresh();
        $this->assertSame('paid', $receipt->payment_status);
        $this->assertSame('250000.00', (string) $receipt->paid_amount);

        $summaryAfterFull = $financeSvc->buildPayablesSummary($manager->store_id, 'Asia/Jakarta');
        $this->assertSame(0.0, $summaryAfterFull['total_unpaid']);
        $this->assertSame(0, $summaryAfterFull['unpaid_count']);

        $this->assertDatabaseHas('audit_logs', [
            'event_type' => 'payable.paid',
            'auditable_id' => $receipt->id,
        ]);
    }
}
