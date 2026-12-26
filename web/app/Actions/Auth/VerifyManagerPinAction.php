<?php

namespace App\Actions\Auth;

use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;

class VerifyManagerPinAction
{
    private const MAX_ATTEMPTS = 5;

    private const MAX_STORE_ATTEMPTS = 10;

    private const DECAY_SECONDS = 600; // 10 minutes

    public function execute(
        User $actor,
        string $pin,
        string $requiredPermission,
        ?string $ipAddress = null,
    ): User {
        // Device/IP-independent rate keys so switching devices or Wi-Fi cannot reset PIN attempts
        $actorRateKey = sprintf('manager-pin:actor:%d:%d', $actor->store_id, $actor->id);
        $storeRateKey = sprintf('manager-pin:store:%d', $actor->store_id);

        if (
            RateLimiter::tooManyAttempts($actorRateKey, self::MAX_ATTEMPTS)
            || RateLimiter::tooManyAttempts($storeRateKey, self::MAX_STORE_ATTEMPTS)
        ) {
            $seconds = max(
                RateLimiter::availableIn($actorRateKey),
                RateLimiter::availableIn($storeRateKey),
            );

            AuditLog::record(
                storeId: $actor->store_id,
                eventType: 'pin.rate_limited',
                actorId: $actor->id,
                newValues: ['required_permission' => $requiredPermission, 'retry_after_seconds' => $seconds],
                ipAddress: $ipAddress,
            );

            throw new TooManyRequestsHttpException(
                $seconds,
                "Terlalu banyak percobaan PIN salah. Coba lagi dalam {$seconds} detik."
            );
        }

        // Find active users in the same store who have a PIN configured
        $candidates = User::query()
            ->with('role')
            ->where('store_id', $actor->store_id)
            ->where('is_active', true)
            ->whereNotNull('pin_hash')
            ->get();

        foreach ($candidates as $candidate) {
            if (! $candidate->hasPermission($requiredPermission)) {
                continue;
            }

            if (Hash::check($pin, (string) $candidate->pin_hash)) {
                RateLimiter::clear($actorRateKey);
                RateLimiter::clear($storeRateKey);

                AuditLog::record(
                    storeId: $actor->store_id,
                    eventType: 'pin.verified',
                    actorId: $actor->id,
                    approverId: $candidate->id,
                    newValues: ['required_permission' => $requiredPermission],
                    ipAddress: $ipAddress,
                );

                return $candidate;
            }
        }

        RateLimiter::hit($actorRateKey, self::DECAY_SECONDS);
        RateLimiter::hit($storeRateKey, self::DECAY_SECONDS);
        $remaining = min(
            RateLimiter::remaining($actorRateKey, self::MAX_ATTEMPTS),
            RateLimiter::remaining($storeRateKey, self::MAX_STORE_ATTEMPTS),
        );

        AuditLog::record(
            storeId: $actor->store_id,
            eventType: 'pin.failed',
            actorId: $actor->id,
            newValues: [
                'required_permission' => $requiredPermission,
                'attempts_remaining' => $remaining,
            ],
            ipAddress: $ipAddress,
        );

        throw ValidationException::withMessages([
            'pin' => "PIN Manajer tidak valid atau tidak memiliki izin otorisasi. Sisa percobaan: {$remaining}.",
        ]);
    }
}
