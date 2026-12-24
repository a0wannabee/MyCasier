<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Product extends Model
{
    use BelongsToStore;

    protected $fillable = [
        'store_id',
        'category_id',
        'base_unit_id',
        'sku',
        'name',
        'image_path',
        'stock_qty',
        'min_stock_qty',
        'avg_cost',
        'last_buy_cost',
        'is_pinned_pos',
        'allow_negative_stock',
        'is_active',
    ];

    protected function casts(): array
    {
        return [
            'stock_qty' => 'decimal:4',
            'min_stock_qty' => 'decimal:4',
            'avg_cost' => 'decimal:4',
            'last_buy_cost' => 'decimal:4',
            'is_pinned_pos' => 'boolean',
            'allow_negative_stock' => 'boolean',
            'is_active' => 'boolean',
        ];
    }

    public function category(): BelongsTo
    {
        return $this->belongsTo(Category::class);
    }

    public function baseUnit(): BelongsTo
    {
        return $this->belongsTo(Unit::class, 'base_unit_id');
    }

    public function productUnits(): HasMany
    {
        return $this->hasMany(ProductUnit::class)->orderByDesc('is_base')->orderBy('conversion_factor');
    }
}
