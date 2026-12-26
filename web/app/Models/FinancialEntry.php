<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class FinancialEntry extends Model
{
    use BelongsToStore;

    protected $fillable = [
        'store_id',
        'entry_type',
        'category',
        'amount',
        'payment_source',
        'cash_drawer_log_id',
        'entry_date',
        'description',
        'attachment_path',
        'created_by',
    ];

    protected function casts(): array
    {
        return [
            'amount' => 'decimal:2',
            'entry_date' => 'date',
        ];
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function cashDrawerLog(): BelongsTo
    {
        return $this->belongsTo(CashDrawerLog::class);
    }
}
