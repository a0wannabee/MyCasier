<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 23. customer_debts
        Schema::create('customer_debts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->foreignId('customer_id')->constrained('customers')->cascadeOnDelete();
            $table->foreignId('transaction_id')->nullable()->unique()->constrained('transactions');
            $table->decimal('principal_amount', 15, 2);
            $table->decimal('paid_amount', 15, 2)->default(0);
            $table->decimal('remaining_amount', 15, 2);
            $table->date('due_date')->nullable();
            $table->string('status', 20)->default('unpaid'); // unpaid | partial | paid | voided
            $table->foreignId('debt_limit_approved_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampsTz();
        });

        DB::statement("CREATE INDEX idx_customer_debts_active ON customer_debts (store_id, customer_id, status) WHERE status IN ('unpaid', 'partial')");

        // 24. debt_payments
        Schema::create('debt_payments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->uuid('client_uuid');
            $table->foreignId('customer_debt_id')->constrained('customer_debts')->cascadeOnDelete();
            $table->foreignId('cashier_shift_id')->nullable()->constrained('cashier_shifts')->nullOnDelete();
            $table->foreignId('received_by')->constrained('users');
            $table->decimal('amount', 15, 2);
            $table->string('payment_method', 30); // cash | qris_static | transfer
            $table->string('notes', 255)->nullable();
            $table->timestampTz('paid_at')->useCurrent();

            $table->unique(['store_id', 'client_uuid'], 'idx_debt_payments_idempotency');
            $table->index(['cashier_shift_id', 'payment_method']);
        });

        // 25. qris_reconciliations
        Schema::create('qris_reconciliations', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->date('reconciliation_date');
            $table->foreignId('cashier_shift_id')->nullable()->constrained('cashier_shifts')->nullOnDelete();
            $table->decimal('system_qris_sales', 15, 2);
            $table->decimal('system_qris_debt_payments', 15, 2)->default(0);
            $table->decimal('system_qris_refunds', 15, 2)->default(0);
            $table->decimal('expected_net_qris', 15, 2);
            $table->decimal('actual_settled_amount', 15, 2);
            $table->decimal('mdr_fee_amount', 15, 2)->default(0);
            $table->decimal('difference_amount', 15, 2);
            $table->string('status', 20); // matched | discrepancy
            $table->text('notes')->nullable();
            $table->string('attachment_path', 255)->nullable();
            $table->foreignId('verified_by')->constrained('users');
            $table->timestampTz('verified_at')->useCurrent();

            $table->index(['store_id', 'reconciliation_date']);
        });

        // 26. financial_entries
        Schema::create('financial_entries', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->string('entry_type', 20); // expense | other_income
            $table->string('category', 60);
            $table->decimal('amount', 15, 2);
            $table->string('payment_source', 30); // store_bank_or_safe | cashier_drawer
            $table->foreignId('cash_drawer_log_id')->nullable()->constrained('cash_drawer_logs')->nullOnDelete();
            $table->date('entry_date');
            $table->text('description');
            $table->string('attachment_path', 255)->nullable();
            $table->foreignId('created_by')->constrained('users');
            $table->timestampsTz();

            $table->index(['store_id', 'entry_type', 'entry_date']);
        });

        // 27. audit_logs
        Schema::create('audit_logs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->foreignId('actor_id')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('approver_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('event_type', 80);
            $table->string('auditable_type', 80)->nullable();
            $table->unsignedBigInteger('auditable_id')->nullable();
            $table->jsonb('old_values')->nullable();
            $table->jsonb('new_values')->nullable();
            $table->ipAddress('ip_address')->nullable();
            $table->timestampTz('created_at')->useCurrent();

            $table->index(['store_id', 'event_type', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('audit_logs');
        Schema::dropIfExists('financial_entries');
        Schema::dropIfExists('qris_reconciliations');
        Schema::dropIfExists('debt_payments');
        Schema::dropIfExists('customer_debts');
    }
};
