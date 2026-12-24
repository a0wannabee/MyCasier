<?php

namespace App\Models\Concerns;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Auth;

trait BelongsToStore
{
    public static function bootBelongsToStore(): void
    {
        static::addGlobalScope('store', function (Builder $builder): void {
            $user = Auth::user();
            if ($user && isset($user->store_id)) {
                $builder->where($builder->getModel()->qualifyColumn('store_id'), $user->store_id);
            }
        });

        static::creating(function (Model $model): void {
            if (empty($model->getAttribute('store_id'))) {
                $user = Auth::user();
                if ($user && isset($user->store_id)) {
                    $model->setAttribute('store_id', $user->store_id);
                }
            }
        });
    }
}
