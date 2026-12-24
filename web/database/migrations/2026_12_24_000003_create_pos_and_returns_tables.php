<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 16. customers
        Schema::create('customers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->string('code', 40);
            $table->string('name', 150);
            $table->string('phone', 30)->nullable();
            $table->text('address')->nullable();
            $table->boolean('is_member')->default(false);
            $table->string('member_tier', 30)->nullable();
            $table->boolean('allow_debt')->default(true);
            $table->decimal('credit_limit', 15, 2)->default(500000);
            $table->decimal('current_debt_balance', 15, 2)->default(0);
            $table->timestampsTz();

            $table->unique(['store_id', 'code']);
            $table->index(['store_id', 'name']);
        });

        if (DB::getDriverName() === 'pgsql') {
            DB::statement('CREATE INDEX idx_customers_name_trgm ON customers USING GIN (name gin_trgm_ops)');
        }

        // 17. cashier_shifts
        Schema::create('cashier_shifts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->foreignId('user_id')->constrained('users');
            $table->timestampTz('opened_at');
            $table->timestampTz('closed_at')->nullable();
            $table->string('status', 20)->default('open'); // open | closed
            $table->decimal('opening_cash', 15, 2);
            $table->decimal('expected_closing_cash', 15, 2)->nullable();
            $table->decimal('actual_closing_cash', 15, 2)->nullable();
            $table->decimal('cash_difference', 15, 2)->nullable();
            $table->text('closing_notes')->nullable();

            $table->index(['store_id', 'user_id', 'status']);
        });

        // 18. cash_drawer_logs
        Schema::create('cash_drawer_logs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->foreignId('cashier_shift_id')->constrained('cashier_shifts')->cascadeOnDelete();
            $table->string('type', 20); // cash_in | cash_out
            $table->decimal('amount', 15, 2);
            $table->string('reason', 255);
            $table->foreignId('approved_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampTz('created_at')->useCurrent();

            $table->index(['cashier_shift_id', 'type']);
        });

        // 19. transactions
        Schema::create('transactions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->uuid('client_uuid');
            $table->foreignId('cashier_shift_id')->constrained('cashier_shifts');
            $table->foreignId('cashier_id')->constrained('users');
            $table->foreignId('customer_id')->nullable()->constrained('customers')->nullOnDelete();
            $table->string('invoice_number', 50);
            $table->string('status', 25)->default('completed'); // completed | voided | pending_dynamic_qris
            $table->boolean('has_unverified_cost')->default(false);
            $table->decimal('subtotal', 15, 2);
            $table->decimal('discount_amount', 15, 2)->default(0);
            $table->decimal('tax_amount', 15, 2)->default(0);
            $table->decimal('rounding_amount', 15, 2)->default(0);
            $table->decimal('grand_total', 15, 2);
            $table->decimal('total_cogs_snapshot', 15, 2);
            $table->string('payment_method', 30); // cash | qris_static | qris_dynamic | debt | split
            $table->decimal('paid_cash', 15, 2)->default(0);
            $table->decimal('cash_received', 15, 2)->default(0);
            $table->decimal('change_amount', 15, 2)->default(0);
            $table->decimal('paid_qris', 15, 2)->default(0);
            $table->string('qris_buyer_note', 120)->nullable();
            $table->decimal('debt_amount', 15, 2)->default(0);
            $table->text('void_reason')->nullable();
            $table->foreignId('void_approved_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampTz('voided_at')->nullable();
            $table->timestampTz('transacted_at')->useCurrent();

            $table->unique(['store_id', 'client_uuid'], 'idx_transactions_idempotency');
            $table->unique(['store_id', 'invoice_number']);
            $table->index(['store_id', 'status', 'transacted_at'], 'idx_transactions_store_date');
        });

        // 20. transaction_items
        Schema::create('transaction_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('transaction_id')->constrained('transactions')->cascadeOnDelete();
            $table->foreignId('product_id')->constrained('products');
            $table->foreignId('product_unit_id')->constrained('product_units');
            $table->string('product_name_snapshot', 200);
            $table->string('unit_code_snapshot', 20);
            $table->decimal('qty', 14, 4);
            $table->decimal('qty_returned', 14, 4)->default(0);
            $table->decimal('conversion_factor_snapshot', 14, 4);
            $table->decimal('base_qty_deducted', 14, 4);
            $table->decimal('unit_sell_price', 15, 2);
            $table->boolean('is_member_price')->default(false);
            $table->decimal('discount_amount', 15, 2)->default(0);
            $table->decimal('line_total', 15, 2);
            $table->decimal('base_unit_cost_snapshot', 15, 4);
            $table->decimal('line_cogs_snapshot', 15, 2);
            $table->string('cost_status', 25)->default('verified'); // verified | fallback_last_buy | unverified_zero
        });

        // 21. transaction_returns
        Schema::create('transaction_returns', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->uuid('client_uuid');
            $table->string('return_number', 50);
            $table->foreignId('transaction_id')->constrained('transactions');
            $table->foreignId('cashier_shift_id')->nullable()->constrained('cashier_shifts');
            $table->foreignId('processed_by')->constrained('users');
            $table->foreignId('approved_by')->constrained('users');
            $table->decimal('total_refund_amount', 15, 2);
            $table->decimal('tax_refunded', 15, 2)->default(0);
            $table->decimal('refund_cash', 15, 2)->default(0);
            $table->decimal('refund_qris', 15, 2)->default(0);
            $table->decimal('debt_reduction_amount', 15, 2)->default(0);
            $table->decimal('total_cogs_reversed', 15, 2)->default(0);
            $table->text('reason');
            $table->timestampTz('returned_at')->useCurrent();

            $table->unique(['store_id', 'client_uuid'], 'idx_returns_idempotency');
            $table->unique(['store_id', 'return_number']);
            $table->index(['store_id', 'returned_at'], 'idx_returns_store_date');
        });

        if (DB::getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE transaction_returns ADD CONSTRAINT chk_returns_cash_shift CHECK (refund_cash = 0 OR cashier_shift_id IS NOT NULL)');
        }

        // 22. transaction_return_items
        Schema::create('transaction_return_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('transaction_return_id')->constrained('transaction_returns')->cascadeOnDelete();
            $table->foreignId('transaction_item_id')->constrained('transaction_items');
            $table->foreignId('product_id')->constrained('products');
            $table->decimal('qty_returned', 14, 4);
            $table->decimal('base_qty_returned', 14, 4);
            $table->string('restock_condition', 25); // good_restock | damaged_writeoff
            $table->decimal('tax_refunded_line', 15, 2)->default(0);
            $table->decimal('refund_line_total', 15, 2);
            $table->decimal('cogs_reversed_line', 15, 2);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('transaction_return_items');
        Schema::dropIfExists('transaction_returns');
        Schema::dropIfExists('transaction_items');
        Schema::dropIfExists('transactions');
        Schema::dropIfExists('cash_drawer_logs');
        Schema::dropIfExists('cashier_shifts');
        Schema::dropIfExists('customers');
    }
};
