<?php

namespace App\Http\Resources;

use App\Models\StockReceipt;
use App\Models\StockReceiptItem;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin StockReceipt */
class StockReceiptResource extends JsonResource
{
    /**
     * Staff may view net_base_buy_cost from the invoice they entered,
     * but prev_avg_cost & new_avg_cost (blended historical store HPP) MUST NEVER leak to staff.
     *
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        $canViewHistoricalCost = (bool) $request->user()?->canViewHistoricalCost();

        $remainingPayable = max(0, (float) $this->total_amount - (float) $this->paid_amount);

        return [
            'id' => $this->id,
            'receipt_number' => $this->receipt_number,
            'source_type' => $this->source_type,
            'supplier_invoice_no' => $this->supplier_invoice_no,
            'invoice_date' => $this->invoice_date?->format('Y-m-d'),
            'arrived_date' => $this->arrived_date?->format('Y-m-d'),
            'payment_method' => $this->payment_method ?? 'cash',
            'due_date' => $this->due_date?->format('Y-m-d'),
            'payment_status' => $this->payment_status ?? 'paid',
            'status' => $this->status,
            'has_price_or_cost_alert' => $this->has_price_or_cost_alert,
            'total_amount' => (string) $this->total_amount,
            'paid_amount' => (string) ($this->paid_amount ?? $this->total_amount),
            'remaining_payable' => number_format($remainingPayable, 2, '.', ''),
            'notes' => $this->notes,
            'committed_at' => $this->committed_at?->toIso8601String(),
            'paid_at' => $this->paid_at?->toIso8601String(),
            'supplier' => $this->whenLoaded('supplier', fn () => $this->supplier ? [
                'id' => $this->supplier->id,
                'name' => $this->supplier->name,
                'pic_name' => $this->supplier->pic_name,
                'phone' => $this->supplier->phone,
            ] : null),
            'creator' => $this->whenLoaded('creator', fn () => $this->creator ? [
                'id' => $this->creator->id,
                'name' => $this->creator->name,
            ] : null),
            'items' => $this->whenLoaded('items', fn () => $this->items->map(
                function (StockReceiptItem $item) use ($canViewHistoricalCost): array {
                    $row = [
                        'id' => $item->id,
                        'product_id' => $item->product_id,
                        'product_name' => $item->product?->name,
                        'product_sku' => $item->product?->sku,
                        'unit_code' => $item->productUnit?->unit?->code,
                        'qty_input' => (string) $item->qty_input,
                        'conversion_factor' => (string) $item->conversion_factor,
                        'save_conversion_as_default' => $item->save_conversion_as_default,
                        'base_qty_added' => (string) $item->base_qty_added,
                        'unit_buy_price' => (string) $item->unit_buy_price,
                        'line_discount' => (string) $item->line_discount,
                        'subtotal' => (string) $item->subtotal,
                        'net_base_buy_cost' => (string) $item->net_base_buy_cost,
                        'prev_base_sell_price' => $item->prev_base_sell_price !== null ? (string) $item->prev_base_sell_price : null,
                        'confirmed_base_sell_price' => (string) $item->confirmed_base_sell_price,
                        'sell_price_changed' => $item->sell_price_changed,
                        'unit_sell_price_updates' => $item->unit_sell_price_updates,
                    ];

                    if ($canViewHistoricalCost) {
                        $row['prev_avg_cost'] = $item->prev_avg_cost !== null ? (string) $item->prev_avg_cost : null;
                        $row['new_avg_cost'] = $item->new_avg_cost !== null ? (string) $item->new_avg_cost : null;
                    }

                    return $row;
                }
            )->values()->all()),
        ];
    }
}
