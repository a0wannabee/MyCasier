<?php

namespace App\Http\Controllers\Pos;

use App\Actions\Pos\ProcessTransactionReturnAction;
use App\Actions\Pos\ShiftService;
use App\Actions\Pos\VoidTransactionAction;
use App\Http\Controllers\Controller;
use App\Http\Resources\TransactionReceiptResource;
use App\Models\Product;
use App\Models\Transaction;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class TransactionActionController extends Controller
{
    public function __construct(
        private readonly VoidTransactionAction $voidTransaction,
        private readonly ProcessTransactionReturnAction $processReturn,
        private readonly ShiftService $shiftService,
    ) {}

    public function void(Request $request, Transaction $transaction): JsonResponse
    {
        $validated = $request->validate([
            'manager_pin' => ['required', 'string', 'size:6'],
            'reason' => ['required', 'string', 'max:500'],
        ]);

        /** @var User $user */
        $user = $request->user();

        $voided = $this->voidTransaction->execute(
            actor: $user,
            transaction: $transaction,
            managerPin: $validated['manager_pin'],
            reason: $validated['reason'],
            ipAddress: $request->ip(),
        );

        $affectedProductIds = $voided->items->pluck('product_id')->unique()->all();
        $updatedStocks = Product::query()
            ->whereIn('id', $affectedProductIds)
            ->pluck('stock_qty', 'id')
            ->map(fn ($qty): string => (string) $qty)
            ->all();

        $activeShift = $this->shiftService->getActiveShift($user);

        return response()->json([
            'message' => "Transaksi {$voided->invoice_number} berhasil di-Void dan stok dikembalikan.",
            'transaction' => (new TransactionReceiptResource($voided))->resolve($request),
            'updated_stocks' => $updatedStocks,
            'has_open_shift' => $activeShift !== null,
        ]);
    }

    public function storeReturn(Request $request, Transaction $transaction): JsonResponse
    {
        $validated = $request->validate([
            'client_uuid' => ['required', 'uuid'],
            'manager_pin' => ['required', 'string', 'size:6'],
            'reason' => ['required', 'string', 'max:500'],
            'refund_cash' => ['required', 'numeric', 'min:0'],
            'refund_qris' => ['required', 'numeric', 'min:0'],
            'debt_reduction_amount' => ['required', 'numeric', 'min:0'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.transaction_item_id' => ['required', 'integer'],
            'items.*.qty_returned' => ['required', 'numeric', 'gt:0'],
            'items.*.restock_condition' => ['required', 'in:good_restock,damaged_writeoff'],
        ]);

        /** @var User $user */
        $user = $request->user();

        $result = $this->processReturn->execute(
            actor: $user,
            transaction: $transaction,
            payload: $validated,
            ipAddress: $request->ip(),
        );

        $returnRecord = $result['return'];
        $refreshedTx = $transaction->fresh(['items', 'cashier', 'customer', 'shift', 'returns', 'debt']);

        $affectedProductIds = $returnRecord->items->pluck('product_id')->unique()->all();
        $updatedStocks = Product::query()
            ->whereIn('id', $affectedProductIds)
            ->pluck('stock_qty', 'id')
            ->map(fn ($qty): string => (string) $qty)
            ->all();

        // Strictly omit COGS fields (total_cogs_reversed, cogs_reversed_line) from POS response!
        return response()->json([
            'message' => $result['idempotent_replay']
                ? 'Retur sudah tercatat sebelumnya (idempoten).'
                : "Retur {$returnRecord->return_number} berhasil diproses.",
            'idempotent_replay' => $result['idempotent_replay'],
            'return' => [
                'id' => $returnRecord->id,
                'return_number' => $returnRecord->return_number,
                'total_refund_amount' => (string) $returnRecord->total_refund_amount,
                'tax_refunded' => (string) $returnRecord->tax_refunded,
                'refund_cash' => (string) $returnRecord->refund_cash,
                'refund_qris' => (string) $returnRecord->refund_qris,
                'debt_reduction_amount' => (string) $returnRecord->debt_reduction_amount,
                'reason' => $returnRecord->reason,
                'returned_at' => $returnRecord->returned_at?->toIso8601String(),
            ],
            'transaction' => (new TransactionReceiptResource($refreshedTx))->resolve($request),
            'updated_stocks' => $updatedStocks,
        ], $result['idempotent_replay'] ? 200 : 201);
    }
}
