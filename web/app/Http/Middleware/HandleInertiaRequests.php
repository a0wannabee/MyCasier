<?php

namespace App\Http\Middleware;

use App\Models\Store;
use App\Models\StoreSetting;
use Illuminate\Http\Request;
use Inertia\Middleware;

class HandleInertiaRequests extends Middleware
{
    protected $rootView = 'app';

    public function version(Request $request): ?string
    {
        return parent::version($request);
    }

    /**
     * @return array<string, mixed>
     */
    public function share(Request $request): array
    {
        $user = $request->user()?->loadMissing(['role', 'store']);
        $store = $user?->store ?? Store::query()->where('is_active', true)->first();
        $branding = $store
            ? (StoreSetting::query()
                ->where('store_id', $store->id)
                ->where('namespace', 'branding')
                ->value('payload') ?? [])
            : [];

        return [
            ...parent::share($request),
            'csrf_token' => csrf_token(),
            'appName' => config('app.name', 'MyCasier'),
            'store' => $store ? [
                'id' => $store->id,
                'code' => $store->code,
                'name' => $store->name,
                'timezone' => $store->timezone,
                'primary_hex' => $branding['primary_hex'] ?? '#2563EB',
            ] : null,
            'auth' => [
                'user' => $user ? [
                    'id' => $user->id,
                    'name' => $user->name,
                    'username' => $user->username,
                    'role' => $user->role?->slug,
                    'roleName' => $user->role?->name,
                    'canViewCost' => $user->canViewHistoricalCost(),
                ] : null,
                'permissions' => $user ? $user->permissionSlugs() : [],
            ],
            'flash' => [
                'success' => fn () => $request->session()->get('success'),
                'error' => fn () => $request->session()->get('error'),
            ],
            'currentRoute' => $request->route()?->getName() ?? 'overview',
        ];
    }
}
