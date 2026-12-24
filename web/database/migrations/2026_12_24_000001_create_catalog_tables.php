<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 7. categories
        Schema::create('categories', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->string('name', 100);
            $table->string('color_hex', 9)->nullable();
            $table->integer('sort_order')->default(0);
            $table->boolean('is_active')->default(true);

            $table->unique(['store_id', 'name']);
        });

        // 8. units
        Schema::create('units', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->string('code', 20);
            $table->string('name', 60);
            $table->boolean('allow_decimal')->default(false);

            $table->unique(['store_id', 'code']);
        });

        // 9. products
        Schema::create('products', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->foreignId('category_id')->nullable()->constrained('categories')->nullOnDelete();
            $table->foreignId('base_unit_id')->constrained('units');
            $table->string('sku', 60);
            $table->string('name', 200);
            $table->string('image_path', 255)->nullable();
            $table->decimal('stock_qty', 14, 4)->default(0);
            $table->decimal('min_stock_qty', 14, 4)->default(0);
            $table->decimal('avg_cost', 15, 4)->default(0);
            $table->decimal('last_buy_cost', 15, 4)->default(0);
            $table->boolean('is_pinned_pos')->default(false);
            $table->boolean('allow_negative_stock')->default(false);
            $table->boolean('is_active')->default(true);
            $table->timestampsTz();

            $table->unique(['store_id', 'sku']);
            $table->index(['store_id', 'is_active', 'is_pinned_pos'], 'idx_products_store_pinned');
        });

        if (DB::getDriverName() === 'pgsql') {
            DB::statement('CREATE INDEX idx_products_name_trgm ON products USING GIN (name gin_trgm_ops)');
        }

        // 10. product_units
        Schema::create('product_units', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->foreignId('product_id')->constrained('products')->cascadeOnDelete();
            $table->foreignId('unit_id')->constrained('units');
            $table->boolean('is_base')->default(false);
            $table->decimal('conversion_factor', 14, 4);
            $table->string('barcode', 80)->nullable();
            $table->decimal('sell_price', 15, 2);
            $table->decimal('member_price', 15, 2)->nullable();
            $table->decimal('wholesale_min_qty', 14, 4)->nullable();
            $table->decimal('wholesale_price', 15, 2)->nullable();
            $table->boolean('is_default_pos_unit')->default(false);

            $table->unique(['product_id', 'unit_id']);
        });

        DB::statement('CREATE UNIQUE INDEX idx_product_units_store_barcode ON product_units (store_id, barcode) WHERE barcode IS NOT NULL');

        if (DB::getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE product_units ADD CONSTRAINT chk_product_units_conversion_pos CHECK (conversion_factor > 0)');
            DB::statement('ALTER TABLE product_units ADD CONSTRAINT chk_product_units_sell_price_nonneg CHECK (sell_price >= 0)');
        }

        // 11. suppliers
        Schema::create('suppliers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->string('name', 150);
            $table->string('phone', 30)->nullable();
            $table->text('address')->nullable();
            $table->text('notes')->nullable();
            $table->timestampsTz();

            $table->index(['store_id', 'name']);
        });

        // 12. product_aliases
        Schema::create('product_aliases', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->foreignId('supplier_id')->nullable()->constrained('suppliers')->nullOnDelete();
            $table->string('alias_normalized', 200);
            $table->string('raw_unit_hint', 30)->nullable();
            $table->foreignId('product_id')->constrained('products')->cascadeOnDelete();
            $table->foreignId('product_unit_id')->nullable()->constrained('product_units')->nullOnDelete();
            $table->integer('usage_count')->default(1);

            $table->index(['store_id', 'alias_normalized'], 'idx_product_aliases_lookup');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('product_aliases');
        Schema::dropIfExists('suppliers');
        Schema::dropIfExists('product_units');
        Schema::dropIfExists('products');
        Schema::dropIfExists('units');
        Schema::dropIfExists('categories');
    }
};
