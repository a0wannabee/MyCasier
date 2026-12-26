<?php

namespace App\Models;

use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Facades\Cache;

class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, Notifiable;

    protected $fillable = [
        'store_id',
        'role_id',
        'name',
        'username',
        'email',
        'password',
        'pin_hash',
        'is_active',
        'last_login_at',
    ];

    protected $hidden = [
        'password',
        'pin_hash',
        'remember_token',
    ];

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'last_login_at' => 'datetime',
            'password' => 'hashed',
            'is_active' => 'boolean',
        ];
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class);
    }

    public function role(): BelongsTo
    {
        return $this->belongsTo(Role::class);
    }

    /**
     * @return array<int, string>
     */
    public function permissionSlugs(): array
    {
        if (! $this->role_id) {
            return [];
        }

        $role = $this->relationLoaded('role') ? $this->role : $this->role()->first();
        if (! $role) {
            return [];
        }

        return Cache::remember(
            "role_permissions:{$role->id}",
            now()->addMinutes(30),
            function () use ($role): array {
                if ($role->slug === 'super_admin') {
                    return Permission::query()->pluck('slug')->all();
                }

                return $role->permissions()->pluck('slug')->all();
            }
        );
    }

    public function hasPermission(string $permissionSlug): bool
    {
        $role = $this->relationLoaded('role') ? $this->role : $this->role()->first();
        if (! $role) {
            return false;
        }

        if ($role->slug === 'super_admin') {
            return true;
        }

        return in_array($permissionSlug, $this->permissionSlugs(), true);
    }

    public static function flushRolePermissionCache(int $roleId): void
    {
        Cache::forget("role_permissions:{$roleId}");
    }

    public function canViewHistoricalCost(): bool
    {
        return $this->hasPermission('finance.view_dashboard');
    }
}
