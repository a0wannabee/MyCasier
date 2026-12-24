<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class CheckDynamicPermission
{
    public function handle(Request $request, Closure $next, string $permission): Response
    {
        $user = $request->user();

        if (! $user || ! $user->is_active) {
            abort(403, 'Akses ditolak: akun tidak aktif atau belum masuk.');
        }

        if (! $user->hasPermission($permission)) {
            abort(403, "Akses ditolak: role Anda tidak memiliki izin '{$permission}'.");
        }

        return $next($request);
    }
}
