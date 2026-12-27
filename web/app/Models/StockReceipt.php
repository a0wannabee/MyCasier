<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class StockReceipt extends Model
{
    use BelongsToStore;

    protected $fillable = [
        'store_id',
        'receipt_number',
        'source_type',
        'supplier_id',
        'supplier_invoice_no',
        'invoice_date',
        'arrived_date',
        'payment_method',
        'due_date',
        'payment_status',
        'status',
        'has_price_or_cost_alert',
        'source_file_path',
        'ai_raw_extraction',
        'total_amount',
        'paid_amount',
        'notes',
        'created_by',
        'committed_at',
        'paid_at',
    ];

    protected function casts(): array
    {
        return [
            'invoice_date' => 'date:Y-m-d',
            'arrived_date' => 'date:Y-m-d',
            'due_date' => 'date:Y-m-d',
            'has_price_or_cost_alert' => 'boolean',
            'ai_raw_extraction' => 'array',
            'total_amount' => 'decimal:2',
            'paid_amount' => 'decimal:2',
            'committed_at' => 'datetime',
            'paid_at' => 'datetime',
        ];
    }

    public function supplier(): BelongsTo
    {
        return $this->belongsTo(Supplier::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function items(): HasMany
    {
        return $this->hasMany(StockReceiptItem::class);
    }
}
