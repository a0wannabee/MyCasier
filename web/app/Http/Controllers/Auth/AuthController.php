<?php

namespace App\Http\Controllers\Auth;

use App\Actions\Auth\VerifyManagerPinAction;
use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;

class AuthController extends Controller
{
    private const LOGIN_MAX_ATTEMPTS = 5;

    private const LOGIN_DECAY_SECONDS = 60;

    public function showLogin(): Response
    {
        return Inertia::render('Auth/Login');
    }

    public function login(Request $request): RedirectResponse
    {
        $credentials = $request->validate([
            'username' => ['required', 'string', 'max:60'],
            'password' => ['required', 'string'],
            'remember' => ['boolean'],
        ]);

        $normalizedUsername = Str::lower(trim($credentials['username']));
        $throttleKey = sprintf(
            'auth-login:%s:%s',
            $normalizedUsername,
            (string) $request->ip(),
        );

        if (RateLimiter::tooManyAttempts($throttleKey, self::LOGIN_MAX_ATTEMPTS)) {
            $seconds = RateLimiter::availableIn($throttleKey);

            throw ValidationException::withMessages([
                'username' => "Terlalu banyak percobaan login gagal. Coba lagi dalam {$seconds} detik.",
            ]);
        }

        $user = User::query()
            ->with('role')
            ->whereRaw('LOWER(username) = ?', [$normalizedUsername])
            ->first();

        if (! $user || ! Hash::check($credentials['password'], $user->password)) {
            RateLimiter::hit($throttleKey, self::LOGIN_DECAY_SECONDS);

            if ($user) {
                AuditLog::record(
                    storeId: $user->store_id,
                    eventType: 'auth.login_failed',
                    actorId: $user->id,
                    newValues: ['username' => $credentials['username']],
                    ipAddress: $request->ip(),
                );
            }

            throw ValidationException::withMessages([
                'username' => 'Username atau kata sandi tidak sesuai.',
            ]);
        }

        if (! $user->is_active) {
            RateLimiter::hit($throttleKey, self::LOGIN_DECAY_SECONDS);

            throw ValidationException::withMessages([
                'username' => 'Akun Anda sedang dinonaktifkan. Hubungi Super Admin.',
            ]);
        }

        RateLimiter::clear($throttleKey);

        Auth::login($user, (bool) ($credentials['remember'] ?? false));
        $request->session()->regenerate();

        $user->forceFill(['last_login_at' => now()])->save();

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'auth.login',
            actorId: $user->id,
            ipAddress: $request->ip(),
        );

        $defaultDestination = $user->hasPermission('finance.view_dashboard')
            ? route('overview')
            : route('pos');

        return redirect()->intended($defaultDestination);
    }

    public function logout(Request $request): RedirectResponse
    {
        $user = $request->user();
        if ($user) {
            AuditLog::record(
                storeId: $user->store_id,
                eventType: 'auth.logout',
                actorId: $user->id,
                ipAddress: $request->ip(),
            );
        }

        Auth::logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return redirect()->route('login');
    }

    public function verifyPin(Request $request, VerifyManagerPinAction $action): JsonResponse
    {
        $validated = $request->validate([
            'pin' => ['required', 'digits:6'],
            'required_permission' => ['required', 'string', 'in:pos.void_approve,pos.return_approve,pos.override_debt_limit'],
        ]);

        /** @var User $actor */
        $actor = $request->user();

        $approver = $action->execute(
            actor: $actor,
            pin: $validated['pin'],
            requiredPermission: $validated['required_permission'],
            ipAddress: $request->ip(),
        );

        return response()->json([
            'verified' => true,
            'approver' => [
                'id' => $approver->id,
                'name' => $approver->name,
                'role' => $approver->role?->name,
            ],
        ]);
    }
}
