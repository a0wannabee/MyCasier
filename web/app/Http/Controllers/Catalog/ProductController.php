<?php

namespace App\Http\Controllers\Catalog;

use App\Http\Controllers\Controller;
use App\Http\Resources\ProductResource;
use App\Models\AuditLog;
use App\Models\Category;
use App\Models\Product;
use App\Models\ProductUnit;
use App\Models\Supplier;
use App\Models\Unit;
use App\Models\User;
use App\Services\SimpleXlsxWriter;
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
        $categoryId = $request->integer('category_id') ?: null;
        $pinnedOnly = $request->boolean('pinned_only');

        $productsQuery = Product::query()
            ->with(['category', 'baseUnit', 'productUnits.unit'])
            ->when($search !== '', function ($query) use ($search): void {
                $like = '%'.$search.'%';
                $query->where(function ($sub) use ($like): void {
                    $sub->where('name', 'like', $like)
                        ->orWhere('sku', 'like', $like)
                        ->orWhereHas('productUnits', fn ($pu) => $pu->where('barcode', 'like', $like));
                });
            })
            ->when($categoryId !== null, fn ($query) => $query->where('category_id', $categoryId))
            ->when($pinnedOnly, fn ($query) => $query->where('is_pinned_pos', true))
            ->orderByDesc('is_pinned_pos')
            ->orderBy('name');

        $products = $productsQuery->get();

        return Inertia::render('Products/Index', [
            'products' => ProductResource::collection($products)->resolve($request),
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

            $barcode = isset($unitRow['barcode']) && trim((string) $unitRow['barcode']) !== ''
                ? trim((string) $unitRow['barcode'])
                : null;

            if ($barcode !== null) {
                if (in_array($barcode, $barcodesInRequest, true)) {
                    throw ValidationException::withMessages([
                        "units.{$idx}.barcode" => "Barcode \"{$barcode}\" duplikat pada form produk ini.",
                    ]);
                }
                $barcodesInRequest[] = $barcode;

                $duplicateInStore = ProductUnit::query()
                    ->where('store_id', $storeId)
                    ->where('barcode', $barcode)
                    ->when($existing !== null, fn ($q) => $q->where('product_id', '!=', $existing->id))
                    ->exists();

                if ($duplicateInStore) {
                    throw ValidationException::withMessages([
                        "units.{$idx}.barcode" => "Barcode \"{$barcode}\" sudah digunakan produk lain di toko ini.",
                    ]);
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
            $barcode = isset($row['barcode']) && trim((string) $row['barcode']) !== ''
                ? trim((string) $row['barcode'])
                : null;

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
