<?php

namespace App\Http\Controllers\Inventory;

use App\Actions\Inventory\CommitStockReceiptAction;
use App\Http\Controllers\Controller;
use App\Http\Resources\ProductResource;
use App\Http\Resources\StockReceiptResource;
use App\Models\Product;
use App\Models\StockMovement;
use App\Models\StockReceipt;
use App\Models\Supplier;
use App\Models\Unit;
use App\Models\User;
use App\Services\LocalExcelFallbackParser;
use App\Services\RustEngineClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

class StockInController extends Controller
{
    public function index(Request $request, RustEngineClient $rustEngine): Response
    {
        $canViewCost = (bool) $request->user()?->canViewHistoricalCost();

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
            ->map(function (StockMovement $m) use ($canViewCost): array {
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
                ];

                if ($canViewCost) {
                    $row['unit_cost'] = (string) $m->unit_cost;
                }

                return $row;
            });

        return Inertia::render('Inventory/StockIn', [
            'products' => ProductResource::collection($products)->resolve($request),
            'suppliers' => Supplier::query()->orderBy('name')->get(['id', 'name', 'phone']),
            'units' => Unit::query()->orderBy('code')->get(['id', 'code', 'name', 'allow_decimal']),
            'recentReceipts' => StockReceiptResource::collection($recentReceipts)->resolve($request),
            'recentMovements' => $recentMovements,
            'rustHealth' => $rustEngine->health(),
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
            'notes' => ['nullable', 'string', 'max:1000'],
            'source_file_path' => ['nullable', 'string', 'max:255'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.product_id' => ['required', 'integer', Rule::exists('products', 'id')->where('store_id', $storeId)],
            'items.*.product_unit_id' => ['required', 'integer', Rule::exists('product_units', 'id')->where('store_id', $storeId)],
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

        // Match parsed rows against store products & product_units
        $products = Product::query()
            ->with(['baseUnit', 'productUnits.unit'])
            ->where('is_active', true)
            ->get();

        $matchRow = function (array $row) use ($products): array {
            $skuOrBarcode = strtolower(trim((string) ($row['sku_or_barcode'] ?? '')));
            $nameNeedle = strtolower(trim((string) ($row['product_name'] ?? '')));
            $unitCode = strtolower(trim((string) ($row['unit_code'] ?? 'pcs')));

            $matchedProduct = null;
            $matchedUnit = null;

            if ($skuOrBarcode !== '') {
                $matchedProduct = $products->first(function (Product $p) use ($skuOrBarcode): bool {
                    if (strtolower($p->sku) === $skuOrBarcode) {
                        return true;
                    }

                    return $p->productUnits->contains(
                        fn ($pu) => $pu->barcode !== null && strtolower($pu->barcode) === $skuOrBarcode
                    );
                });
            }

            if (! $matchedProduct && $nameNeedle !== '') {
                $matchedProduct = $products->first(
                    fn (Product $p): bool => str_contains(strtolower($p->name), $nameNeedle)
                        || str_contains($nameNeedle, strtolower($p->name))
                );
            }

            if ($matchedProduct) {
                $matchedUnit = $matchedProduct->productUnits->first(
                    fn ($pu): bool => strtolower((string) $pu->unit?->code) === $unitCode
                ) ?? $matchedProduct->productUnits->firstWhere('is_base', true);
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

    public function downloadExcelTemplate(): StreamedResponse
    {
        $headers = [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="mycasier-template-stok-masuk.csv"',
        ];

        $rows = [
            ['sku', 'nama_barang', 'satuan', 'isi_kemasan', 'qty', 'harga_beli', 'diskon'],
            ['IDM-GRG-01', 'Indomie Goreng Original', 'dus', '40', '2', '120000', '0'],
            ['BRS-RMS-01', 'Beras Ramos Super Curah', 'kg', '1', '25', '13400', '0'],
            ['TLR-AYM-01', 'Telur Ayam Negeri', 'kg', '1', '10', '26500', '0'],
        ];

        return response()->stream(function () use ($rows): void {
            $out = fopen('php://output', 'wb');
            if (! $out) {
                return;
            }
            fwrite($out, "\xEF\xBB\xBF");
            foreach ($rows as $row) {
                fputcsv($out, $row);
            }
            fclose($out);
        }, 200, $headers);
    }
}
