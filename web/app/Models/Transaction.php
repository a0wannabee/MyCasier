<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Transaction extends Model
{
    use BelongsToStore;

    public $timestamps = false;

    protected $fillable = [
        'store_id',
        'client_uuid',
        'cashier_shift_id',
        'cashier_id',
        'customer_id',
        'invoice_number',
        'status',
        'has_unverified_cost',
        'subtotal',
        'discount_amount',
        'tax_amount',
        'rounding_amount',
        'grand_total',
        'total_cogs_snapshot',
        'payment_method',
        'paid_cash',
        'cash_received',
        'change_amount',
        'paid_qris',
        'qris_buyer_note',
        'debt_amount',
        'void_reason',
        'void_approved_by',
        'voided_at',
        'transacted_at',
    ];

    protected function casts(): array
    {
        return [
            'has_unverified_cost' => 'boolean',
            'subtotal' => 'decimal:2',
            'discount_amount' => 'decimal:2',
            'tax_amount' => 'decimal:2',
            'rounding_amount' => 'decimal:2',
            'grand_total' => 'decimal:2',
            'total_cogs_snapshot' => 'decimal:2',
            'paid_cash' => 'decimal:2',
            'cash_received' => 'decimal:2',
            'change_amount' => 'decimal:2',
            'paid_qris' => 'decimal:2',
            'debt_amount' => 'decimal:2',
            'voided_at' => 'datetime',
            'transacted_at' => 'datetime',
        ];
    }

    public function items(): HasMany
    {
        return $this->hasMany(TransactionItem::class);
    }

    public function shift(): BelongsTo
    {
        return $this->belongsTo(CashierShift::class, 'cashier_shift_id');
    }

    public function cashier(): BelongsTo
    {
        return $this->belongsTo(User::class, 'cashier_id');
    }

    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class);
    }

    public function debt(): HasOne
    {
        return $this->hasOne(CustomerDebt::class);
    }

    public function voidApprover(): BelongsTo
    {
        return $this->belongsTo(User::class, 'void_approved_by');
    }

    public function returns(): HasMany
    {
        return $this->hasMany(TransactionReturn::class)->orderByDesc('returned_at');
    }
}
