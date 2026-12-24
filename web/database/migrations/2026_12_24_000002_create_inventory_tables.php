<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 13. stock_receipts
        Schema::create('stock_receipts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->string('receipt_number', 50);
            $table->string('source_type', 20); // manual | excel | ai_receipt
            $table->foreignId('supplier_id')->nullable()->constrained('suppliers')->nullOnDelete();
            $table->string('supplier_invoice_no', 100)->nullable();
            $table->date('invoice_date');
            $table->string('status', 25)->default('draft_review'); // draft_review | committed | cancelled
            $table->boolean('has_price_or_cost_alert')->default(false);
            $table->string('source_file_path', 255)->nullable();
            $table->jsonb('ai_raw_extraction')->nullable();
            $table->decimal('total_amount', 15, 2)->default(0);
            $table->text('notes')->nullable();
            $table->foreignId('created_by')->constrained('users');
            $table->timestampTz('committed_at')->nullable();
            $table->timestampsTz();

            $table->unique(['store_id', 'receipt_number']);
            $table->index(['store_id', 'status', 'invoice_date']);
        });

        // 14. stock_receipt_items
        Schema::create('stock_receipt_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('stock_receipt_id')->constrained('stock_receipts')->cascadeOnDelete();
            $table->foreignId('product_id')->nullable()->constrained('products')->nullOnDelete();
            $table->foreignId('product_unit_id')->nullable()->constrained('product_units')->nullOnDelete();
            $table->string('raw_ocr_text', 255)->nullable();
            $table->decimal('ai_confidence', 5, 4)->nullable();
            $table->decimal('qty_input', 14, 4);
            $table->decimal('conversion_factor', 14, 4);
            $table->boolean('save_conversion_as_default')->default(false);
            $table->decimal('base_qty_added', 14, 4);
            $table->decimal('unit_buy_price', 15, 2);
            $table->decimal('line_discount', 15, 2)->default(0);
            $table->decimal('subtotal', 15, 2);
            $table->decimal('net_base_buy_cost', 15, 4);
            $table->decimal('prev_avg_cost', 15, 4)->nullable();
            $table->decimal('new_avg_cost', 15, 4)->nullable();
            $table->decimal('prev_base_sell_price', 15, 2)->nullable();
            $table->decimal('confirmed_base_sell_price', 15, 2);
            $table->boolean('sell_price_changed')->default(false);
            $table->jsonb('unit_sell_price_updates')->nullable();
        });

        // 15. stock_movements
        Schema::create('stock_movements', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->foreignId('product_id')->constrained('products')->cascadeOnDelete();
            $table->string('movement_type', 30); // purchase_in | sale_out | sale_void_in | return_good_in | return_damaged_in | damage_out | opname_adjust
            $table->string('reference_type', 50);
            $table->unsignedBigInteger('reference_id');
            $table->decimal('qty_change', 14, 4);
            $table->decimal('balance_before', 14, 4);
            $table->decimal('balance_after', 14, 4);
            $table->decimal('unit_cost', 15, 4);
            $table->string('notes', 255)->nullable();
            $table->foreignId('created_by')->constrained('users');
            $table->timestampTz('created_at')->useCurrent();

            $table->index(['store_id', 'product_id', 'created_at']);
            $table->index(['store_id', 'movement_type', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('stock_movements');
        Schema::dropIfExists('stock_receipt_items');
        Schema::dropIfExists('stock_receipts');
    }
};
