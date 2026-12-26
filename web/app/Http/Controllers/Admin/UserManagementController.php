<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Role;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Inertia\Inertia;
use Inertia\Response;

class UserManagementController extends Controller
{
    public function index(Request $request): Response
    {
        /** @var User $actor */
        $actor = $request->user();

        $users = User::query()
            ->with('role')
            ->where('store_id', $actor->store_id)
            ->orderBy('role_id')
            ->orderBy('name')
            ->get()
            ->map(fn (User $u): array => [
                'id' => $u->id,
                'name' => $u->name,
                'username' => $u->username,
                'email' => $u->email,
                'role_id' => $u->role_id,
                'role_slug' => $u->role?->slug,
                'role_name' => $u->role?->name,
                'has_pin' => $u->pin_hash !== null,
                'is_active' => $u->is_active,
                'last_login_at' => $u->last_login_at?->toIso8601String(),
            ]);

        return Inertia::render('Admin/Users', [
            'users' => $users,
            'roles' => Role::query()->orderBy('id')->get(['id', 'slug', 'name']),
        ]);
    }

    public function store(Request $request): RedirectResponse
    {
        /** @var User $actor */
        $actor = $request->user();

        $request->merge([
            'username' => strtolower(trim((string) $request->input('username', ''))),
        ]);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'username' => ['required', 'string', 'max:60', 'alpha_dash', 'unique:users,username'],
            'email' => ['nullable', 'email', 'max:150', 'unique:users,email'],
            'role_id' => ['required', 'integer', 'exists:roles,id'],
            'password' => ['required', 'string', 'min:8'],
            'pin' => ['nullable', 'digits:6'],
        ]);

        $selectedRole = Role::query()->findOrFail($validated['role_id']);
        $allowPin = $selectedRole->slug !== 'staff';

        $newUser = User::query()->create([
            'store_id' => $actor->store_id,
            'role_id' => $validated['role_id'],
            'name' => trim($validated['name']),
            'username' => strtolower(trim($validated['username'])),
            'email' => ! empty($validated['email']) ? trim($validated['email']) : null,
            'password' => Hash::make($validated['password']),
            'pin_hash' => ($allowPin && ! empty($validated['pin'])) ? Hash::make($validated['pin']) : null,
            'is_active' => true,
        ]);

        AuditLog::record(
            storeId: $actor->store_id,
            eventType: 'user.created',
            actorId: $actor->id,
            auditableType: User::class,
            auditableId: $newUser->id,
            newValues: ['username' => $newUser->username, 'role_id' => $newUser->role_id],
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Pengguna \"{$newUser->name}\" berhasil dibuat.");
    }

    public function update(Request $request, User $managedUser): RedirectResponse
    {
        /** @var User $actor */
        $actor = $request->user();

        if ($managedUser->store_id !== $actor->store_id) {
            abort(404);
        }

        $request->merge([
            'username' => strtolower(trim((string) $request->input('username', ''))),
        ]);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'username' => ['required', 'string', 'max:60', 'alpha_dash', Rule::unique('users', 'username')->ignore($managedUser->id)],
            'email' => ['nullable', 'email', 'max:150', Rule::unique('users', 'email')->ignore($managedUser->id)],
            'role_id' => ['required', 'integer', 'exists:roles,id'],
            'password' => ['nullable', 'string', 'min:8'],
            'pin' => ['nullable', 'digits:6'],
            'is_active' => ['boolean'],
        ]);

        if ($managedUser->id === $actor->id && isset($validated['is_active']) && ! $validated['is_active']) {
            return back()->with('error', 'Anda tidak dapat menonaktifkan akun Anda sendiri.');
        }

        $old = ['role_id' => $managedUser->role_id, 'is_active' => $managedUser->is_active];

        $selectedRole = Role::query()->findOrFail($validated['role_id']);

        $updatePayload = [
            'name' => trim($validated['name']),
            'username' => strtolower(trim($validated['username'])),
            'email' => ! empty($validated['email']) ? trim($validated['email']) : null,
            'role_id' => $validated['role_id'],
            'is_active' => $validated['is_active'] ?? $managedUser->is_active,
        ];

        if (! empty($validated['password'])) {
            $updatePayload['password'] = Hash::make($validated['password']);
        }

        if ($selectedRole->slug === 'staff') {
            $updatePayload['pin_hash'] = null;
        } elseif (! empty($validated['pin'])) {
            $updatePayload['pin_hash'] = Hash::make($validated['pin']);
        }

        $managedUser->update($updatePayload);

        AuditLog::record(
            storeId: $actor->store_id,
            eventType: 'user.updated',
            actorId: $actor->id,
            auditableType: User::class,
            auditableId: $managedUser->id,
            oldValues: $old,
            newValues: [
                'role_id' => $managedUser->role_id,
                'is_active' => $managedUser->is_active,
                'pin_updated' => ! empty($validated['pin']),
            ],
            ipAddress: $request->ip(),
        );

        return back()->with('success', "Data pengguna \"{$managedUser->name}\" diperbarui.");
    }
}
