<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Permission;
use App\Models\Product;
use App\Models\Role;
use App\Models\StoreSetting;
use App\Models\User;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

class SettingsController extends Controller
{
    public function index(Request $request): Response
    {
        /** @var User $user */
        $user = $request->user();
        $store = $user->store;

        $settings = StoreSetting::query()
            ->where('store_id', $user->store_id)
            ->pluck('payload', 'namespace');

        $branding = $settings->get('branding', []);
        $receipt = $settings->get('receipt', []);
        $inventoryRules = $settings->get('inventory_rules', []);
        $aiVision = $settings->get('ai_vision', []);
        $qris = $settings->get('qris', []);

        $roles = Role::query()
            ->with('permissions:id,slug')
            ->orderBy('id')
            ->get()
            ->map(fn (Role $r): array => [
                'id' => $r->id,
                'slug' => $r->slug,
                'name' => $r->name,
                'is_system' => $r->is_system,
                'permission_ids' => $r->permissions->pluck('id')->all(),
            ])->values()->all();

        $permissions = Permission::query()
            ->orderBy('module')
            ->orderBy('id')
            ->get(['id', 'slug', 'module', 'description']);

        $hasApiKey = ! empty($aiVision['api_key_encrypted']) || trim((string) env('GEMINI_API_KEY', '')) !== '';
        $aiProvider = (string) ($aiVision['provider'] ?? 'gemini');
        $rawAiModel = (string) ($aiVision['model'] ?? '');
        $retiredGemini = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-1.5-flash'];
        if ($aiProvider === 'gemini' && ($rawAiModel === '' || in_array($rawAiModel, $retiredGemini, true))) {
            $effectiveAiModel = 'gemini-3.5-flash-lite';
        } else {
            $effectiveAiModel = $rawAiModel !== '' ? $rawAiModel : ($aiProvider === 'openai' ? 'gpt-4o-mini' : 'gemini-3.5-flash-lite');
        }

        $activeUsersCount = User::query()
            ->where('store_id', $user->store_id)
            ->where('is_active', true)
            ->count();
        $activeProductsCount = Product::query()
            ->where('store_id', $user->store_id)
            ->where('is_active', true)
            ->count();

        $addrTrim = trim((string) ($store->address ?? ''));
        $phoneTrim = trim((string) ($store->phone ?? ''));
        $profileReady = $addrTrim !== ''
            && ! str_contains($addrTrim, 'atur di Pengaturan')
            && $phoneTrim !== '';

        return Inertia::render('Admin/Settings', [
            'storeProfile' => [
                'id' => $store->id,
                'code' => $store->code,
                'name' => $store->name,
                'address' => $store->address ?? '',
                'phone' => $store->phone ?? '',
                'timezone' => $store->timezone ?? 'Asia/Jakarta',
            ],
            'branding' => [
                'accent_preset' => $branding['accent_preset'] ?? 'royal_cobalt',
                'primary_hex' => $branding['primary_hex'] ?? '#2563EB',
                'default_theme' => $branding['default_theme'] ?? 'light',
            ],
            'receipt' => [
                'paper_width_mm' => (int) ($receipt['paper_width_mm'] ?? 58),
                'header_lines' => $receipt['header_lines'] ?? [$store->name],
                'footer_lines' => $receipt['footer_lines'] ?? ['Terima kasih telah berbelanja!'],
                'show_cashier_name' => (bool) ($receipt['show_cashier_name'] ?? true),
                'show_customer_total_debt' => (bool) ($receipt['show_customer_total_debt'] ?? true),
                'auto_kick_drawer_on_cash' => (bool) ($receipt['auto_kick_drawer_on_cash'] ?? true),
            ],
            'inventoryRules' => [
                'block_zero_cost_sale' => (bool) ($inventoryRules['block_zero_cost_sale'] ?? true),
                'sell_price_rounding_step' => (int) ($inventoryRules['sell_price_rounding_step'] ?? 500),
                'default_customer_credit_limit' => (float) ($inventoryRules['default_customer_credit_limit'] ?? 0),
                'tax_rate_percent' => (float) ($inventoryRules['tax_rate_percent'] ?? 0),
            ],
            'qris' => [
                'merchant_name' => $qris['merchant_name'] ?? $store->name,
                'nmid' => $qris['nmid'] ?? 'ID1020260000001',
                'image_url' => $qris['image_url'] ?? null,
            ],
            'aiVision' => [
                'provider' => $aiProvider,
                'model' => $effectiveAiModel,
                'custom_prompt' => (string) ($aiVision['custom_prompt'] ?? ''),
                'has_api_key' => $hasApiKey,
            ],
            'setupChecklist' => [
                'profile_ready' => $profileReady,
                'ai_key_ready' => $hasApiKey,
                'qris_ready' => ! empty($qris['image_url']),
                'team_ready' => $activeUsersCount >= 2,
                'active_users_count' => $activeUsersCount,
                'catalog_ready' => $activeProductsCount > 0,
                'active_products_count' => $activeProductsCount,
            ],
            'roles' => $roles,
            'permissions' => $permissions,
        ]);
    }

    public function updateProfile(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:150'],
            'address' => ['nullable', 'string', 'max:500'],
            'phone' => ['nullable', 'string', 'max:30'],
            'timezone' => ['required', 'in:Asia/Jakarta,Asia/Makassar,Asia/Jayapura'],
            'accent_preset' => ['required', 'string', 'max:40'],
            'primary_hex' => ['required', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'default_theme' => ['required', 'in:light,dark'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $user->store->update([
            'name' => trim($validated['name']),
            'address' => $validated['address'] ?? null,
            'phone' => $validated['phone'] ?? null,
            'timezone' => $validated['timezone'],
        ]);

        StoreSetting::query()->updateOrCreate(
            ['store_id' => $user->store_id, 'namespace' => 'branding'],
            [
                'payload' => [
                    'accent_preset' => $validated['accent_preset'],
                    'primary_hex' => strtoupper($validated['primary_hex']),
                    'default_theme' => $validated['default_theme'],
                ],
                'updated_by' => $user->id,
            ]
        );

        return back()->with('success', 'Profil toko & pengaturan tema berhasil disimpan.');
    }

    public function updateReceipt(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'paper_width_mm' => ['required', 'in:58,80'],
            'header_text' => ['required', 'string', 'max:300'],
            'footer_text' => ['required', 'string', 'max:300'],
            'show_cashier_name' => ['boolean'],
            'show_customer_total_debt' => ['boolean'],
            'auto_kick_drawer_on_cash' => ['boolean'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $headerLines = array_values(array_filter(array_map('trim', explode("\n", $validated['header_text']))));
        $footerLines = array_values(array_filter(array_map('trim', explode("\n", $validated['footer_text']))));

        StoreSetting::query()->updateOrCreate(
            ['store_id' => $user->store_id, 'namespace' => 'receipt'],
            [
                'payload' => [
                    'paper_width_mm' => (int) $validated['paper_width_mm'],
                    'header_lines' => $headerLines ?: [$user->store->name],
                    'footer_lines' => $footerLines ?: ['Terima kasih telah berbelanja!'],
                    'show_cashier_name' => (bool) ($validated['show_cashier_name'] ?? true),
                    'show_customer_total_debt' => (bool) ($validated['show_customer_total_debt'] ?? true),
                    'auto_kick_drawer_on_cash' => (bool) ($validated['auto_kick_drawer_on_cash'] ?? true),
                ],
                'updated_by' => $user->id,
            ]
        );

        return back()->with('success', 'Pengaturan format struk thermal berhasil diperbarui.');
    }

    public function updateInventoryRules(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'block_zero_cost_sale' => ['boolean'],
            'sell_price_rounding_step' => ['required', 'integer', 'in:100,500,1000'],
            'default_customer_credit_limit' => ['nullable', 'numeric', 'min:0'],
            'tax_rate_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
        ]);

        /** @var User $user */
        $user = $request->user();

        StoreSetting::query()->updateOrCreate(
            ['store_id' => $user->store_id, 'namespace' => 'inventory_rules'],
            [
                'payload' => [
                    'block_zero_cost_sale' => (bool) ($validated['block_zero_cost_sale'] ?? true),
                    'sell_price_rounding_step' => (int) $validated['sell_price_rounding_step'],
                    'default_customer_credit_limit' => (float) ($validated['default_customer_credit_limit'] ?? 0),
                    'tax_rate_percent' => (float) ($validated['tax_rate_percent'] ?? 0),
                ],
                'updated_by' => $user->id,
            ]
        );

        return back()->with('success', 'Aturan HPP, tarif pajak, plafon awal pelanggan, & pembulatan disimpan.');
    }

    public function updateQris(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'merchant_name' => ['required', 'string', 'max:150'],
            'nmid' => ['required', 'string', 'max:80'],
            'qris_image' => ['nullable', 'image', 'max:4096'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $existing = StoreSetting::query()
            ->where('store_id', $user->store_id)
            ->where('namespace', 'qris')
            ->value('payload') ?? [];

        $imageUrl = $existing['image_url'] ?? null;
        if ($request->hasFile('qris_image')) {
            $path = $request->file('qris_image')->store('qris', 'local');
            $filename = basename($path);
            $imageUrl = route('settings.qris-image', ['filename' => $filename]);
        }

        StoreSetting::query()->updateOrCreate(
            ['store_id' => $user->store_id, 'namespace' => 'qris'],
            [
                'payload' => [
                    'merchant_name' => trim($validated['merchant_name']),
                    'nmid' => trim($validated['nmid']),
                    'image_url' => $imageUrl,
                ],
                'updated_by' => $user->id,
            ]
        );

        return back()->with('success', 'Pengaturan QRIS Statis toko berhasil disimpan.');
    }

    public function showQrisImage(string $filename)
    {
        $safe = basename($filename);
        $path = "qris/{$safe}";
        if (! Storage::disk('local')->exists($path)) {
            abort(404);
        }

        return Storage::disk('local')->response($path);
    }

    public function updateAiVision(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'provider' => ['required', 'in:gemini,openai'],
            'model' => ['required', 'string', 'max:80', 'regex:/^[A-Za-z0-9._-]+$/'],
            'api_key' => ['nullable', 'string', 'max:255'],
            'custom_prompt' => ['nullable', 'string', 'max:1000'],
            'clear_api_key' => ['boolean'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $existing = StoreSetting::query()
            ->where('store_id', $user->store_id)
            ->where('namespace', 'ai_vision')
            ->value('payload') ?? [];

        $encryptedKey = $existing['api_key_encrypted'] ?? null;
        if (! empty($validated['clear_api_key'])) {
            $encryptedKey = null;
        } elseif (! empty($validated['api_key'])) {
            $encryptedKey = Crypt::encryptString(trim($validated['api_key']));
        }

        $customPrompt = array_key_exists('custom_prompt', $validated)
            ? (trim((string) $validated['custom_prompt']) ?: null)
            : ($existing['custom_prompt'] ?? null);

        StoreSetting::query()->updateOrCreate(
            ['store_id' => $user->store_id, 'namespace' => 'ai_vision'],
            [
                'payload' => [
                    'provider' => $validated['provider'],
                    'model' => trim($validated['model']),
                    'custom_prompt' => $customPrompt,
                    'api_key_encrypted' => $encryptedKey,
                ],
                'updated_by' => $user->id,
            ]
        );

        return back()->with('success', 'Konfigurasi Vision AI Nota & enkripsi API Key disimpan.');
    }

    public function testAiVision(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'provider' => ['required', 'in:gemini,openai'],
            'model' => ['required', 'string', 'max:80', 'regex:/^[A-Za-z0-9._-]+$/'],
            'api_key' => ['nullable', 'string', 'max:255'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $provider = $validated['provider'];
        $requestedModel = preg_replace('#^models/#', '', trim($validated['model'])) ?: 'gemini-3.5-flash-lite';

        $apiKey = trim((string) ($validated['api_key'] ?? ''));
        if ($apiKey === '') {
            $existing = StoreSetting::query()
                ->where('store_id', $user->store_id)
                ->where('namespace', 'ai_vision')
                ->value('payload') ?? [];

            if (! empty($existing['api_key_encrypted'])) {
                try {
                    $apiKey = trim(Crypt::decryptString((string) $existing['api_key_encrypted']));
                } catch (DecryptException) {
                    $apiKey = '';
                }
            }

            if ($apiKey === '' && $provider === 'gemini') {
                $apiKey = trim((string) env('GEMINI_API_KEY', ''));
            }
        }

        if ($apiKey === '') {
            return response()->json([
                'ok' => false,
                'message' => 'Tempel API Key terlebih dahulu di kolom API Key sebelum menekan Tes Koneksi.',
            ], 422);
        }

        $startedAt = microtime(true);

        try {
            if ($provider === 'gemini') {
                $res = Http::timeout(12)
                    ->acceptJson()
                    ->withHeaders(['x-goog-api-key' => $apiKey])
                    ->get('https://generativelanguage.googleapis.com/v1beta/models', [
                        'pageSize' => 100,
                    ]);

                $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);

                if (! $res->successful()) {
                    $errMsg = (string) data_get($res->json(), 'error.message', '');

                    return response()->json([
                        'ok' => false,
                        'latency_ms' => $latencyMs,
                        'message' => sprintf(
                            'Google Gemini menolak API Key (HTTP %d)%s',
                            $res->status(),
                            $errMsg !== '' ? ": {$errMsg}" : '. Pastikan API Key dibuat dari Google AI Studio (aistudio.google.com).',
                        ),
                    ], 422);
                }

                $rawModels = collect($res->json('models', []))
                    ->filter(fn ($m): bool => is_array($m)
                        && in_array('generateContent', $m['supportedGenerationMethods'] ?? [], true))
                    ->map(fn ($m): string => (string) preg_replace('#^models/#', '', (string) ($m['name'] ?? '')))
                    ->filter(fn (string $name): bool => str_starts_with($name, 'gemini-')
                        && ! str_starts_with($name, 'gemini-2.5-')
                        && ! str_starts_with($name, 'gemini-2.0-')
                        && ! str_contains($name, 'tts')
                        && ! str_contains($name, 'transcribe')
                        && ! str_contains($name, 'robotics')
                        && ! str_contains($name, 'embedding')
                        && ! str_contains($name, 'aqa'))
                    ->unique()
                    ->values()
                    ->all();

                $preferred = [
                    'gemini-3.5-flash-lite',
                    'gemini-3.5-flash',
                    'gemini-3.8-flash',
                    'gemini-flash-lite-latest',
                    'gemini-flash-latest',
                ];

                usort($rawModels, function (string $a, string $b) use ($preferred): int {
                    $idxA = array_search($a, $preferred, true);
                    $idxB = array_search($b, $preferred, true);
                    if ($idxA !== false && $idxB !== false) {
                        return $idxA <=> $idxB;
                    }
                    if ($idxA !== false) {
                        return -1;
                    }
                    if ($idxB !== false) {
                        return 1;
                    }

                    return strcmp($b, $a);
                });

                // Live probe generateContent on requestedModel to ensure it is not retired for new users
                $probeRes = Http::timeout(10)
                    ->acceptJson()
                    ->withHeaders(['x-goog-api-key' => $apiKey])
                    ->post("https://generativelanguage.googleapis.com/v1beta/models/{$requestedModel}:generateContent", [
                        'contents' => [['parts' => [['text' => 'OK']]]],
                        'generationConfig' => ['maxOutputTokens' => 3],
                    ]);

                $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
                $modelValid = $probeRes->successful();
                $suggested = in_array('gemini-3.5-flash-lite', $rawModels, true)
                    ? 'gemini-3.5-flash-lite'
                    : ($rawModels[0] ?? 'gemini-3.5-flash-lite');

                $probeErr = $modelValid ? '' : (string) data_get($probeRes->json(), 'error.message', '');

                return response()->json([
                    'ok' => true,
                    'latency_ms' => $latencyMs,
                    'model_valid' => $modelValid,
                    'selected_model' => $requestedModel,
                    'suggested_model' => $suggested,
                    'available_models' => array_slice($rawModels, 0, 12),
                    'message' => $modelValid
                        ? "Koneksi & generateContent Google Gemini berhasil ({$latencyMs} ms)! Model '{$requestedModel}' siap membaca foto nota."
                        : "API Key valid ({$latencyMs} ms), tetapi model '{$requestedModel}' tidak dapat dipakai".($probeErr !== '' ? " ({$probeErr})" : '').". Klik model '{$suggested}' di bawah lalu klik Simpan.",
                ]);
            }

            // OpenAI Vision validation
            $res = Http::timeout(12)
                ->acceptJson()
                ->withToken($apiKey)
                ->get('https://api.openai.com/v1/models');

            $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);

            if (! $res->successful()) {
                $errMsg = (string) data_get($res->json(), 'error.message', '');

                return response()->json([
                    'ok' => false,
                    'latency_ms' => $latencyMs,
                    'message' => sprintf(
                        'OpenAI menolak API Key (HTTP %d)%s',
                        $res->status(),
                        $errMsg !== '' ? ": {$errMsg}" : '. Periksa kembali API Key OpenAI Anda.',
                    ),
                ], 422);
            }

            $openAiModels = collect($res->json('data', []))
                ->map(fn ($m): string => (string) ($m['id'] ?? ''))
                ->filter(fn (string $id): bool => str_starts_with($id, 'gpt-4o') || str_starts_with($id, 'gpt-4.1'))
                ->unique()
                ->sort()
                ->values()
                ->all();

            $modelValid = count($openAiModels) === 0 || in_array($requestedModel, $openAiModels, true);
            $suggested = in_array('gpt-4o-mini', $openAiModels, true)
                ? 'gpt-4o-mini'
                : ($openAiModels[0] ?? 'gpt-4o-mini');

            return response()->json([
                'ok' => true,
                'latency_ms' => $latencyMs,
                'model_valid' => $modelValid,
                'selected_model' => $requestedModel,
                'suggested_model' => $suggested,
                'available_models' => array_slice($openAiModels, 0, 12),
                'message' => $modelValid
                    ? "Koneksi OpenAI berhasil ({$latencyMs} ms)! Model '{$requestedModel}' siap membaca foto nota."
                    : "API Key OpenAI valid ({$latencyMs} ms), namun model '{$requestedModel}' tidak ditemukan. Pilih salah satu model di bawah (disarankan: {$suggested}).",
            ]);
        } catch (ConnectionException $e) {
            return response()->json([
                'ok' => false,
                'message' => 'Server tidak dapat menjangkau internet API Vision AI: '.$e->getMessage(),
            ], 502);
        }
    }

    public function updateRbac(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'role_id' => ['required', 'integer', 'exists:roles,id'],
            'permission_ids' => ['required', 'array'],
            'permission_ids.*' => ['integer', 'exists:permissions,id'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $role = Role::query()->findOrFail($validated['role_id']);

        if ($role->slug === 'super_admin') {
            return back()->with('error', 'Izin role Super Admin dikunci penuh demi keamanan sistem.');
        }

        $oldPerms = $role->permissions()->pluck('slug')->all();
        $role->permissions()->sync($validated['permission_ids']);
        User::flushRolePermissionCache($role->id);
        $newPerms = $role->permissions()->pluck('slug')->all();

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'admin.permission_toggled',
            actorId: $user->id,
            auditableType: 'role',
            auditableId: $role->id,
            oldValues: ['role' => $role->slug, 'permissions' => $oldPerms],
            newValues: ['role' => $role->slug, 'permissions' => $newPerms],
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Matriks izin RBAC untuk role {$role->name} diperbarui.");
    }

    public function downloadBackup(Request $request): StreamedResponse
    {
        /** @var User $user */
        $user = $request->user();
        $storeId = $user->store_id;

        $stockReceipts = DB::table('stock_receipts')->where('store_id', $storeId)->get();
        $transactions = DB::table('transactions')->where('store_id', $storeId)->get();
        $transactionReturns = DB::table('transaction_returns')->where('store_id', $storeId)->get();

        $stockReceiptIds = $stockReceipts->pluck('id')->all();
        $transactionIds = $transactions->pluck('id')->all();
        $returnIds = $transactionReturns->pluck('id')->all();

        // Complete 27-domain-table restorable snapshot
        $tables = [
            'stores' => DB::table('stores')->where('id', $storeId)->get()->all(),
            'roles' => DB::table('roles')->get()->all(),
            'permissions' => DB::table('permissions')->get()->all(),
            'role_permissions' => DB::table('role_permissions')->get()->all(),
            'users' => DB::table('users')->where('store_id', $storeId)->get()->all(),
            'store_settings' => DB::table('store_settings')->where('store_id', $storeId)->get()->all(),
            'categories' => DB::table('categories')->where('store_id', $storeId)->get()->all(),
            'units' => DB::table('units')->where('store_id', $storeId)->get()->all(),
            'products' => DB::table('products')->where('store_id', $storeId)->get()->all(),
            'product_units' => DB::table('product_units')->where('store_id', $storeId)->get()->all(),
            'suppliers' => DB::table('suppliers')->where('store_id', $storeId)->get()->all(),
            'product_aliases' => DB::table('product_aliases')->where('store_id', $storeId)->get()->all(),
            'stock_receipts' => $stockReceipts->all(),
            'stock_receipt_items' => count($stockReceiptIds) > 0
                ? DB::table('stock_receipt_items')->whereIn('stock_receipt_id', $stockReceiptIds)->get()->all()
                : [],
            'stock_movements' => DB::table('stock_movements')->where('store_id', $storeId)->get()->all(),
            'customers' => DB::table('customers')->where('store_id', $storeId)->get()->all(),
            'cashier_shifts' => DB::table('cashier_shifts')->where('store_id', $storeId)->get()->all(),
            'cash_drawer_logs' => DB::table('cash_drawer_logs')->where('store_id', $storeId)->get()->all(),
            'transactions' => $transactions->all(),
            'transaction_items' => count($transactionIds) > 0
                ? DB::table('transaction_items')->whereIn('transaction_id', $transactionIds)->get()->all()
                : [],
            'transaction_returns' => $transactionReturns->all(),
            'transaction_return_items' => count($returnIds) > 0
                ? DB::table('transaction_return_items')->whereIn('transaction_return_id', $returnIds)->get()->all()
                : [],
            'customer_debts' => DB::table('customer_debts')->where('store_id', $storeId)->get()->all(),
            'debt_payments' => DB::table('debt_payments')->where('store_id', $storeId)->get()->all(),
            'qris_reconciliations' => DB::table('qris_reconciliations')->where('store_id', $storeId)->get()->all(),
            'financial_entries' => DB::table('financial_entries')->where('store_id', $storeId)->get()->all(),
            'audit_logs' => DB::table('audit_logs')->where('store_id', $storeId)->get()->all(),
        ];

        $snapshot = [
            'schema_version' => '1.4.1',
            'exported_at' => now()->toIso8601String(),
            'app' => 'MyCasier',
            'store' => $user->store->toArray(),
            'manifest' => array_map(fn (array $rows): int => count($rows), $tables),
            'tables' => $tables,
        ];

        AuditLog::record(
            storeId: $storeId,
            eventType: 'admin.backup_downloaded',
            actorId: $user->id,
            newValues: ['tables_count' => count($tables)],
            ipAddress: $request->ip(),
        );

        $filename = sprintf('mycasier-backup-%s.json', now()->format('Ymd-His'));

        return response()->streamDownload(function () use ($snapshot): void {
            echo json_encode($snapshot, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
        }, $filename, [
            'Content-Type' => 'application/json',
        ]);
    }
}
