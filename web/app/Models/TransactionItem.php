<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class TransactionItem extends Model
{
    public $timestamps = false;

    protected $fillable = [
        'transaction_id',
        'product_id',
        'product_unit_id',
        'product_name_snapshot',
        'unit_code_snapshot',
        'qty',
        'qty_returned',
        'conversion_factor_snapshot',
        'base_qty_deducted',
        'unit_sell_price',
        'is_member_price',
        'discount_amount',
        'line_total',
        'base_unit_cost_snapshot',
        'line_cogs_snapshot',
        'cost_status',
    ];

    protected function casts(): array
    {
        return [
            'qty' => 'decimal:4',
            'qty_returned' => 'decimal:4',
            'conversion_factor_snapshot' => 'decimal:4',
            'base_qty_deducted' => 'decimal:4',
            'unit_sell_price' => 'decimal:2',
            'is_member_price' => 'boolean',
            'discount_amount' => 'decimal:2',
            'line_total' => 'decimal:2',
            'base_unit_cost_snapshot' => 'decimal:4',
            'line_cogs_snapshot' => 'decimal:2',
        ];
    }

    public function transaction(): BelongsTo
    {
        return $this->belongsTo(Transaction::class);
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
