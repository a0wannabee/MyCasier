<?php

namespace App\Http\Resources;

use App\Models\Transaction;
use App\Models\TransactionItem;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin Transaction */
class TransactionReceiptResource extends JsonResource
{
    /**
     * Receipt-safe payload for POS checkout & browser ESC/POS printer.
     * STRICTLY strips all COGS / historical cost snapshot fields.
     *
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        $shiftStatus = $this->relationLoaded('shift') ? $this->shift?->status : null;
        $returnsLoaded = $this->relationLoaded('returns') ? $this->returns : collect();
        $totalRefunded = $returnsLoaded->reduce(
            fn (float $carry, $ret): float => $carry + (float) $ret->total_refund_amount,
            0.0,
        );
        $alreadyMonetaryRefunded = $returnsLoaded->reduce(
            fn (float $carry, $ret): float => $carry + (float) $ret->refund_cash + (float) $ret->refund_qris,
            0.0,
        );
        $hasReturns = $returnsLoaded->isNotEmpty();

        $debtLoaded = $this->relationLoaded('debt') ? $this->debt : null;
        $txDebtRemaining = $debtLoaded !== null && in_array($debtLoaded->status, ['unpaid', 'partial'], true)
            ? (float) $debtLoaded->remaining_amount
            : 0.0;
        $txDebtPaid = $debtLoaded !== null ? (float) $debtLoaded->paid_amount : 0.0;
        $maxMonetaryRefund = max(
            0.0,
            ((float) $this->paid_cash + (float) $this->paid_qris + $txDebtPaid) - $alreadyMonetaryRefunded,
        );

        return [
            'id' => $this->id,
            'client_uuid' => $this->client_uuid,
            'invoice_number' => $this->invoice_number,
            'status' => $this->status,
            'shift_status' => $shiftStatus,
            'can_void' => $this->status === 'completed' && $shiftStatus === 'open' && ! $hasReturns,
            'total_refunded' => number_format($totalRefunded, 2, '.', ''),
            'tx_debt_remaining' => number_format($txDebtRemaining, 2, '.', ''),
            'max_monetary_refund' => number_format($maxMonetaryRefund, 2, '.', ''),
            'void_reason' => $this->void_reason,
            'voided_at' => $this->voided_at?->toIso8601String(),
            'transacted_at' => $this->transacted_at?->toIso8601String(),
            'cashier_name' => $this->whenLoaded('cashier', fn () => $this->cashier?->name ?? 'Kasir'),
            'customer' => $this->whenLoaded('customer', fn () => $this->customer ? [
                'id' => $this->customer->id,
                'code' => $this->customer->code,
                'name' => $this->customer->name,
                'phone' => $this->customer->phone,
                'is_member' => $this->customer->is_member,
                'current_debt_balance' => (string) $this->customer->current_debt_balance,
            ] : null),
            'subtotal' => (string) $this->subtotal,
            'discount_amount' => (string) $this->discount_amount,
            'tax_amount' => (string) $this->tax_amount,
            'rounding_amount' => (string) $this->rounding_amount,
            'grand_total' => (string) $this->grand_total,
            'payment_method' => $this->payment_method,
            'paid_cash' => (string) $this->paid_cash,
            'cash_received' => (string) $this->cash_received,
            'change_amount' => (string) $this->change_amount,
            'paid_qris' => (string) $this->paid_qris,
            'qris_buyer_note' => $this->qris_buyer_note,
            'debt_amount' => (string) $this->debt_amount,
            'items' => $this->whenLoaded('items', fn () => $this->items->map(
                fn (TransactionItem $item): array => [
                    'id' => $item->id,
                    'product_id' => $item->product_id,
                    'product_name' => $item->product_name_snapshot,
                    'unit_code' => $item->unit_code_snapshot,
                    'qty' => (string) $item->qty,
                    'qty_returned' => (string) $item->qty_returned,
                    'unit_sell_price' => (string) $item->unit_sell_price,
                    'is_member_price' => $item->is_member_price,
                    'discount_amount' => (string) $item->discount_amount,
                    'line_total' => (string) $item->line_total,
                ]
            )->values()->all()),
        ];
    }
}
