<?php

use App\Support\Barcode;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        $rows = DB::table('product_units')
            ->whereNotNull('barcode')
            ->orderBy('id')
            ->get(['id', 'store_id', 'barcode']);

        foreach ($rows as $row) {
            $normalized = Barcode::normalize((string) $row->barcode);
            if ($normalized === (string) $row->barcode) {
                continue;
            }

            if ($normalized === null) {
                DB::table('product_units')->where('id', $row->id)->update(['barcode' => null]);

                continue;
            }

            $collision = DB::table('product_units')
                ->where('store_id', $row->store_id)
                ->where('barcode', $normalized)
                ->where('id', '!=', $row->id)
                ->exists();

            if (! $collision) {
                DB::table('product_units')->where('id', $row->id)->update(['barcode' => $normalized]);
            }
        }
    }

    public function down(): void
    {
        // One-way canonical normalization (whitespace trim / 12-digit UPC-A -> 13-digit EAN-13).
    }
};
