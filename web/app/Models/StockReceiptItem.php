<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StockReceiptItem extends Model
{
    public $timestamps = false;

    protected $fillable = [
        'stock_receipt_id',
        'product_id',
        'product_unit_id',
        'raw_ocr_text',
        'ai_confidence',
        'qty_input',
        'conversion_factor',
        'save_conversion_as_default',
        'base_qty_added',
        'unit_buy_price',
        'line_discount',
        'subtotal',
        'net_base_buy_cost',
        'prev_avg_cost',
        'new_avg_cost',
        'prev_base_sell_price',
        'confirmed_base_sell_price',
        'sell_price_changed',
        'unit_sell_price_updates',
    ];

    protected function casts(): array
    {
        return [
            'ai_confidence' => 'decimal:4',
            'qty_input' => 'decimal:4',
            'conversion_factor' => 'decimal:4',
            'save_conversion_as_default' => 'boolean',
            'base_qty_added' => 'decimal:4',
            'unit_buy_price' => 'decimal:2',
            'line_discount' => 'decimal:2',
            'subtotal' => 'decimal:2',
            'net_base_buy_cost' => 'decimal:4',
            'prev_avg_cost' => 'decimal:4',
            'new_avg_cost' => 'decimal:4',
            'prev_base_sell_price' => 'decimal:2',
            'confirmed_base_sell_price' => 'decimal:2',
            'sell_price_changed' => 'boolean',
            'unit_sell_price_updates' => 'array',
        ];
    }

    public function stockReceipt(): BelongsTo
    {
        return $this->belongsTo(StockReceipt::class);
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(Product::class);
    }

    public function productUnit(): BelongsTo
    {
        return $this->belongsTo(ProductUnit::class);
    }
}
