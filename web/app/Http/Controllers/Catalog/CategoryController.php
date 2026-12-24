<?php

namespace App\Http\Controllers\Catalog;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Category;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class CategoryController extends Controller
{
    public function store(Request $request): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'name' => [
                'required',
                'string',
                'max:100',
                Rule::unique('categories', 'name')->where('store_id', $user->store_id),
            ],
            'color_hex' => ['nullable', 'string', 'max:9'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
        ]);

        $category = Category::query()->create([
            'store_id' => $user->store_id,
            'name' => trim($validated['name']),
            'color_hex' => $validated['color_hex'] ?? '#2563EB',
            'sort_order' => $validated['sort_order'] ?? 0,
            'is_active' => true,
        ]);

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'category.created',
            actorId: $user->id,
            auditableType: Category::class,
            auditableId: $category->id,
            newValues: $category->toArray(),
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Kategori \"{$category->name}\" berhasil ditambahkan.");
    }

    public function update(Request $request, Category $category): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'name' => [
                'required',
                'string',
                'max:100',
                Rule::unique('categories', 'name')
                    ->where('store_id', $user->store_id)
                    ->ignore($category->id),
            ],
            'color_hex' => ['nullable', 'string', 'max:9'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
            'is_active' => ['boolean'],
        ]);

        $old = $category->toArray();
        $category->update([
            'name' => trim($validated['name']),
            'color_hex' => $validated['color_hex'] ?? $category->color_hex,
            'sort_order' => $validated['sort_order'] ?? $category->sort_order,
            'is_active' => $validated['is_active'] ?? $category->is_active,
        ]);

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'category.updated',
            actorId: $user->id,
            auditableType: Category::class,
            auditableId: $category->id,
            oldValues: $old,
            newValues: $category->fresh()?->toArray(),
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Kategori \"{$category->name}\" diperbarui.");
    }

    public function destroy(Request $request, Category $category): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        $name = $category->name;

        $category->delete();

        AuditLog::record(
            storeId: $user->store_id,
            eventType: 'category.deleted',
            actorId: $user->id,
            auditableType: Category::class,
            auditableId: $category->id,
            oldValues: ['name' => $name],
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Kategori \"{$name}\" dihapus.");
    }
}
