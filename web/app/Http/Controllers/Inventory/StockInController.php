<?php

namespace App\Http\Controllers\Inventory;

use App\Actions\Inventory\CommitStockReceiptAction;
use App\Http\Controllers\Controller;
use App\Http\Resources\ProductResource;
use App\Http\Resources\StockReceiptResource;
use App\Models\AuditLog;
use App\Models\Category;
use App\Models\Product;
use App\Models\ProductAlias;
use App\Models\ProductUnit;
use App\Models\StockMovement;
use App\Models\StockReceipt;
use App\Models\StoreSetting;
use App\Models\Supplier;
use App\Models\Unit;
use App\Models\User;
use App\Services\LocalExcelFallbackParser;
use App\Services\ReceiptVisionService;
use App\Services\RustEngineClient;
use App\Services\SimpleXlsxWriter;
use App\Support\Barcode;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

class StockInController extends Controller
{
    public function index(
        Request $request,
        RustEngineClient $rustEngine,
        ReceiptVisionService $visionService,
    ): Response {
        /** @var User $user */
        $user = $request->user();
        $canViewCost = $user->canViewHistoricalCost();

        $products = Product::query()
            ->with(['category', 'baseUnit', 'productUnits.unit'])
            ->where('is_active', true)
            ->orderByDesc('is_pinned_pos')
            ->orderBy('name')
            ->get();

        $recentReceipts = StockReceipt::query()
            ->with(['supplier', 'creator', 'items.product', 'items.productUnit.unit'])
            ->orderByDesc('committed_at')
            ->orderByDesc('id')
            ->limit(15)
            ->get();

        $recentMovements = StockMovement::query()
            ->with(['product.baseUnit', 'creator'])
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->limit(25)
            ->get()
            ->map(function (StockMovement $m) use ($canViewCost, $user): array {
                $tz = $user->store?->timezone ?? 'Asia/Jakarta';
                $tzAbbr = match ($tz) {
                    'Asia/Makassar' => 'WITA',
                    'Asia/Jayapura' => 'WIT',
                    default => 'WIB',
                };
                $row = [
                    'id' => $m->id,
                    'product_name' => $m->product?->name,
                    'unit_code' => $m->product?->baseUnit?->code,
                    'movement_type' => $m->movement_type,
                    'qty_change' => (string) $m->qty_change,
                    'balance_before' => (string) $m->balance_before,
                    'balance_after' => (string) $m->balance_after,
                    'notes' => $m->notes,
                    'creator_name' => $m->creator?->name,
                    'created_at' => $m->created_at?->toIso8601String(),
                    'created_at_wib' => $m->created_at?->copy()->setTimezone($tz)->format('d/m/Y H:i')." {$tzAbbr}",
                ];

                if ($canViewCost) {
                    $row['unit_cost'] = (string) $m->unit_cost;
                }

                return $row;
            });

        return Inertia::render('Inventory/StockIn', [
            'products' => ProductResource::collection($products)->resolve($request),
            'inactiveBarcodes' => Barcode::inactiveBarcodesForStore($user->store_id),
            'categories' => Category::query()->orderBy('sort_order')->orderBy('name')->get(['id', 'name']),
            'suppliers' => Supplier::query()
                ->orderBy('name')
                ->get(['id', 'name', 'pic_name', 'products_supplied', 'phone', 'address', 'notes']),
            'units' => Unit::query()->orderBy('code')->get(['id', 'code', 'name', 'allow_decimal']),
            'recentReceipts' => StockReceiptResource::collection($recentReceipts)->resolve($request),
            'recentMovements' => $recentMovements,
            'rustHealth' => $rustEngine->health(),
            'aiConfig' => $visionService->publicConfigSummary($user->store_id),
            'aliasesCount' => ProductAlias::query()->count(),
        ]);
    }

    public function store(Request $request, CommitStockReceiptAction $action): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        $storeId = $user->store_id;

        $validated = $request->validate([
            'source_type' => ['required', 'string', 'in:manual,excel,ai_receipt'],
            'supplier_id' => ['nullable', 'integer', Rule::exists('suppliers', 'id')->where('store_id', $storeId)],
            'supplier_invoice_no' => ['nullable', 'string', 'max:100'],
            'invoice_date' => ['required', 'date'],
            'arrived_date' => ['nullable', 'date'],
            'payment_method' => ['nullable', 'string', 'in:cash,credit'],
            'due_date' => ['nullable', 'date', 'required_if:payment_method,credit'],
            'notes' => ['nullable', 'string', 'max:1000'],
            'source_file_path' => ['nullable', 'string', 'max:255'],
            'ai_raw_extraction' => ['nullable', 'array'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.product_id' => ['required', 'integer', Rule::exists('products', 'id')->where('store_id', $storeId)],
            'items.*.product_unit_id' => ['required', 'integer', Rule::exists('product_units', 'id')->where('store_id', $storeId)],
            'items.*.raw_ocr_text' => ['nullable', 'string', 'max:255'],
            'items.*.raw_unit_hint' => ['nullable', 'string', 'max:30'],
            'items.*.ai_confidence' => ['nullable', 'numeric', 'min:0', 'max:1'],
            'items.*.qty_input' => ['required', 'numeric', 'gt:0'],
            'items.*.conversion_factor' => ['required', 'numeric', 'gt:0'],
            'items.*.save_conversion_as_default' => ['boolean'],
            'items.*.unit_buy_price' => ['required', 'numeric', 'min:0'],
            'items.*.line_discount' => ['nullable', 'numeric', 'min:0'],
            'items.*.confirmed_base_sell_price' => ['required', 'numeric', 'min:0'],
            'items.*.unit_sell_price_updates' => ['nullable', 'array'],
            'items.*.unit_sell_price_updates.*.product_unit_id' => ['required_with:items.*.unit_sell_price_updates', 'integer'],
            'items.*.unit_sell_price_updates.*.new' => ['required_with:items.*.unit_sell_price_updates', 'numeric', 'min:0'],
        ]);

        $receipt = $action->execute($user, $validated, $request->ip());

        return redirect()
            ->route('stock-in')
            ->with('success', "Stok masuk {$receipt->receipt_number} ({$receipt->items->count()} item) berhasil disimpan & harga jual aktif di kasir.");
    }

    public function previewExcel(
        Request $request,
        RustEngineClient $rustEngine,
        LocalExcelFallbackParser $fallbackParser,
    ): JsonResponse {
        $request->validate([
            'file' => ['required', 'file', 'mimes:xlsx,xls,csv,txt', 'max:10240'],
            'column_mapping' => ['nullable', 'string'],
        ]);

        /** @var array<string, string> $columnMapping */
        $columnMapping = [];
        if ($request->filled('column_mapping')) {
            $decoded = json_decode((string) $request->input('column_mapping'), true);
            if (is_array($decoded)) {
                $columnMapping = array_map('strval', $decoded);
            }
        }

        $storedRelativePath = $request->file('file')?->store('imports', 'local');
        if (! $storedRelativePath) {
            return response()->json(['message' => 'Gagal menyimpan file upload.'], 422);
        }

        $validUnitCodes = Unit::query()->pluck('code')->all();

        $parsed = $rustEngine->parseExcel($storedRelativePath, $columnMapping, $validUnitCodes);
        if ($parsed === null) {
            $absolutePath = Storage::disk('local')->path($storedRelativePath);
            $parsed = $fallbackParser->parse($absolutePath, $columnMapping, $validUnitCodes);
        }

        // Match parsed rows against store products, learned aliases, & product_units (strict, no loose str_contains!)
        $products = Product::query()
            ->with(['baseUnit', 'productUnits.unit'])
            ->where('is_active', true)
            ->get();

        $aliases = ProductAlias::query()
            ->get()
            ->keyBy('alias_normalized');

        $matchRow = function (array $row) use ($products, $aliases): array {
            $rawSkuOrBarcode = trim((string) ($row['sku_or_barcode'] ?? ''));
            $skuLower = strtolower($rawSkuOrBarcode);
            $normalizedBarcode = Barcode::normalize($rawSkuOrBarcode);
            $rawName = trim((string) ($row['product_name'] ?? ''));
            $normalizedNeedle = ProductAlias::normalize($rawName);
            $unitCode = strtolower(trim((string) ($row['unit_code'] ?? 'pcs')));

            $matchedProduct = null;
            $matchedUnit = null;
            $barcodeMatchedUnit = null;

            // 1. Exact SKU or Normalized Barcode match (preserving exact unit matched by barcode!)
            if ($rawSkuOrBarcode !== '') {
                foreach ($products as $p) {
                    if (strtolower($p->sku) === $skuLower) {
                        $matchedProduct = $p;
                        break;
                    }

                    $unitHit = $p->productUnits->first(function ($pu) use ($normalizedBarcode, $skuLower): bool {
                        if ($pu->barcode === null) {
                            return false;
                        }
                        $puNorm = Barcode::normalize($pu->barcode) ?? $pu->barcode;

                        return ($normalizedBarcode !== null && $puNorm === $normalizedBarcode)
                            || strtolower($pu->barcode) === $skuLower;
                    });

                    if ($unitHit !== null) {
                        $matchedProduct = $p;
                        $barcodeMatchedUnit = $unitHit;
                        break;
                    }
                }
            }

            // 2. Exact normalized product name match
            if (! $matchedProduct && $normalizedNeedle !== '') {
                $matchedProduct = $products->first(
                    fn (Product $p): bool => ProductAlias::normalize($p->name) === $normalizedNeedle
                );
            }

            // 3. Exact learned product_aliases match
            if (! $matchedProduct && $normalizedNeedle !== '' && $aliases->has($normalizedNeedle)) {
                $aliasHit = $aliases->get($normalizedNeedle);
                $matchedProduct = $products->firstWhere('id', $aliasHit->product_id);
            }

            // 4. High-precision similarity (>= 92% AND single unambiguous winner; never loose substring!)
            if (! $matchedProduct && $normalizedNeedle !== '' && strlen($normalizedNeedle) >= 5) {
                $candidates = [];
                foreach ($products as $candidateProd) {
                    $normTarget = ProductAlias::normalize($candidateProd->name);
                    similar_text($normalizedNeedle, $normTarget, $pct);
                    if ($pct >= 92.0) {
                        $candidates[] = ['product' => $candidateProd, 'pct' => $pct];
                    }
                }
                if (count($candidates) === 1) {
                    $matchedProduct = $candidates[0]['product'];
                }
            }

            if ($matchedProduct) {
                $matchedUnit = $barcodeMatchedUnit
                    ?? $matchedProduct->productUnits->first(
                        fn ($pu): bool => strtolower((string) $pu->unit?->code) === $unitCode
                    )
                    ?? $matchedProduct->productUnits->firstWhere('is_base', true);
            }

            return [
                ...$row,
                'matched_product_id' => $matchedProduct?->id,
                'matched_product_name' => $matchedProduct?->name,
                'matched_product_unit_id' => $matchedUnit?->id,
                'matched_conversion_factor' => $row['conversion_factor']
                    ?? ($matchedUnit ? (string) $matchedUnit->conversion_factor : '1'),
                'current_base_sell_price' => $matchedProduct
                    ? (string) ($matchedProduct->productUnits->firstWhere('is_base', true)?->sell_price ?? '0')
                    : '0',
            ];
        };

        $parsed['valid_rows'] = array_map($matchRow, $parsed['valid_rows'] ?? []);
        $parsed['warning_rows'] = array_map($matchRow, $parsed['warning_rows'] ?? []);
        $parsed['source_file_path'] = $storedRelativePath;

        return response()->json($parsed);
    }

    public function downloadExcelTemplate(SimpleXlsxWriter $xlsx): BinaryFileResponse
    {
        $headers = ['sku', 'nama_barang', 'satuan', 'isi_kemasan', 'qty', 'harga_beli', 'diskon'];

        $rows = [
            ['IDM-GRG-01', 'Indomie Goreng Original', 'dus', 40, 2, 120000, 0],
            ['BRS-RMS-01', 'Beras Ramos Super Curah', 'kg', 1, 25, 13400, 0],
            ['TLR-AYM-01', 'Telur Ayam Negeri', 'kg', 1, 10, 26500, 0],
        ];

        return $xlsx->download(
            'mycasier-template-stok-masuk.xlsx',
            'Template Stok Masuk',
            $headers,
            $rows,
        );
    }

    public function extractAiReceipt(
        Request $request,
        ReceiptVisionService $visionService,
    ): JsonResponse {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'photo' => ['required', 'image', 'mimes:jpg,jpeg,png,webp', 'max:12288'],
            'supplier_id' => ['nullable', 'integer', Rule::exists('suppliers', 'id')->where('store_id', $user->store_id)],
            'demo_mode' => ['nullable', 'boolean'],
        ]);

        $storedRelativePath = $request->file('photo')?->store('receipts', 'local');
        if (! $storedRelativePath) {
            return response()->json(['message' => 'Gagal menyimpan foto nota.'], 422);
        }

        $result = $visionService->extract(
            storeId: $user->store_id,
            storedRelativePath: $storedRelativePath,
            supplierId: isset($validated['supplier_id']) ? (int) $validated['supplier_id'] : null,
            demoMode: (bool) ($validated['demo_mode'] ?? false),
        );

        $imagePath = (string) ($result['archived_webp_path'] ?? $storedRelativePath);
        [$folder, $filename] = explode('/', str_replace('\\', '/', $imagePath), 2) + ['receipts', basename($imagePath)];

        return response()->json([
            ...$result,
            'image_url' => route('stock-in.receipt-image', ['folder' => $folder, 'filename' => $filename]),
        ]);
    }

    public function quickCreateProduct(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $storeId = $user->store_id;

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:200'],
            'sku' => ['nullable', 'string', 'max:60', Rule::unique('products', 'sku')->where('store_id', $storeId)],
            'barcode' => ['nullable', 'string', 'max:80'],
            'packaging_barcode' => ['nullable', 'string', 'max:80'],
            'release_inactive_conflict' => ['nullable', 'boolean'],
            'category_id' => ['nullable', 'integer', Rule::exists('categories', 'id')->where('store_id', $storeId)],
            'base_unit_id' => ['required', 'integer', Rule::exists('units', 'id')->where('store_id', $storeId)],
            'base_sell_price' => ['required', 'numeric', 'min:0'],
            'packaging_unit_id' => ['nullable', 'integer', Rule::exists('units', 'id')->where('store_id', $storeId)],
            'packaging_conversion' => ['nullable', 'numeric', 'gt:0'],
            'packaging_sell_price' => ['nullable', 'numeric', 'min:0'],
        ]);

        $baseBarcode = Barcode::normalize($validated['barcode'] ?? null);
        $packBarcode = Barcode::normalize($validated['packaging_barcode'] ?? null);
        if ($baseBarcode !== null && $packBarcode !== null && $baseBarcode === $packBarcode) {
            throw ValidationException::withMessages([
                'packaging_barcode' => 'Barcode satuan kemasan tidak boleh sama dengan barcode satuan dasar.',
            ]);
        }

        $product = DB::transaction(function () use ($validated, $baseBarcode, $packBarcode, $user, $storeId, $request): Product {
            foreach (array_filter([$baseBarcode, $packBarcode]) as $candidateBarcode) {
                $conflict = ProductUnit::query()
                    ->with(['product', 'unit'])
                    ->where('store_id', $storeId)
                    ->where('barcode', $candidateBarcode)
                    ->lockForUpdate()
                    ->first();

                if ($conflict !== null) {
                    if ($conflict->product?->is_active) {
                        $ownerName = $conflict->product->name;
                        $ownerUnit = $conflict->unit?->name ?? $conflict->unit?->code ?? 'Satuan';
                        throw ValidationException::withMessages([
                            'barcode' => "Barcode ini sudah dipakai oleh {$ownerName} ({$ownerUnit}).",
                        ]);
                    }
                    $conflict->update(['barcode' => null]);
                }
            }

            $sku = ! empty($validated['sku'])
                ? strtoupper(trim((string) $validated['sku']))
                : 'PRD-'.strtoupper(Str::random(6));

            $product = Product::query()->create([
                'store_id' => $storeId,
                'category_id' => $validated['category_id'] ?? null,
                'base_unit_id' => (int) $validated['base_unit_id'],
                'sku' => $sku,
                'name' => trim((string) $validated['name']),
                'stock_qty' => '0.0000',
                'min_stock_qty' => '5.0000',
                'avg_cost' => '0.0000',
                'last_buy_cost' => '0.0000',
                'is_pinned_pos' => false,
                'allow_negative_stock' => false,
                'is_active' => true,
            ]);

            ProductUnit::query()->create([
                'store_id' => $storeId,
                'product_id' => $product->id,
                'unit_id' => (int) $validated['base_unit_id'],
                'is_base' => true,
                'conversion_factor' => '1.0000',
                'barcode' => $baseBarcode,
                'sell_price' => (string) $validated['base_sell_price'],
                'is_default_pos_unit' => true,
            ]);

            if (
                ! empty($validated['packaging_unit_id'])
                && (int) $validated['packaging_unit_id'] !== (int) $validated['base_unit_id']
                && ! empty($validated['packaging_conversion'])
            ) {
                ProductUnit::query()->create([
                    'store_id' => $storeId,
                    'product_id' => $product->id,
                    'unit_id' => (int) $validated['packaging_unit_id'],
                    'is_base' => false,
                    'conversion_factor' => (string) $validated['packaging_conversion'],
                    'barcode' => $packBarcode,
                    'sell_price' => (string) ($validated['packaging_sell_price'] ?? 0),
                    'is_default_pos_unit' => false,
                ]);
            }

            AuditLog::record(
                storeId: $storeId,
                eventType: 'product.quick_created_from_ai',
                actorId: $user->id,
                auditableType: Product::class,
                auditableId: $product->id,
                newValues: ['sku' => $product->sku, 'name' => $product->name],
                ipAddress: $request->ip(),
            );

            return $product->load(['category', 'baseUnit', 'productUnits.unit']);
        });

        return response()->json([
            'product' => (new ProductResource($product))->resolve($request),
        ], 201);
    }

    /**
     * Auto-create multiple missing catalog products in 1 click from Stock-In (Manual, Excel, or AI Nota).
     */
    public function quickCreateProductsBatch(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $storeId = $user->store_id;

        $validated = $request->validate([
            'items' => ['required', 'array', 'min:1', 'max:100'],
            'items.*.name' => ['required', 'string', 'max:200'],
            'items.*.sku' => ['nullable', 'string', 'max:60'],
            'items.*.barcode' => ['nullable', 'string', 'max:80'],
            'items.*.unit_code' => ['nullable', 'string', 'max:20'],
            'items.*.conversion_factor' => ['nullable', 'numeric', 'gt:0'],
            'items.*.unit_buy_price' => ['nullable', 'numeric', 'min:0'],
            'items.*.base_sell_price' => ['nullable', 'numeric', 'min:0'],
        ]);

        $roundingStep = (int) ((StoreSetting::query()
            ->where('store_id', $storeId)
            ->where('namespace', 'inventory_rules')
            ->value('payload')['sell_price_rounding_step'] ?? 500) ?: 500);

        $unitsByCode = Unit::query()
            ->where('store_id', $storeId)
            ->get()
            ->keyBy(fn (Unit $u): string => strtolower($u->code));

        $pcsUnit = $unitsByCode->get('pcs') ?? $unitsByCode->first();

        $createdProducts = DB::transaction(function () use ($validated, $user, $storeId, $unitsByCode, $pcsUnit, $roundingStep, $request): array {
            $results = [];

            foreach ($validated['items'] as $item) {
                $cleanName = trim((string) $item['name']);
                if ($cleanName === '') {
                    continue;
                }

                // Reuse existing product if exact name or SKU already exists in store
                $rawSku = ! empty($item['sku']) ? strtoupper(trim((string) $item['sku'])) : '';
                $existing = Product::query()
                    ->where('store_id', $storeId)
                    ->where(function ($q) use ($cleanName, $rawSku): void {
                        $q->whereRaw('LOWER(name) = ?', [strtolower($cleanName)]);
                        if ($rawSku !== '') {
                            $q->orWhereRaw('LOWER(sku) = ?', [strtolower($rawSku)]);
                        }
                    })
                    ->with(['category', 'baseUnit', 'productUnits.unit'])
                    ->first();

                if ($existing) {
                    $results[] = $existing;

                    continue;
                }

                $sku = $rawSku !== '' ? $rawSku : 'PRD-'.strtoupper(Str::random(6));
                while (Product::query()->where('store_id', $storeId)->where('sku', $sku)->exists()) {
                    $sku = 'PRD-'.strtoupper(Str::random(6));
                }

                $unitCode = strtolower(trim((string) ($item['unit_code'] ?? 'pcs')));
                $conv = max(0.0001, (float) ($item['conversion_factor'] ?? 1));
                $matchedUnitModel = $unitsByCode->get($unitCode);

                // Determine base unit vs packaging unit
                $isBaseDirect = $conv <= 1.0001 && $matchedUnitModel !== null
                    && in_array($unitCode, ['pcs', 'kg', 'gr', 'ons', 'ltr'], true);

                $baseUnitModel = $isBaseDirect
                    ? $matchedUnitModel
                    : ($pcsUnit ?? $matchedUnitModel);

                $unitBuy = max(0.0, (float) ($item['unit_buy_price'] ?? 0));
                $estBaseCost = $conv > 0 ? ($unitBuy / $conv) : $unitBuy;

                if (isset($item['base_sell_price']) && (float) $item['base_sell_price'] > 0) {
                    $baseSell = (float) $item['base_sell_price'];
                } elseif ($estBaseCost > 0) {
                    $baseSell = ceil(($estBaseCost / 0.88) / $roundingStep) * $roundingStep;
                } else {
                    $baseSell = 0.0;
                }

                $product = Product::query()->create([
                    'store_id' => $storeId,
                    'category_id' => null,
                    'base_unit_id' => $baseUnitModel->id,
                    'sku' => $sku,
                    'name' => $cleanName,
                    'stock_qty' => '0.0000',
                    'min_stock_qty' => '5.0000',
                    'avg_cost' => '0.0000',
                    'last_buy_cost' => '0.0000',
                    'is_pinned_pos' => false,
                    'allow_negative_stock' => false,
                    'is_active' => true,
                ]);

                $itemBarcode = Barcode::normalize($item['barcode'] ?? null);
                if ($itemBarcode !== null) {
                    $existingBarcodeUnit = ProductUnit::query()
                        ->with('product')
                        ->where('store_id', $storeId)
                        ->where('barcode', $itemBarcode)
                        ->lockForUpdate()
                        ->first();

                    if ($existingBarcodeUnit !== null) {
                        if ($existingBarcodeUnit->product?->is_active) {
                            $itemBarcode = null;
                        } else {
                            $existingBarcodeUnit->update(['barcode' => null]);
                        }
                    }
                }

                $hasSeparatePack = ! $isBaseDirect
                    && $matchedUnitModel !== null
                    && $matchedUnitModel->id !== $baseUnitModel->id
                    && $conv > 1.0001;

                ProductUnit::query()->create([
                    'store_id' => $storeId,
                    'product_id' => $product->id,
                    'unit_id' => $baseUnitModel->id,
                    'is_base' => true,
                    'conversion_factor' => '1.0000',
                    'barcode' => $hasSeparatePack ? null : $itemBarcode,
                    'sell_price' => number_format($baseSell, 2, '.', ''),
                    'is_default_pos_unit' => true,
                ]);

                if ($hasSeparatePack) {
                    $packSell = $baseSell > 0
                        ? ceil(($baseSell * $conv * 0.96) / $roundingStep) * $roundingStep
                        : max(0.0, $unitBuy);

                    ProductUnit::query()->create([
                        'store_id' => $storeId,
                        'product_id' => $product->id,
                        'unit_id' => $matchedUnitModel->id,
                        'is_base' => false,
                        'conversion_factor' => number_format($conv, 4, '.', ''),
                        'barcode' => $itemBarcode,
                        'sell_price' => number_format($packSell, 2, '.', ''),
                        'is_default_pos_unit' => false,
                    ]);
                }

                AuditLog::record(
                    storeId: $storeId,
                    eventType: 'product.auto_created_from_stock_in',
                    actorId: $user->id,
                    auditableType: Product::class,
                    auditableId: $product->id,
                    newValues: ['sku' => $product->sku, 'name' => $product->name],
                    ipAddress: $request->ip(),
                );

                $results[] = $product->load(['category', 'baseUnit', 'productUnits.unit']);
            }

            return $results;
        });

        return response()->json([
            'products' => ProductResource::collection($createdProducts)->resolve($request),
        ], 201);
    }

    public function showReceiptImage(string $folder, string $filename): BinaryFileResponse
    {
        if (! in_array($folder, ['receipts', 'receipts-webp'], true)) {
            abort(404);
        }

        $safeName = basename($filename);
        $relative = "{$folder}/{$safeName}";

        if (! Storage::disk('local')->exists($relative)) {
            abort(404);
        }

        return response()->file(Storage::disk('local')->path($relative));
    }
}
