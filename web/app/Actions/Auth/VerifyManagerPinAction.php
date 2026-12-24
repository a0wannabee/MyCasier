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

    private const DECAY_SECONDS = 600; // 10 minutes

    public function execute(
        User $actor,
        string $pin,
        string $requiredPermission,
        ?string $ipAddress = null,
    ): User {
        $rateKey = sprintf('manager-pin:%d:%d:%s', $actor->store_id, $actor->id, $ipAddress ?? 'cli');

        if (RateLimiter::tooManyAttempts($rateKey, self::MAX_ATTEMPTS)) {
            $seconds = RateLimiter::availableIn($rateKey);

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
                RateLimiter::clear($rateKey);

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

        RateLimiter::hit($rateKey, self::DECAY_SECONDS);
        $remaining = RateLimiter::remaining($rateKey, self::MAX_ATTEMPTS);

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
