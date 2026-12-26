import { BentoCard } from '@/Components/ui/BentoCard';
import { AppShell } from '@/Layouts/AppShell';
import { cn } from '@/lib/utils';
import type { ManagedUserItem, RoleOption } from '@/types';
import { Head, useForm } from '@inertiajs/react';
import { Edit3, KeyRound, Plus, ShieldCheck, UserCheck, UserX, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';

interface UsersPageProps {
    users: ManagedUserItem[];
    roles: RoleOption[];
}

export default function UsersPage({ users, roles }: UsersPageProps) {
    const [modalOpen, setModalOpen] = useState(false);
    const [editingUser, setEditingUser] = useState<ManagedUserItem | null>(null);

    const form = useForm({
        name: '',
        username: '',
        email: '',
        role_id: roles[roles.length - 1]?.id ?? 3,
        password: '',
        pin: '',
        is_active: true,
    });

    const openCreate = () => {
        setEditingUser(null);
        form.clearErrors();
        form.setData({
            name: '',
            username: '',
            email: '',
            role_id: roles.find((r) => r.slug === 'staff')?.id ?? roles[0]?.id ?? 1,
            password: '',
            pin: '',
            is_active: true,
        });
        setModalOpen(true);
    };

    const openEdit = (user: ManagedUserItem) => {
        setEditingUser(user);
        form.clearErrors();
        form.setData({
            name: user.name,
            username: user.username,
            email: user.email ?? '',
            role_id: user.role_id,
            password: '',
            pin: '',
            is_active: user.is_active,
        });
        setModalOpen(true);
    };

    const handleSubmit = (e: FormEvent) => {
        e.preventDefault();
        if (editingUser) {
            form.put(`/users/${editingUser.id}`, {
                onSuccess: () => setModalOpen(false),
            });
        } else {
            form.post('/users', {
                onSuccess: () => setModalOpen(false),
            });
        }
    };

    const selectedRole = roles.find((r) => r.id === form.data.role_id);
    const isManagerOrAbove = selectedRole?.slug !== 'staff';

    return (
        <AppShell>
            <Head title="Manajemen Pengguna" />

            <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-[28px] font-medium tracking-[-0.03em] text-foreground md:text-[32px]">
                        Pengguna & PIN Otorisasi
                    </h1>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                        Kelola akun Super Admin, Manajer, Pegawai, serta 6-digit PIN otorisasi
                        kasir.
                    </p>
                </div>

                <button
                    type="button"
                    onClick={openCreate}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-nav-active px-5 text-sm font-medium text-nav-active-foreground shadow-sm hover:opacity-90"
                >
                    <Plus className="h-4 w-4" />
                    <span>Tambah Pengguna</span>
                </button>
            </div>

            {/* Role & PIN Quick Explanation Strip */}
            <div className="mb-5 rounded-2xl border border-border bg-card p-4 text-xs text-muted-foreground">
                <p className="font-semibold text-foreground">Fungsi PIN Otorisasi 6-Digit:</p>
                <p className="mt-0.5 leading-relaxed">
                    <strong>Pegawai / Kasir</strong> login hanya menggunakan Username &amp; Kata Sandi (tidak butuh PIN).{' '}
                    <strong>PIN 6-Digit</strong> khusus dimiliki <strong>Manajer &amp; Super Admin</strong> untuk menyetujui aksi sensitif langsung di layar kasir (Void Struk, Retur Barang, &amp; Kasbon Lewat Plafon) tanpa perlu logout akun kasir.
                </p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {users.map((user) => (
                    <BentoCard key={user.id} className="flex flex-col justify-between p-5">
                        <div>
                            <div className="flex items-start justify-between gap-3">
                                <div>
                                    <h2 className="text-[16px] font-semibold text-foreground">
                                        {user.name}
                                    </h2>
                                    <p className="font-mono text-xs text-muted-foreground">
                                        @{user.username}
                                    </p>
                                </div>
                                <span
                                    className={cn(
                                        'rounded-full px-2.5 py-1 text-[11px] font-semibold',
                                        user.role_slug === 'super_admin'
                                            ? 'bg-nav-active text-nav-active-foreground'
                                            : user.role_slug === 'manager'
                                              ? 'bg-blue-500/12 text-blue-700 dark:text-blue-300'
                                              : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
                                    )}
                                >
                                    {user.role_name}
                                </span>
                            </div>

                            <div className="mt-4 flex flex-wrap items-center gap-2">
                                <span
                                    className={cn(
                                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium',
                                        user.is_active
                                            ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                            : 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300',
                                    )}
                                >
                                    {user.is_active ? (
                                        <UserCheck className="h-3 w-3" />
                                    ) : (
                                        <UserX className="h-3 w-3" />
                                    )}
                                    <span>{user.is_active ? 'Aktif' : 'Nonaktif'}</span>
                                </span>

                                {user.role_slug === 'staff' ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                                        <ShieldCheck className="h-3 w-3" />
                                        <span>Otorisasi via PIN Manajer</span>
                                    </span>
                                ) : (
                                    <span
                                        className={cn(
                                            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium',
                                            user.has_pin
                                                ? 'border-blue-500/25 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                                                : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
                                        )}
                                    >
                                        <KeyRound className="h-3 w-3" />
                                        <span>
                                            {user.has_pin ? 'PIN Otorisasi 6-Digit Aktif' : 'PIN Belum Diisi'}
                                        </span>
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className="mt-5 flex items-center justify-between border-t border-border pt-3">
                            <span className="text-[11px] text-muted-foreground">
                                {user.email ?? 'Tanpa email'}
                            </span>
                            <button
                                type="button"
                                onClick={() => openEdit(user)}
                                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground hover:bg-surface-subtle"
                            >
                                <Edit3 className="h-3.5 w-3.5" />
                                <span>Ubah</span>
                            </button>
                        </div>
                    </BentoCard>
                ))}
            </div>

            {modalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
                    <div className="bento-card w-full max-w-md p-6">
                        <div className="mb-4 flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary">
                                    <ShieldCheck className="h-5 w-5" />
                                </span>
                                <h2 className="text-base font-semibold text-foreground">
                                    {editingUser ? 'Ubah Pengguna' : 'Tambah Pengguna Baru'}
                                </h2>
                            </div>
                            <button
                                type="button"
                                onClick={() => setModalOpen(false)}
                                className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground hover:bg-surface-subtle"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <form onSubmit={handleSubmit} className="space-y-3.5">
                            <div>
                                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                    Nama Lengkap
                                </label>
                                <input
                                    type="text"
                                    required
                                    value={form.data.name}
                                    onChange={(e) => form.setData('name', e.target.value)}
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary focus:bg-card"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Username
                                    </label>
                                    <input
                                        type="text"
                                        required
                                        value={form.data.username}
                                        onChange={(e) => form.setData('username', e.target.value)}
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 font-mono text-sm outline-none focus:border-primary focus:bg-card"
                                    />
                                    {form.errors.username && (
                                        <p className="mt-1 text-xs text-rose-600">
                                            {form.errors.username}
                                        </p>
                                    )}
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Role
                                    </label>
                                    <select
                                        value={form.data.role_id}
                                        onChange={(e) => {
                                            const nextId = Number(e.target.value);
                                            const nextSlug = roles.find((r) => r.id === nextId)?.slug;
                                            form.setData('role_id', nextId);
                                            if (nextSlug === 'staff') {
                                                form.setData('pin', '');
                                            }
                                        }}
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3 text-sm outline-none focus:border-primary"
                                    >
                                        {roles.map((r) => (
                                            <option key={r.id} value={r.id}>
                                                {r.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            <div>
                                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                    Email (Opsional)
                                </label>
                                <input
                                    type="email"
                                    value={form.data.email}
                                    onChange={(e) => form.setData('email', e.target.value)}
                                    placeholder="Contoh: kasir@tokokamu.id (boleh dikosongkan)"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary focus:bg-card"
                                />
                                {form.errors.email && (
                                    <p className="mt-1 text-xs text-rose-600">
                                        {form.errors.email}
                                    </p>
                                )}
                            </div>

                            <div className={cn('grid gap-3', isManagerOrAbove ? 'grid-cols-2' : 'grid-cols-1')}>
                                <div>
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                        Kata Sandi {editingUser && '(kosongkan jika tetap)'}
                                    </label>
                                    <input
                                        type="password"
                                        required={!editingUser}
                                        value={form.data.password}
                                        onChange={(e) => form.setData('password', e.target.value)}
                                        placeholder="Min. 8 karakter"
                                        className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 text-sm outline-none focus:border-primary focus:bg-card"
                                    />
                                    {form.errors.password && (
                                        <p className="mt-1 text-xs text-rose-600">
                                            {form.errors.password}
                                        </p>
                                    )}
                                </div>

                                {isManagerOrAbove && (
                                    <div>
                                        <label className="mb-1 block text-xs font-medium text-muted-foreground">
                                            PIN Otorisasi 6-Digit
                                        </label>
                                        <input
                                            type="password"
                                            inputMode="numeric"
                                            maxLength={6}
                                            value={form.data.pin}
                                            onChange={(e) =>
                                                form.setData(
                                                    'pin',
                                                    e.target.value.replace(/\D/g, '').slice(0, 6),
                                                )
                                            }
                                            placeholder={
                                                editingUser?.has_pin
                                                    ? 'Kosongkan jika tetap'
                                                    : '6 digit angka'
                                            }
                                            className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle px-3.5 font-mono text-sm outline-none focus:border-primary focus:bg-card"
                                        />
                                        {form.errors.pin && (
                                            <p className="mt-1 text-xs text-rose-600">
                                                {form.errors.pin}
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>

                            <p className="rounded-xl bg-surface-subtle px-3 py-2 text-[11px] text-muted-foreground">
                                {isManagerOrAbove
                                    ? 'PIN 6-digit dipakai Manajer/Super Admin untuk menyetujui Void, Retur, & Override Plafon Kasbon di layar kasir.'
                                    : 'Role Pegawai/Kasir tidak memerlukan PIN (cukup login dengan Username & Kata Sandi).'}
                            </p>

                            {editingUser && (
                                <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs font-medium text-foreground">
                                    <input
                                        type="checkbox"
                                        checked={form.data.is_active}
                                        onChange={(e) =>
                                            form.setData('is_active', e.target.checked)
                                        }
                                        className="h-4 w-4 accent-primary"
                                    />
                                    <span>Akun aktif dapat masuk</span>
                                </label>
                            )}

                            <div className="flex justify-end gap-2 pt-3">
                                <button
                                    type="button"
                                    onClick={() => setModalOpen(false)}
                                    className="h-10 rounded-full border border-border px-4 text-sm font-medium text-foreground hover:bg-surface-subtle"
                                >
                                    Batal
                                </button>
                                <button
                                    type="submit"
                                    disabled={form.processing}
                                    className="h-10 rounded-full bg-nav-active px-5 text-sm font-medium text-nav-active-foreground hover:opacity-90"
                                >
                                    Simpan
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </AppShell>
    );
}
