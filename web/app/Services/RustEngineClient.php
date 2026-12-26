<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class RustEngineClient
{
    public function __construct(
        private readonly ?string $baseUrl = null,
        private readonly ?string $internalToken = null,
        private readonly ?int $timeoutSeconds = null,
    ) {}

    private function resolveToken(): string
    {
        return trim($this->internalToken ?? (string) config('rust_engine.internal_token', ''));
    }

    private function client(): PendingRequest
    {
        return Http::baseUrl($this->baseUrl ?? (string) config('rust_engine.base_url'))
            ->timeout($this->timeoutSeconds ?? (int) config('rust_engine.timeout_seconds', 20))
            ->acceptJson()
            ->withHeaders([
                'X-Internal-Token' => $this->resolveToken(),
                'X-Request-Id' => (string) Str::uuid(),
            ]);
    }

    /**
     * Check internal Rust Axum sidecar availability (/internal/v1/health).
     *
     * @return array{online: bool, status: string, service?: string, version?: string, uptime_seconds?: int, capabilities?: array<int, string>, error?: string}
     */
    public function health(): array
    {
        if ($this->resolveToken() === '') {
            return [
                'online' => false,
                'status' => 'unconfigured',
                'error' => 'RUST_INTERNAL_TOKEN belum dikonfigurasi di .env',
            ];
        }

        try {
            $response = $this->client()->timeout(2)->get('/internal/v1/health');

            if ($response->successful()) {
                $data = $response->json();

                return [
                    'online' => true,
                    'status' => (string) ($data['status'] ?? 'ok'),
                    'service' => (string) ($data['service'] ?? 'mycasier-rust-engine'),
                    'version' => (string) ($data['version'] ?? '0.1.0'),
                    'uptime_seconds' => (int) ($data['uptime_seconds'] ?? 0),
                    'capabilities' => is_array($data['capabilities'] ?? null) ? $data['capabilities'] : [],
                ];
            }

            return [
                'online' => false,
                'status' => 'http_error',
                'error' => 'HTTP '.$response->status(),
            ];
        } catch (ConnectionException) {
            return [
                'online' => false,
                'status' => 'offline',
                'error' => 'Rust sidecar belum aktif di '.($this->baseUrl ?? config('rust_engine.base_url')),
            ];
        }
    }

    /**
     * Send uploaded spreadsheet path to Rust sidecar (/internal/v1/excel/parse).
     * Returns null if sidecar is unreachable so caller can fall back gracefully in local dev.
     *
     * @param  array<string, string>  $columnMapping
     * @param  array<int, string>  $validUnitCodes
     * @return array<string, mixed>|null
     */
    public function parseExcel(string $relativePath, array $columnMapping = [], array $validUnitCodes = []): ?array
    {
        if ($this->resolveToken() === '') {
            return null;
        }

        try {
            $response = $this->client()->post('/internal/v1/excel/parse', [
                'file_path' => $relativePath,
                'column_mapping' => $columnMapping,
                'valid_unit_codes' => $validUnitCodes,
            ]);

            if ($response->successful()) {
                /** @var array<string, mixed> $decoded */
                $decoded = $response->json();

                return $decoded;
            }

            $errMessage = (string) ($response->json('message') ?? '');
            if ($errMessage !== '' && in_array($response->status(), [400, 422, 500], true)) {
                throw ValidationException::withMessages([
                    'photo' => $errMessage,
                ]);
            }

            return null;
        } catch (ConnectionException) {
            return null;
        }
    }

    /**
     * Send supplier receipt photo + decrypted AI config + store catalog/aliases to Rust sidecar.
     *
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>|null
     */
    public function processReceiptOcr(array $payload): ?array
    {
        if ($this->resolveToken() === '') {
            return null;
        }

        $ocrTimeout = $this->timeoutSeconds ?? (int) config('rust_engine.ocr_timeout_seconds', 55);

        try {
            $response = $this->client()->timeout($ocrTimeout)->post('/internal/v1/receipt-ocr/process', $payload);

            if ($response->successful()) {
                /** @var array<string, mixed> $decoded */
                $decoded = $response->json();

                return $decoded;
            }

            $errMessage = (string) ($response->json('message') ?? '');
            if ($errMessage !== '' && in_array($response->status(), [400, 422, 500], true)) {
                throw ValidationException::withMessages([
                    'photo' => $errMessage,
                ]);
            }

            return null;
        } catch (ConnectionException) {
            return null;
        }
    }
}
