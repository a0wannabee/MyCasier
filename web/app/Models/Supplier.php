<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Model;

class Supplier extends Model
{
    use BelongsToStore;

    protected $fillable = [
        'store_id',
        'name',
        'pic_name',
        'products_supplied',
        'phone',
        'address',
        'notes',
    ];
}
