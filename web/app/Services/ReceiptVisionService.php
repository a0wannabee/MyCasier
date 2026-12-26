<?php

namespace App\Services;

use App\Models\Product;
use App\Models\ProductAlias;
use App\Models\Store;
use App\Models\StoreSetting;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;

class ReceiptVisionService
{
    public function __construct(
        private readonly RustEngineClient $rustEngine,
    ) {}

    /**
     * @return array{provider: string, model: string, has_api_key: bool}
     */
    public function publicConfigSummary(int $storeId): array
    {
        $config = $this->resolveAiConfig($storeId);

        return [
            'provider' => $config['provider'],
            'model' => $config['model'],
            'has_api_key' => $config['api_key'] !== '',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function extract(
        int $storeId,
        string $storedRelativePath,
        ?int $supplierId = null,
        bool $demoMode = false,
    ): array {
        $products = Product::query()
            ->with(['baseUnit', 'productUnits.unit'])
            ->where('store_id', $storeId)
            ->where('is_active', true)
            ->get();

        $aliases = ProductAlias::query()
            ->where('store_id', $storeId)
            ->get();

        // 1. Explicit Demo Simulation Mode (lets store/dev test full UI + Alias Learning without an API key)
        if ($demoMode) {
            $demoRaw = [
                'supplier_name' => 'Agen Sembako Makmur',
                'supplier_invoice_no' => 'NOTA-'.now()->format('ymd').'-07',
                'invoice_date' => now()->toDateString(),
                'items' => [
                    [
                        'raw_item_text' => 'IDM GRG 2 DS',
                        'qty' => '2',
                        'raw_unit' => 'ds',
                        'unit_buy_price' => '118000',
                        'line_discount' => '0',
                        'subtotal' => '236000',
                    ],
                    [
                        'raw_item_text' => 'Beras Ramos Super',
                        'qty' => '25',
                        'raw_unit' => 'kg',
                        'unit_buy_price' => '13400',
                        'line_discount' => '0',
                        'subtotal' => '335000',
                    ],
                    [
                        'raw_item_text' => 'Telur Ayam Negeri',
                        'qty' => '10',
                        'raw_unit' => 'kg',
                        'unit_buy_price' => '26500',
                        'line_discount' => '0',
                        'subtotal' => '265000',
                    ],
                    [
                        'raw_item_text' => 'Kopi Kapal Api Mix Rtg',
                        'qty' => '3',
                        'raw_unit' => 'rtg',
                        'unit_buy_price' => '14500',
                        'line_discount' => '0',
                        'subtotal' => '43500',
                    ],
                ],
            ];

            return [
                'engine' => 'demo-simulation',
                'archived_webp_path' => $storedRelativePath,
                'supplier_name' => $demoRaw['supplier_name'],
                'supplier_invoice_no' => $demoRaw['supplier_invoice_no'],
                'invoice_date' => $demoRaw['invoice_date'],
                'items' => $this->matchItemsLocally($demoRaw['items'], $supplierId, $products, $aliases),
                'raw_extraction' => $demoRaw,
            ];
        }

        $aiConfig = $this->resolveAiConfig($storeId);
        if ($aiConfig['api_key'] === '') {
            throw ValidationException::withMessages([
                'photo' => 'API Key Vision AI belum dikonfigurasi di Pengaturan Super Admin (atau aktifkan Mode Simulasi Demo untuk uji coba lokal).',
            ]);
        }

        // 2. Primary Path: Rust Sidecar (:8081) — WebP contrast boost + Vision LLM + Rust Fuzzy Matcher
        $catalogPayload = $products->map(fn (Product $p): array => [
            'id' => $p->id,
            'sku' => $p->sku,
            'name' => $p->name,
            'units' => $p->productUnits->map(fn ($pu): array => [
                'product_unit_id' => $pu->id,
                'unit_code' => (string) $pu->unit?->code,
                'is_base' => $pu->is_base,
                'conversion_factor' => (string) $pu->conversion_factor,
            ])->values()->all(),
        ])->values()->all();

        $aliasesPayload = $aliases->map(fn (ProductAlias $a): array => [
            'supplier_id' => $a->supplier_id,
            'alias_normalized' => $a->alias_normalized,
            'raw_unit_hint' => $a->raw_unit_hint,
            'product_id' => $a->product_id,
            'product_unit_id' => $a->product_unit_id,
            'usage_count' => $a->usage_count,
        ])->values()->all();

        $rustResult = $this->rustEngine->processReceiptOcr([
            'file_path' => $storedRelativePath,
            'provider' => $aiConfig['provider'],
            'model' => $aiConfig['model'],
            'api_key' => $aiConfig['api_key'],
            'supplier_id' => $supplierId,
            'custom_prompt' => $aiConfig['custom_prompt'],
            'catalog' => $catalogPayload,
            'aliases' => $aliasesPayload,
        ]);

        if ($rustResult !== null) {
            return [
                ...$rustResult,
                'raw_extraction' => $rustResult,
            ];
        }

        // 3. Fallback Path: Direct Vision LLM from Laravel when Rust sidecar is offline locally
        $rawAi = $aiConfig['provider'] === 'openai'
            ? $this->callOpenAiDirectly($storedRelativePath, $aiConfig)
            : $this->callGeminiDirectly($storedRelativePath, $aiConfig);
        $storeTimezone = Store::query()->where('id', $storeId)->value('timezone') ?? 'Asia/Jakarta';

        return [
            'engine' => 'laravel-vision-fallback',
            'archived_webp_path' => $storedRelativePath,
            'supplier_name' => $rawAi['supplier_name'] ?? null,
            'supplier_invoice_no' => $rawAi['supplier_invoice_no'] ?? null,
            'invoice_date' => $rawAi['invoice_date'] ?? now($storeTimezone)->toDateString(),
            'items' => $this->matchItemsLocally($rawAi['items'] ?? [], $supplierId, $products, $aliases),
            'raw_extraction' => $rawAi,
        ];
    }

    /**
     * @return array{provider: string, model: string, api_key: string, custom_prompt: string|null}
     */
    private function resolveAiConfig(int $storeId): array
    {
        $setting = StoreSetting::query()
            ->where('store_id', $storeId)
            ->where('namespace', 'ai_vision')
            ->first();

        $payload = is_array($setting?->payload) ? $setting->payload : [];
        $provider = (string) ($payload['provider'] ?? 'gemini');
        $rawModel = (string) ($payload['model'] ?? '');
        $retiredGemini = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-1.5-flash'];
        if ($provider === 'gemini' && ($rawModel === '' || in_array($rawModel, $retiredGemini, true))) {
            $model = 'gemini-3.5-flash-lite';
        } elseif ($rawModel === '') {
            $model = $provider === 'openai' ? 'gpt-4o-mini' : 'gemini-3.5-flash-lite';
        } else {
            $model = $rawModel;
        }
        $customPrompt = isset($payload['custom_prompt']) ? (string) $payload['custom_prompt'] : null;

        $decryptedKey = '';
        if (! empty($payload['api_key_encrypted'])) {
            try {
                $decryptedKey = Crypt::decryptString((string) $payload['api_key_encrypted']);
            } catch (DecryptException) {
                $decryptedKey = '';
            }
        }

        if ($decryptedKey === '') {
            $decryptedKey = (string) env('GEMINI_API_KEY', '');
        }

        return [
            'provider' => $provider,
            'model' => $model,
            'api_key' => trim($decryptedKey),
            'custom_prompt' => $customPrompt,
        ];
    }

    /**
     * @param  array<int, array<string, mixed>>  $rawItems
     * @param  Collection<int, Product>  $products
     * @param  Collection<int, ProductAlias>  $aliases
     * @return array<int, array<string, mixed>>
     */
    private function matchItemsLocally(
        array $rawItems,
        ?int $supplierId,
        Collection $products,
        Collection $aliases,
    ): array {
        $results = [];

        foreach ($rawItems as $raw) {
            $rawText = trim((string) ($raw['raw_item_text'] ?? ''));
            $rawUnit = isset($raw['raw_unit']) ? trim((string) $raw['raw_unit']) : null;
            $normalized = ProductAlias::normalize($rawText);
            $unitHint = $this->normalizeUnitHint($rawUnit);

            // Step 1: Exact Alias Match (prefer supplier-specific then store-global)
            $aliasMatch = $aliases
                ->filter(fn (ProductAlias $a): bool => $a->alias_normalized === $normalized
                    && ($a->supplier_id === $supplierId || $a->supplier_id === null))
                ->sortByDesc(fn (ProductAlias $a): int => ($a->supplier_id === $supplierId ? 100000 : 0) + $a->usage_count)
                ->first();

            $matchedProduct = null;
            $matchedUnit = null;
            $confidence = 0.0;
            $matchStatus = 'new_product';
            $topCandidates = [];

            if ($aliasMatch) {
                $matchedProduct = $products->firstWhere('id', $aliasMatch->product_id);
                if ($matchedProduct) {
                    $matchedUnit = $matchedProduct->productUnits->firstWhere('id', $aliasMatch->product_unit_id)
                        ?? $this->pickBestUnit($matchedProduct, $unitHint);
                    $confidence = 1.0;
                    $matchStatus = 'exact_alias';
                    $topCandidates = [[
                        'product_id' => $matchedProduct->id,
                        'product_name' => $matchedProduct->name,
                        'sku' => $matchedProduct->sku,
                        'score' => 1.0,
                    ]];
                }
            }

            // Step 2: Fuzzy similarity
            if (! $matchedProduct) {
                $scored = $products->map(function (Product $p) use ($normalized): array {
                    $score = $this->computeSimilarity($normalized, ProductAlias::normalize($p->name));

                    return ['product' => $p, 'score' => round($score, 4)];
                })->sortByDesc('score')->values();

                $topCandidates = $scored
                    ->take(3)
                    ->filter(fn (array $s): bool => $s['score'] >= 0.35)
                    ->map(fn (array $s): array => [
                        'product_id' => $s['product']->id,
                        'product_name' => $s['product']->name,
                        'sku' => $s['product']->sku,
                        'score' => $s['score'],
                    ])
                    ->values()
                    ->all();

                $best = $scored->first();
                if ($best && $best['score'] >= 0.50) {
                    /** @var Product $bestProd */
                    $bestProd = $best['product'];
                    $matchedProduct = $bestProd;
                    $matchedUnit = $this->pickBestUnit($bestProd, $unitHint);
                    $confidence = $best['score'];
                    $matchStatus = $best['score'] >= 0.90 ? 'high_confidence' : 'needs_review';
                } elseif ($best) {
                    $confidence = $best['score'];
                }
            }

            $rawQtyVal = $raw['qty'] ?? null;
            $parsedQty = is_numeric($rawQtyVal) && (float) $rawQtyVal > 0 ? (float) $rawQtyVal : 0.0;
            $qty = $parsedQty > 0 ? (string) $rawQtyVal : '0';

            if ($parsedQty <= 0) {
                $confidence = min($confidence, 0.45);
                if ($matchStatus !== 'new_product') {
                    $matchStatus = 'needs_review';
                }
            }

            $buyPrice = is_numeric($raw['unit_buy_price'] ?? null) && (float) $raw['unit_buy_price'] >= 0
                ? (string) $raw['unit_buy_price']
                : '0';
            $discount = is_numeric($raw['line_discount'] ?? null) && (float) $raw['line_discount'] >= 0
                ? (string) $raw['line_discount']
                : '0';
            $subtotal = $parsedQty > 0
                ? (string) ($raw['subtotal'] ?? max(0.0, ($parsedQty * (float) $buyPrice) - (float) $discount))
                : '0';

            $results[] = [
                'raw_ocr_text' => $rawText,
                'qty_input' => $qty,
                'raw_unit' => $rawUnit,
                'unit_buy_price' => $buyPrice,
                'line_discount' => $discount,
                'subtotal' => $subtotal,
                'matched_product_id' => $matchedProduct?->id,
                'matched_product_name' => $matchedProduct?->name,
                'matched_product_unit_id' => $matchedUnit?->id,
                'matched_unit_code' => $matchedUnit?->unit?->code ?? $unitHint,
                'confidence_score' => $confidence,
                'match_status' => $matchStatus,
                'top_candidates' => $topCandidates,
            ];
        }

        return $results;
    }

    private function normalizeUnitHint(?string $raw): ?string
    {
        if ($raw === null || trim($raw) === '') {
            return null;
        }

        return match (strtolower(trim($raw))) {
            'ds', 'dus', 'krt', 'karton', 'ctn', 'box' => 'dus',
            'pk', 'pak', 'pack', 'bal', 'ball', 'slop' => 'pack',
            'rtg', 'renteng' => 'rtg',
            'kg', 'kilo', 'kilogram' => 'kg',
            'ons' => 'ons',
            'gr', 'gram', 'g' => 'gr',
            'ltr', 'liter', 'l' => 'ltr',
            'pcs', 'pc', 'bks', 'bungkus', 'btl', 'botol', 'biji', 'bh' => 'pcs',
            default => strtolower(trim($raw)),
        };
    }

    private function pickBestUnit(Product $product, ?string $unitHint): mixed
    {
        if ($unitHint !== null) {
            $exact = $product->productUnits->first(
                fn ($pu): bool => strtolower((string) $pu->unit?->code) === $unitHint
            );
            if ($exact) {
                return $exact;
            }
        }

        return $product->productUnits->firstWhere('is_base', true) ?? $product->productUnits->first();
    }

    private function computeSimilarity(string $query, string $target): float
    {
        if ($query === '' || $target === '') {
            return 0.0;
        }
        if ($query === $target) {
            return 1.0;
        }

        similar_text($query, $target, $pct);
        $charSim = $pct / 100.0;

        $qTokens = array_unique(explode(' ', $query));
        $tTokens = array_unique(explode(' ', $target));
        $intersect = count(array_intersect($qTokens, $tTokens));
        $union = max(1, count(array_unique(array_merge($qTokens, $tTokens))));
        $jaccard = $intersect / $union;

        $bonus = (str_contains($target, $query) || str_contains($query, $target)) ? 0.14 : 0.0;

        return min(0.99, ($charSim * 0.55) + ($jaccard * 0.45) + $bonus);
    }

    /**
     * @param  array{provider: string, model: string, api_key: string, custom_prompt: string|null}  $aiConfig
     * @return array<string, mixed>
     */
    private function callGeminiDirectly(string $storedRelativePath, array $aiConfig): array
    {
        $absPath = Storage::disk('local')->path($storedRelativePath);
        $mime = mime_content_type($absPath) ?: 'image/jpeg';
        $b64 = base64_encode((string) file_get_contents($absPath));

        $prompt = 'Ekstrak seluruh baris barang dari nota belanja supplier ini ke JSON valid tanpa markdown: '
            .'{"supplier_name": string|null, "supplier_invoice_no": string|null, "invoice_date": "YYYY-MM-DD"|null, '
            .'"items": [{"raw_item_text": string, "qty": number, "raw_unit": string|null, "unit_buy_price": number, "line_discount": number, "subtotal": number}]}';

        if (! empty($aiConfig['custom_prompt'])) {
            $prompt .= "\nInstruksi tambahan toko: ".trim($aiConfig['custom_prompt']);
        }

        $model = $aiConfig['model'] ?: 'gemini-3.5-flash-lite';
        $reqPayload = [
            'contents' => [[
                'parts' => [
                    ['text' => $prompt],
                    ['inline_data' => ['mime_type' => $mime, 'data' => $b64]],
                ],
            ]],
            'generationConfig' => ['responseMimeType' => 'application/json'],
        ];

        $res = Http::timeout(40)
            ->withHeaders(['x-goog-api-key' => $aiConfig['api_key']])
            ->post("https://generativelanguage.googleapis.com/v1beta/models/{$model}:generateContent", $reqPayload);

        if ($res->status() === 404 && $model !== 'gemini-3.5-flash-lite') {
            $res = Http::timeout(40)
                ->withHeaders(['x-goog-api-key' => $aiConfig['api_key']])
                ->post('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent', $reqPayload);
        }

        if (! $res->successful()) {
            $errMsg = (string) data_get($res->json(), 'error.message', '');
            throw ValidationException::withMessages([
                'photo' => sprintf(
                    'Vision AI mengembalikan error HTTP %d%s',
                    $res->status(),
                    $errMsg !== '' ? ": {$errMsg}" : '. Periksa API Key & nama model di Pengaturan.',
                ),
            ]);
        }

        $text = (string) data_get($res->json(), 'candidates.0.content.parts.0.text', '{}');
        $decoded = json_decode(trim($text), true);

        return is_array($decoded) ? $decoded : ['items' => []];
    }

    /**
     * @param  array{provider: string, model: string, api_key: string, custom_prompt: string|null}  $aiConfig
     * @return array<string, mixed>
     */
    private function callOpenAiDirectly(string $storedRelativePath, array $aiConfig): array
    {
        $absPath = Storage::disk('local')->path($storedRelativePath);
        $mime = mime_content_type($absPath) ?: 'image/jpeg';
        $b64 = base64_encode((string) file_get_contents($absPath));

        $prompt = 'Ekstrak seluruh baris barang dari nota belanja supplier ini ke JSON valid tanpa markdown: '
            .'{"supplier_name": string|null, "supplier_invoice_no": string|null, "invoice_date": "YYYY-MM-DD"|null, '
            .'"items": [{"raw_item_text": string, "qty": number, "raw_unit": string|null, "unit_buy_price": number, "line_discount": number, "subtotal": number}]}';

        if (! empty($aiConfig['custom_prompt'])) {
            $prompt .= "\nInstruksi tambahan toko: ".trim($aiConfig['custom_prompt']);
        }

        $model = $aiConfig['model'] ?: 'gpt-4o-mini';
        $res = Http::timeout(40)
            ->withToken($aiConfig['api_key'])
            ->post('https://api.openai.com/v1/chat/completions', [
                'model' => $model,
                'response_format' => ['type' => 'json_object'],
                'messages' => [[
                    'role' => 'user',
                    'content' => [
                        ['type' => 'text', 'text' => $prompt],
                        ['type' => 'image_url', 'image_url' => ['url' => "data:{$mime};base64,{$b64}"]],
                    ],
                ]],
            ]);

        if (! $res->successful()) {
            $errMsg = (string) data_get($res->json(), 'error.message', '');
            throw ValidationException::withMessages([
                'photo' => sprintf(
                    'OpenAI Vision mengembalikan error HTTP %d%s',
                    $res->status(),
                    $errMsg !== '' ? ": {$errMsg}" : '. Periksa API Key & nama model di Pengaturan.',
                ),
            ]);
        }

        $text = (string) data_get($res->json(), 'choices.0.message.content', '{}');
        $decoded = json_decode(trim($text), true);

        return is_array($decoded) ? $decoded : ['items' => []];
    }
}
