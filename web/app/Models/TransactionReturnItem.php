<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class TransactionReturnItem extends Model
{
    public $timestamps = false;

    protected $fillable = [
        'transaction_return_id',
        'transaction_item_id',
        'product_id',
        'qty_returned',
        'base_qty_returned',
        'restock_condition',
        'tax_refunded_line',
        'refund_line_total',
        'cogs_reversed_line',
    ];

    protected function casts(): array
    {
        return [
            'qty_returned' => 'decimal:4',
            'base_qty_returned' => 'decimal:4',
            'tax_refunded_line' => 'decimal:2',
            'refund_line_total' => 'decimal:2',
            'cogs_reversed_line' => 'decimal:2',
        ];
    }

    public function transactionReturn(): BelongsTo
    {
        return $this->belongsTo(TransactionReturn::class);
    }

    public function transactionItem(): BelongsTo
    {
        return $this->belongsTo(TransactionItem::class);
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(Product::class);
    }
}
