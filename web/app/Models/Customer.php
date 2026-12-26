<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Customer extends Model
{
    use BelongsToStore;

    protected $fillable = [
        'store_id',
        'code',
        'name',
        'phone',
        'address',
        'is_member',
        'member_tier',
        'allow_debt',
        'credit_limit',
        'current_debt_balance',
    ];

    protected function casts(): array
    {
        return [
            'is_member' => 'boolean',
            'allow_debt' => 'boolean',
            'credit_limit' => 'decimal:2',
            'current_debt_balance' => 'decimal:2',
        ];
    }

    public function debts(): HasMany
    {
        return $this->hasMany(CustomerDebt::class);
    }

    public function transactions(): HasMany
    {
        return $this->hasMany(Transaction::class);
    }
}
