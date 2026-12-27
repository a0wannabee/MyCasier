<?php

namespace App\Http\Controllers\Catalog;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Supplier;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;

class SupplierController extends Controller
{
    public function store(Request $request): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:150'],
            'pic_name' => ['nullable', 'string', 'max:120'],
            'products_supplied' => ['nullable', 'string', 'max:1000'],
            'phone' => ['nullable', 'string', 'max:30'],
            'address' => ['nullable', 'string'],
            'notes' => ['nullable', 'string'],
        ]);

        $supplier = Supplier::query()->create([
            'store_id' => $user->store_id,
            'name' => trim($validated['name']),
            'pic_name' => isset($validated['pic_name']) && trim($validated['pic_name']) !== '' ? trim($validated['pic_name']) : null,
            'products_supplied' => isset($validated['products_supplied']) && trim($validated['products_supplied']) !== '' ? trim($validated['products_supplied']) : null,
            'phone' => isset($validated['phone']) && trim($validated['phone']) !== '' ? trim($validated['phone']) : null,
            'address' => isset($validated['address']) && trim($validated['address']) !== '' ? trim($validated['address']) : null,
            'notes' => isset($validated['notes']) && trim($validated['notes']) !== '' ? trim($validated['notes']) : null,
        ]);

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'supplier.created',
            actorId: $user->id,
            auditableType: Supplier::class,
            auditableId: $supplier->id,
            newValues: $supplier->toArray(),
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Supplier \"{$supplier->name}\" berhasil ditambahkan.");
    }

    public function update(Request $request, Supplier $supplier): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:150'],
            'pic_name' => ['nullable', 'string', 'max:120'],
            'products_supplied' => ['nullable', 'string', 'max:1000'],
            'phone' => ['nullable', 'string', 'max:30'],
            'address' => ['nullable', 'string'],
            'notes' => ['nullable', 'string'],
        ]);

        $old = $supplier->toArray();
        $supplier->update([
            'name' => trim($validated['name']),
            'pic_name' => isset($validated['pic_name']) && trim($validated['pic_name']) !== '' ? trim($validated['pic_name']) : null,
            'products_supplied' => isset($validated['products_supplied']) && trim($validated['products_supplied']) !== '' ? trim($validated['products_supplied']) : null,
            'phone' => isset($validated['phone']) && trim($validated['phone']) !== '' ? trim($validated['phone']) : null,
            'address' => isset($validated['address']) && trim($validated['address']) !== '' ? trim($validated['address']) : null,
            'notes' => isset($validated['notes']) && trim($validated['notes']) !== '' ? trim($validated['notes']) : null,
        ]);

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'supplier.updated',
            actorId: $user->id,
            auditableType: Supplier::class,
            auditableId: $supplier->id,
            oldValues: $old,
            newValues: $supplier->fresh()?->toArray(),
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Supplier \"{$supplier->name}\" diperbarui.");
    }

    public function destroy(Request $request, Supplier $supplier): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        $name = $supplier->name;

        $supplier->delete();

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'supplier.deleted',
            actorId: $user->id,
            auditableType: Supplier::class,
            auditableId: $supplier->id,
            oldValues: ['name' => $name],
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Supplier \"{$name}\" dihapus.");
    }
}
