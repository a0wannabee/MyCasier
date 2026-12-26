<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class QrisReconciliation extends Model
{
    use BelongsToStore;

    public $timestamps = false;

    protected $fillable = [
        'store_id',
        'reconciliation_date',
        'cashier_shift_id',
        'system_qris_sales',
        'system_qris_debt_payments',
        'system_qris_refunds',
        'expected_net_qris',
        'actual_settled_amount',
        'mdr_fee_amount',
        'difference_amount',
        'status',
        'notes',
        'attachment_path',
        'verified_by',
        'verified_at',
    ];

    protected function casts(): array
    {
        return [
            'reconciliation_date' => 'date',
            'system_qris_sales' => 'decimal:2',
            'system_qris_debt_payments' => 'decimal:2',
            'system_qris_refunds' => 'decimal:2',
            'expected_net_qris' => 'decimal:2',
            'actual_settled_amount' => 'decimal:2',
            'mdr_fee_amount' => 'decimal:2',
            'difference_amount' => 'decimal:2',
            'verified_at' => 'datetime',
        ];
    }

    public function verifier(): BelongsTo
    {
        return $this->belongsTo(User::class, 'verified_by');
    }

    public function shift(): BelongsTo
    {
        return $this->belongsTo(CashierShift::class, 'cashier_shift_id');
    }
}
