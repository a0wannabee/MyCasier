<?php

namespace App\Http\Resources;

use App\Models\Product;
use App\Models\ProductUnit;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin Product */
class ProductResource extends JsonResource
{
    /**
     * Strictly filters historical store cost fields (avg_cost, last_buy_cost)
     * out of every payload when the authenticated user lacks finance.view_dashboard.
     *
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        $canViewCost = (bool) $request->user()?->canViewHistoricalCost();

        $data = [
            'id' => $this->id,
            'sku' => $this->sku,
            'name' => $this->name,
            'category_id' => $this->category_id,
            'category' => $this->whenLoaded('category', fn () => $this->category ? [
                'id' => $this->category->id,
                'name' => $this->category->name,
                'color_hex' => $this->category->color_hex,
            ] : null),
            'base_unit_id' => $this->base_unit_id,
            'base_unit' => $this->whenLoaded('baseUnit', fn () => $this->baseUnit ? [
                'id' => $this->baseUnit->id,
                'code' => $this->baseUnit->code,
                'name' => $this->baseUnit->name,
                'allow_decimal' => $this->baseUnit->allow_decimal,
            ] : null),
            'stock_qty' => (string) $this->stock_qty,
            'min_stock_qty' => (string) $this->min_stock_qty,
            'is_pinned_pos' => $this->is_pinned_pos,
            'allow_negative_stock' => $this->allow_negative_stock,
            'is_active' => $this->is_active,
            'units' => $this->whenLoaded('productUnits', fn () => $this->productUnits->map(
                fn (ProductUnit $pu): array => [
                    'id' => $pu->id,
                    'unit_id' => $pu->unit_id,
                    'unit_code' => $pu->unit?->code,
                    'unit_name' => $pu->unit?->name,
                    'allow_decimal' => (bool) $pu->unit?->allow_decimal,
                    'is_base' => $pu->is_base,
                    'conversion_factor' => (string) $pu->conversion_factor,
                    'barcode' => $pu->barcode,
                    'sell_price' => (string) $pu->sell_price,
                    'member_price' => $pu->member_price !== null ? (string) $pu->member_price : null,
                    'is_default_pos_unit' => $pu->is_default_pos_unit,
                ]
            )->values()->all()),
        ];

        if ($canViewCost) {
            $data['avg_cost'] = (string) $this->avg_cost;
            $data['last_buy_cost'] = (string) $this->last_buy_cost;
        }

        return $data;
    }
}
