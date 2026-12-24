<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ProductUnit extends Model
{
    use BelongsToStore;

    public $timestamps = false;

    protected $fillable = [
        'store_id',
        'product_id',
        'unit_id',
        'is_base',
        'conversion_factor',
        'barcode',
        'sell_price',
        'member_price',
        'wholesale_min_qty',
        'wholesale_price',
        'is_default_pos_unit',
    ];

    protected function casts(): array
    {
        return [
            'is_base' => 'boolean',
            'conversion_factor' => 'decimal:4',
            'sell_price' => 'decimal:2',
            'member_price' => 'decimal:2',
            'wholesale_min_qty' => 'decimal:4',
            'wholesale_price' => 'decimal:2',
            'is_default_pos_unit' => 'boolean',
        ];
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(Product::class);
    }

    public function unit(): BelongsTo
    {
        return $this->belongsTo(Unit::class);
    }
}
