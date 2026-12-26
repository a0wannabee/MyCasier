<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class TransactionReturn extends Model
{
    use BelongsToStore;

    public $timestamps = false;

    protected $fillable = [
        'store_id',
        'client_uuid',
        'return_number',
        'transaction_id',
        'cashier_shift_id',
        'processed_by',
        'approved_by',
        'total_refund_amount',
        'tax_refunded',
        'refund_cash',
        'refund_qris',
        'debt_reduction_amount',
        'total_cogs_reversed',
        'reason',
        'returned_at',
    ];

    protected function casts(): array
    {
        return [
            'total_refund_amount' => 'decimal:2',
            'tax_refunded' => 'decimal:2',
            'refund_cash' => 'decimal:2',
            'refund_qris' => 'decimal:2',
            'debt_reduction_amount' => 'decimal:2',
            'total_cogs_reversed' => 'decimal:2',
            'returned_at' => 'datetime',
        ];
    }

    public function transaction(): BelongsTo
    {
        return $this->belongsTo(Transaction::class);
    }

    public function shift(): BelongsTo
    {
        return $this->belongsTo(CashierShift::class, 'cashier_shift_id');
    }

    public function processor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'processed_by');
    }

    public function approver(): BelongsTo
    {
        return $this->belongsTo(User::class, 'approved_by');
    }

    public function items(): HasMany
    {
        return $this->hasMany(TransactionReturnItem::class);
    }
}
