<?php

namespace App\Http\Controllers\Catalog;

use App\Actions\Auth\VerifyManagerPinAction;
use App\Http\Controllers\Controller;
use App\Http\Resources\ProductResource;
use App\Models\AuditLog;
use App\Models\Category;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\StoreSetting;
use App\Models\Supplier;
use App\Models\Unit;
use App\Models\User;
use App\Services\SimpleXlsxWriter;
use App\Support\Barcode;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

class ProductController extends Controller
{
    public function index(Request $request): Response
    {
        $search = trim((string) $request->string('search'));
        $normalizedSearchBarcode = Barcode::normalize($search);
        $categoryId = $request->integer('category_id') ?: null;
        $pinnedOnly = $request->boolean('pinned_only');

        $productsQuery = Product::query()
            ->with(['category', 'baseUnit', 'productUnits.unit'])
            ->when($search !== '', function ($query) use ($search, $normalizedSearchBarcode): void {
                $like = '%'.$search.'%';
                $query->where(function ($sub) use ($like, $normalizedSearchBarcode): void {
                    $sub->where('name', 'like', $like)
                        ->orWhere('sku', 'like', $like)
                        ->orWhereHas('productUnits', function ($pu) use ($like, $normalizedSearchBarcode): void {
                            $pu->where('barcode', 'like', $like);
                            if ($normalizedSearchBarcode !== null) {
                                $pu->orWhere('barcode', $normalizedSearchBarcode);
                            }
                        });
                });
            })
            ->when($categoryId !== null, fn ($query) => $query->where('category_id', $categoryId))
            ->when($pinnedOnly, fn ($query) => $query->where('is_pinned_pos', true))
            ->orderByDesc('is_pinned_pos')
            ->orderBy('name');

        $products = $productsQuery->get();
        /** @var User $user */
        $user = $request->user();

        return Inertia::render('Products/Index', [
            'products' => ProductResource::collection($products)->resolve($request),
            'inactiveBarcodes' => Barcode::inactiveBarcodesForStore($user->store_id),
            'categories' => Category::query()->orderBy('sort_order')->orderBy('name')->get(),
            'units' => Unit::query()->orderBy('code')->get(),
            'suppliers' => Supplier::query()->orderBy('name')->get(),
            'filters' => [
                'search' => $search,
                'category_id' => $categoryId,
                'pinned_only' => $pinnedOnly,
            ],
        ]);
    }

    public function store(Request $request): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        $validated = $this->validateProductPayload($request, $user);

        $product = DB::transaction(function () use ($validated, $user, $request): Product {
            $initialCost = $user->canViewHistoricalCost()
                ? ($validated['initial_buy_cost'] ?? '0.0000')
                : '0.0000';

            $product = Product::query()->create([
                'store_id' => $user->store_id,
                'category_id' => $validated['category_id'] ?? null,
                'base_unit_id' => $validated['base_unit_id'],
                'sku' => strtoupper(trim($validated['sku'])),
                'name' => trim($validated['name']),
                'min_stock_qty' => $validated['min_stock_qty'] ?? '0',
                'avg_cost' => '0.0000',
                'last_buy_cost' => $initialCost,
                'is_pinned_pos' => (bool) ($validated['is_pinned_pos'] ?? false),
                'allow_negative_stock' => (bool) ($validated['allow_negative_stock'] ?? false),
                'is_active' => (bool) ($validated['is_active'] ?? true),
            ]);

            $this->syncProductUnits($product, $validated['units'], $user->store_id);

            AuditLog::record(
                storeId: $user->store_id,
                eventType: 'product.created',
                actorId: $user->id,
                auditableType: Product::class,
                auditableId: $product->id,
                newValues: [
                    'sku' => $product->sku,
                    'name' => $product->name,
                    'units_count' => count($validated['units']),
                ],
                ipAddress: $request->ip(),
            );

            return $product;
        });

        return back()->with('success', "Produk \"{$product->name}\" berhasil ditambahkan.");
    }

    public function update(Request $request, Product $product): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        $validated = $this->validateProductPayload($request, $user, $product);

        DB::transaction(function () use ($product, $validated, $user, $request): void {
            $oldSnapshot = [
                'sku' => $product->sku,
                'name' => $product->name,
                'category_id' => $product->category_id,
                'is_pinned_pos' => $product->is_pinned_pos,
            ];

            $updateData = [
                'category_id' => $validated['category_id'] ?? null,
                'base_unit_id' => $validated['base_unit_id'],
                'sku' => strtoupper(trim($validated['sku'])),
                'name' => trim($validated['name']),
                'min_stock_qty' => $validated['min_stock_qty'] ?? '0',
                'is_pinned_pos' => (bool) ($validated['is_pinned_pos'] ?? false),
                'allow_negative_stock' => (bool) ($validated['allow_negative_stock'] ?? false),
                'is_active' => (bool) ($validated['is_active'] ?? true),
            ];

            if ($user->canViewHistoricalCost() && array_key_exists('initial_buy_cost', $validated) && $validated['initial_buy_cost'] !== null) {
                $updateData['last_buy_cost'] = $validated['initial_buy_cost'];
            }

            $product->update($updateData);
            $this->syncProductUnits($product, $validated['units'], $user->store_id);

            AuditLog::record(
                storeId: $user->store_id,
                eventType: 'product.updated',
                actorId: $user->id,
                auditableType: Product::class,
                auditableId: $product->id,
                oldValues: $oldSnapshot,
                newValues: [
                    'sku' => $product->sku,
                    'name' => $product->name,
                    'units_count' => count($validated['units']),
                ],
                ipAddress: $request->ip(),
            );
        });

        return back()->with('success', "Produk \"{$product->name}\" diperbarui.");
    }

    public function togglePin(Request $request, Product $product): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();

        $product->update(['is_pinned_pos' => ! $product->is_pinned_pos]);

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'product.pin_toggled',
            actorId: $user->id,
            auditableType: Product::class,
            auditableId: $product->id,
            newValues: ['is_pinned_pos' => $product->is_pinned_pos],
            ipAddress: $request->ip(),
        );

        return back()->with(
            'success',
            $product->is_pinned_pos
                ? "\"{$product->name}\" disematkan ke layar depan Kasir."
                : "\"{$product->name}\" dilepas dari tombol cepat Kasir."
        );
    }

    public function destroy(Request $request, Product $product): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        $name = $product->name;

        $product->update(['is_active' => false]);

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'product.deactivated',
            actorId: $user->id,
            auditableType: Product::class,
            auditableId: $product->id,
            oldValues: ['name' => $name],
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Produk \"{$name}\" dinonaktifkan.");
    }

    public function exportExcel(Request $request, SimpleXlsxWriter $xlsx): BinaryFileResponse
    {
        /** @var User $user */
        $user = $request->user();
        $canViewCost = $user->canViewHistoricalCost();

        $products = Product::query()
            ->with(['category', 'baseUnit', 'productUnits.unit'])
            ->orderBy('name')
            ->get();

        $headers = [
            'sku',
            'nama_barang',
            'kategori',
            'barcode',
            'satuan',
            'isi_kemasan',
            'stok_saat_ini',
            'harga_jual',
        ];

        if ($canViewCost) {
            $headers[] = 'hpp_rata_rata';
            $headers[] = 'harga_beli_terakhir';
        }

        $rows = [];
        foreach ($products as $p) {
            $basePu = $p->productUnits->firstWhere('is_base', true) ?? $p->productUnits->first();
            $row = [
                $p->sku,
                $p->name,
                $p->category?->name ?? '-',
                $basePu?->barcode ?? '',
                $p->baseUnit?->code ?? 'pcs',
                1,
                (float) $p->stock_qty,
                (float) ($basePu?->sell_price ?? 0),
            ];

            if ($canViewCost) {
                $row[] = (float) $p->avg_cost;
                $row[] = (float) $p->last_buy_cost;
            }

            $rows[] = $row;
        }

        $filename = sprintf('mycasier-katalog-produk-%s.xlsx', now($user->store?->timezone ?? 'Asia/Jakarta')->format('Ymd-His'));

        return $xlsx->download($filename, 'Katalog Produk', $headers, $rows);
    }

    /**
     * Link or overwrite a barcode onto an existing ProductUnit from POS or Stock-In.
     * Requires either 'products.manage' permission directly or a valid Manager PIN.
     */
    public function linkBarcode(
        Request $request,
        ProductUnit $productUnit,
        VerifyManagerPinAction $verifyPin,
    ): JsonResponse {
        /** @var User $user */
        $user = $request->user();
        $storeId = $user->store_id;

        if ((int) $productUnit->store_id !== (int) $storeId) {
            abort(404);
        }

        if (
            ! $user->hasPermission('products.manage')
            && ! $user->hasPermission('pos.access')
            && ! $user->hasPermission('inventory.stock_in')
        ) {
            abort(403);
        }

        $validated = $request->validate([
            'barcode' => ['required', 'string', 'max:80'],
            'manager_pin' => ['nullable', 'string', 'max:12'],
        ]);

        $approver = null;
        if (! $user->hasPermission('products.manage')) {
            $pin = trim((string) ($validated['manager_pin'] ?? ''));
            if ($pin === '') {
                return response()->json([
                    'message' => 'Izin pengelolaan produk diperlukan. Masukkan PIN Manajer untuk menautkan barcode.',
                    'requires_pin' => true,
                ], 403);
            }

            $approver = $verifyPin->execute($user, $pin, 'products.manage', $request->ip());
        }

        $normalized = Barcode::normalize($validated['barcode']);
        if ($normalized === null || strlen($normalized) > 80) {
            throw ValidationException::withMessages([
                'barcode' => 'Format barcode tidak valid atau kosong.',
            ]);
        }

        $releasedInactiveBarcode = null;

        $product = DB::transaction(function () use (
            $productUnit,
            $normalized,
            $storeId,
            $user,
            $approver,
            $request,
            &$releasedInactiveBarcode
        ): Product {
            /** @var ProductUnit $lockedTarget */
            $lockedTarget = ProductUnit::query()
                ->with(['product', 'unit'])
                ->where('store_id', $storeId)
                ->lockForUpdate()
                ->findOrFail($productUnit->id);

            $conflict = ProductUnit::query()
                ->with(['product', 'unit'])
                ->where('store_id', $storeId)
                ->where('barcode', $normalized)
                ->where('id', '!=', $lockedTarget->id)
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

                // Release barcode from deactivated product atomically and record in audit log
                $oldOwnerName = $conflict->product?->name ?? 'Produk Nonaktif';
                $conflict->update(['barcode' => null]);
                $releasedInactiveBarcode = $normalized;

                AuditLog::record(
                    storeId: $storeId,
                    eventType: 'product.barcode_released_from_inactive',
                    actorId: $user->id,
                    approverId: $approver?->id,
                    auditableType: Product::class,
                    auditableId: $conflict->product_id,
                    oldValues: [
                        'barcode' => $normalized,
                        'product_name' => $oldOwnerName,
                        'unit_code' => $conflict->unit?->code,
                    ],
                    newValues: ['barcode' => null],
                    ipAddress: $request->ip(),
                );
            }

            $oldBarcode = $lockedTarget->barcode;
            $lockedTarget->update(['barcode' => $normalized]);

            AuditLog::record(
                storeId: $storeId,
                eventType: 'product.barcode_linked',
                actorId: $user->id,
                approverId: $approver?->id,
                auditableType: Product::class,
                auditableId: $lockedTarget->product_id,
                oldValues: [
                    'product_unit_id' => $lockedTarget->id,
                    'unit_code' => $lockedTarget->unit?->code,
                    'barcode' => $oldBarcode,
                ],
                newValues: [
                    'product_unit_id' => $lockedTarget->id,
                    'unit_code' => $lockedTarget->unit?->code,
                    'barcode' => $normalized,
                ],
                ipAddress: $request->ip(),
            );

            /** @var Product $freshProduct */
            $freshProduct = Product::query()
                ->with(['category', 'baseUnit', 'productUnits.unit'])
                ->where('store_id', $storeId)
                ->findOrFail($lockedTarget->product_id);

            return $freshProduct;
        });

        return response()->json([
            'message' => "Barcode {$normalized} berhasil ditautkan ke {$product->name}.",
            'barcode' => $normalized,
            'released_inactive_barcode' => $releasedInactiveBarcode,
            'product' => (new ProductResource($product))->resolve($request),
        ]);
    }

    /**
     * Reactivate a deactivated product (e.g. when its old barcode is scanned at POS or Stock-In).
     */
    public function reactivate(
        Request $request,
        Product $product,
        VerifyManagerPinAction $verifyPin,
    ): JsonResponse {
        /** @var User $user */
        $user = $request->user();
        $storeId = $user->store_id;

        if ((int) $product->store_id !== (int) $storeId) {
            abort(404);
        }

        if (
            ! $user->hasPermission('products.manage')
            && ! $user->hasPermission('pos.access')
            && ! $user->hasPermission('inventory.stock_in')
        ) {
            abort(403);
        }

        $validated = $request->validate([
            'manager_pin' => ['nullable', 'string', 'max:12'],
        ]);

        $approver = null;
        if (! $user->hasPermission('products.manage')) {
            $pin = trim((string) ($validated['manager_pin'] ?? ''));
            if ($pin === '') {
                return response()->json([
                    'message' => 'Izin pengelolaan produk diperlukan. Masukkan PIN Manajer untuk mengaktifkan produk.',
                    'requires_pin' => true,
                ], 403);
            }

            $approver = $verifyPin->execute($user, $pin, 'products.manage', $request->ip());
        }

        $product->update(['is_active' => true]);

        AuditLog::record(
            storeId: $storeId,
            eventType: 'product.reactivated',
            actorId: $user->id,
            approverId: $approver?->id,
            auditableType: Product::class,
            auditableId: $product->id,
            oldValues: ['is_active' => false],
            newValues: ['is_active' => true, 'name' => $product->name],
            ipAddress: $request->ip(),
        );

        $product->load(['category', 'baseUnit', 'productUnits.unit']);

        return response()->json([
            'message' => "Produk \"{$product->name}\" berhasil diaktifkan kembali.",
            'product' => (new ProductResource($product))->resolve($request),
        ]);
    }

    /**
     * Generate next unique 13-digit internal EAN-13 barcode (prefix '20') per store.
     * Strictly disallowed for decimal/bulk units (Kg/Ons/Gr/Liter).
     */
    public function generateInternalBarcode(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $storeId = $user->store_id;

        if (! $user->hasPermission('products.manage') && ! $user->hasPermission('inventory.stock_in')) {
            abort(403, 'Anda tidak memiliki izin untuk membuat barcode internal.');
        }

        $validated = $request->validate([
            'unit_id' => [
                'required',
                'integer',
                Rule::exists('units', 'id')->where('store_id', $storeId),
            ],
            'exclude_barcodes' => ['nullable', 'array', 'max:50'],
            'exclude_barcodes.*' => ['nullable', 'string', 'max:80'],
        ]);

        /** @var Unit $unit */
        $unit = Unit::query()
            ->where('store_id', $storeId)
            ->findOrFail((int) $validated['unit_id']);

        if ($unit->allow_decimal) {
            throw ValidationException::withMessages([
                'unit_id' => "Satuan \"{$unit->name}\" ({$unit->code}) adalah barang curah/timbang. Pembuatan barcode internal (20...) khusus untuk satuan non-desimal (Pcs/Pack/Dus).",
            ]);
        }

        $excluded = collect($validated['exclude_barcodes'] ?? [])
            ->map(fn ($b) => Barcode::normalize(is_string($b) ? $b : null))
            ->filter()
            ->values()
            ->all();

        $generated = DB::transaction(function () use ($storeId, $user, $unit, $excluded, $request): array {
            $setting = StoreSetting::query()
                ->where('store_id', $storeId)
                ->where('namespace', 'barcode_rules')
                ->lockForUpdate()
                ->first();

            if ($setting === null) {
                $setting = StoreSetting::query()->create([
                    'store_id' => $storeId,
                    'namespace' => 'barcode_rules',
                    'payload' => ['internal_prefix' => '20', 'last_internal_seq' => 0],
                    'updated_by' => $user->id,
                ]);
            }

            $payload = (array) ($setting->payload ?? []);
            $seq = max(0, (int) ($payload['last_internal_seq'] ?? 0));
            $ean13 = '';

            do {
                $seq++;
                $ean13 = Barcode::buildInternalEan13($seq);
                $inUse = in_array($ean13, $excluded, true) || ProductUnit::query()
                    ->where('store_id', $storeId)
                    ->where('barcode', $ean13)
                    ->exists();
            } while ($inUse);

            $payload['internal_prefix'] = '20';
            $payload['last_internal_seq'] = $seq;
            $setting->update([
                'payload' => $payload,
                'updated_by' => $user->id,
            ]);

            AuditLog::record(
                storeId: $storeId,
                eventType: 'barcode.internal_generated',
                actorId: $user->id,
                newValues: [
                    'barcode' => $ean13,
                    'sequence' => $seq,
                    'unit_code' => $unit->code,
                ],
                ipAddress: $request->ip(),
            );

            return ['barcode' => $ean13, 'sequence' => $seq];
        });

        return response()->json($generated);
    }

    /**
     * @return array<string, mixed>
     */
    private function validateProductPayload(Request $request, User $user, ?Product $existing = null): array
    {
        $storeId = $user->store_id;

        $validated = $request->validate([
            'sku' => [
                'required',
                'string',
                'max:60',
                Rule::unique('products', 'sku')
                    ->where('store_id', $storeId)
                    ->ignore($existing?->id),
            ],
            'name' => ['required', 'string', 'max:200'],
            'category_id' => [
                'nullable',
                'integer',
                Rule::exists('categories', 'id')->where('store_id', $storeId),
            ],
            'base_unit_id' => [
                'required',
                'integer',
                Rule::exists('units', 'id')->where('store_id', $storeId),
            ],
            'min_stock_qty' => ['nullable', 'numeric', 'min:0'],
            'initial_buy_cost' => ['nullable', 'numeric', 'min:0'],
            'is_pinned_pos' => ['boolean'],
            'allow_negative_stock' => ['boolean'],
            'is_active' => ['boolean'],
            'release_inactive_barcodes' => ['nullable', 'boolean'],
            'units' => ['required', 'array', 'min:1'],
            'units.*.id' => ['nullable', 'integer'],
            'units.*.unit_id' => [
                'required',
                'integer',
                Rule::exists('units', 'id')->where('store_id', $storeId),
            ],
            'units.*.is_base' => ['required', 'boolean'],
            'units.*.conversion_factor' => ['required', 'numeric', 'gt:0'],
            'units.*.barcode' => ['nullable', 'string', 'max:80'],
            'units.*.sell_price' => ['required', 'numeric', 'min:0'],
            'units.*.is_default_pos_unit' => ['boolean'],
        ]);

        // Cross-check unit list invariants
        $unitIds = [];
        $barcodesInRequest = [];
        $baseRows = 0;

        foreach ($validated['units'] as $idx => $unitRow) {
            $uId = (int) $unitRow['unit_id'];
            if (in_array($uId, $unitIds, true)) {
                throw ValidationException::withMessages([
                    "units.{$idx}.unit_id" => 'Satuan tidak boleh duplikat pada produk yang sama.',
                ]);
            }
            $unitIds[] = $uId;

            if ((bool) $unitRow['is_base']) {
                $baseRows++;
                if ($uId !== (int) $validated['base_unit_id']) {
                    throw ValidationException::withMessages([
                        "units.{$idx}.unit_id" => 'Baris satuan dasar harus sama dengan Satuan Dasar produk.',
                    ]);
                }
            }

            $barcode = Barcode::normalize(isset($unitRow['barcode']) ? (string) $unitRow['barcode'] : null);
            $validated['units'][$idx]['barcode'] = $barcode;

            if ($barcode !== null) {
                if (str_starts_with($barcode, '20') && strlen($barcode) === 13 && Barcode::isValidGs1CheckDigit($barcode) === true) {
                    $unitModel = Unit::query()->where('store_id', $storeId)->find($uId);
                    if ($unitModel?->allow_decimal) {
                        throw ValidationException::withMessages([
                            "units.{$idx}.barcode" => "Barcode internal (20...) tidak diizinkan untuk satuan curah/desimal ({$unitModel->code}).",
                        ]);
                    }
                }

                if (in_array($barcode, $barcodesInRequest, true)) {
                    throw ValidationException::withMessages([
                        "units.{$idx}.barcode" => "Barcode \"{$barcode}\" duplikat pada form produk ini.",
                    ]);
                }
                $barcodesInRequest[] = $barcode;

                $conflictUnit = ProductUnit::query()
                    ->with(['product', 'unit'])
                    ->where('store_id', $storeId)
                    ->where('barcode', $barcode)
                    ->when($existing !== null, fn ($q) => $q->where('product_id', '!=', $existing->id))
                    ->first();

                if ($conflictUnit !== null) {
                    $ownerName = $conflictUnit->product?->name ?? 'Produk Lain';
                    $ownerUnit = $conflictUnit->unit?->name ?? $conflictUnit->unit?->code ?? 'Satuan';
                    $isInactiveOwner = $conflictUnit->product !== null && ! $conflictUnit->product->is_active;

                    if ($isInactiveOwner && (bool) ($validated['release_inactive_barcodes'] ?? false)) {
                        // Allowed; syncProductUnits will atomically release from inactive product.
                    } elseif ($isInactiveOwner) {
                        throw ValidationException::withMessages([
                            "units.{$idx}.barcode" => "Barcode \"{$barcode}\" masih terikat pada produk nonaktif \"{$ownerName}\" ({$ownerUnit}). Aktifkan produk lama atau centang pindahkan barcode.",
                        ]);
                    } else {
                        throw ValidationException::withMessages([
                            "units.{$idx}.barcode" => "Barcode ini sudah dipakai oleh {$ownerName} ({$ownerUnit}).",
                        ]);
                    }
                }
            }
        }

        if ($baseRows !== 1) {
            throw ValidationException::withMessages([
                'units' => 'Produk wajib memiliki tepat 1 baris satuan dasar (conversion_factor = 1).',
            ]);
        }

        return $validated;
    }

    /**
     * @param  array<int, array<string, mixed>>  $unitsPayload
     */
    private function syncProductUnits(Product $product, array $unitsPayload, int $storeId): void
    {
        $keptUnitIds = [];
        $hasDefaultPos = collect($unitsPayload)->contains(fn (array $row): bool => (bool) ($row['is_default_pos_unit'] ?? false));

        foreach ($unitsPayload as $row) {
            $isBase = (bool) $row['is_base'];
            $barcode = Barcode::normalize(isset($row['barcode']) ? (string) $row['barcode'] : null);

            if ($barcode !== null) {
                ProductUnit::query()
                    ->where('store_id', $storeId)
                    ->where('barcode', $barcode)
                    ->where('product_id', '!=', $product->id)
                    ->whereHas('product', fn ($q) => $q->where('store_id', $storeId)->where('is_active', false))
                    ->update(['barcode' => null]);
            }

            $productUnit = ProductUnit::query()->updateOrCreate(
                [
                    'product_id' => $product->id,
                    'unit_id' => (int) $row['unit_id'],
                ],
                [
                    'store_id' => $storeId,
                    'is_base' => $isBase,
                    'conversion_factor' => $isBase ? '1.0000' : (string) $row['conversion_factor'],
                    'barcode' => $barcode,
                    'sell_price' => (string) $row['sell_price'],
                    'is_default_pos_unit' => $hasDefaultPos ? (bool) ($row['is_default_pos_unit'] ?? false) : $isBase,
                ]
            );

            $keptUnitIds[] = $productUnit->id;
        }

        ProductUnit::query()
            ->where('product_id', $product->id)
            ->whereNotIn('id', $keptUnitIds)
            ->delete();
    }
}
