<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('suppliers', function (Blueprint $table): void {
            $table->string('pic_name', 120)->nullable()->after('name');
            $table->text('products_supplied')->nullable()->after('pic_name');
        });

        Schema::table('stock_receipts', function (Blueprint $table): void {
            $table->date('arrived_date')->nullable()->after('invoice_date');
            $table->string('payment_method', 20)->default('cash')->after('arrived_date');
            $table->date('due_date')->nullable()->after('payment_method');
            $table->string('payment_status', 20)->default('paid')->after('due_date');
            $table->decimal('paid_amount', 15, 2)->default(0)->after('total_amount');
            $table->timestampTz('paid_at')->nullable()->after('committed_at');

            $table->index(['store_id', 'payment_status', 'due_date'], 'idx_stock_receipts_payables');
        });

        // Backfill existing committed stock receipts as cash/paid so historical cash flow stays consistent
        DB::table('stock_receipts')
            ->where('status', 'committed')
            ->update([
                'arrived_date' => DB::raw('invoice_date'),
                'payment_method' => 'cash',
                'payment_status' => 'paid',
                'paid_amount' => DB::raw('total_amount'),
                'paid_at' => DB::raw('committed_at'),
            ]);
    }

    public function down(): void
    {
        Schema::table('stock_receipts', function (Blueprint $table): void {
            $table->dropIndex('idx_stock_receipts_payables');
            $table->dropColumn([
                'arrived_date',
                'payment_method',
                'due_date',
                'payment_status',
                'paid_amount',
                'paid_at',
            ]);
        });

        Schema::table('suppliers', function (Blueprint $table): void {
            $table->dropColumn(['pic_name', 'products_supplied']);
        });
    }
};
