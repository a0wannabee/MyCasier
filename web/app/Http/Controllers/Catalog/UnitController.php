<?php

namespace App\Http\Controllers\Catalog;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Unit;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class UnitController extends Controller
{
    public function store(Request $request): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'code' => [
                'required',
                'string',
                'max:20',
                Rule::unique('units', 'code')->where('store_id', $user->store_id),
            ],
            'name' => ['required', 'string', 'max:60'],
            'allow_decimal' => ['boolean'],
        ]);

        $unit = Unit::query()->create([
            'store_id' => $user->store_id,
            'code' => strtolower(trim($validated['code'])),
            'name' => trim($validated['name']),
            'allow_decimal' => (bool) ($validated['allow_decimal'] ?? false),
        ]);

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'unit.created',
            actorId: $user->id,
            auditableType: Unit::class,
            auditableId: $unit->id,
            newValues: $unit->toArray(),
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Satuan \"{$unit->code}\" berhasil ditambahkan.");
    }

    public function update(Request $request, Unit $unit): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'code' => [
                'required',
                'string',
                'max:20',
                Rule::unique('units', 'code')
                    ->where('store_id', $user->store_id)
                    ->ignore($unit->id),
            ],
            'name' => ['required', 'string', 'max:60'],
            'allow_decimal' => ['boolean'],
        ]);

        $old = $unit->toArray();
        $unit->update([
            'code' => strtolower(trim($validated['code'])),
            'name' => trim($validated['name']),
            'allow_decimal' => (bool) ($validated['allow_decimal'] ?? false),
        ]);

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'unit.updated',
            actorId: $user->id,
            auditableType: Unit::class,
            auditableId: $unit->id,
            oldValues: $old,
            newValues: $unit->fresh()?->toArray(),
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Satuan \"{$unit->code}\" diperbarui.");
    }

    public function destroy(Request $request, Unit $unit): RedirectResponse
    {
        if ($unit->products()->exists() || $unit->productUnits()->exists()) {
            return back()->with('error', "Satuan \"{$unit->code}\" masih digunakan oleh produk dan tidak dapat dihapus.");
        }

        /** @var User $user */
        $user = $request->user();
        $code = $unit->code;

        $unit->delete();

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'unit.deleted',
            actorId: $user->id,
            auditableType: Unit::class,
            auditableId: $unit->id,
            oldValues: ['code' => $code],
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Satuan \"{$code}\" dihapus.");
    }
}
