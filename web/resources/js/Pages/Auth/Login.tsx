import { BrandLogo } from '@/Components/BrandLogo';
import { Head, useForm } from '@inertiajs/react';
import { Eye, EyeOff, Lock, Moon, Sun, User } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

export default function Login() {
    const [showPassword, setShowPassword] = useState(false);
    const [isDark, setIsDark] = useState(false);

    const { data, setData, post, processing, errors } = useForm({
        username: '',
        password: '',
        remember: true,
    });

    useEffect(() => {
        setIsDark(document.documentElement.classList.contains('dark'));
    }, []);

    const toggleTheme = () => {
        const next = !isDark;
        setIsDark(next);
        document.documentElement.classList.toggle('dark', next);
        try {
            localStorage.setItem('mycasier-theme', next ? 'dark' : 'light');
        } catch {
            // ignore
        }
    };

    const handleSubmit = (e: FormEvent) => {
        e.preventDefault();
        post('/login');
    };

    const fillDemo = (username: string) => {
        setData({
            username,
            password: 'password123',
            remember: true,
        });
    };

    return (
        <div className="relative flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
            <Head title="Masuk" />

            <button
                type="button"
                onClick={toggleTheme}
                aria-label="Ganti tema"
                className="absolute right-5 top-5 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-surface-subtle"
            >
                {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>

            <div className="w-full max-w-[420px]">
                <div className="mb-7 flex flex-col items-center text-center">
                    <BrandLogo size="lg" />
                    <p className="mt-2.5 text-sm text-muted-foreground">
                        Masuk ke terminal kasir & manajemen toko Anda
                    </p>
                </div>

                <div className="bento-card p-6 sm:p-7">
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="space-y-1.5">
                            <label
                                htmlFor="username"
                                className="text-xs font-medium text-muted-foreground"
                            >
                                Username
                            </label>
                            <div className="relative">
                                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                                <input
                                    id="username"
                                    type="text"
                                    autoFocus
                                    autoComplete="username"
                                    value={data.username}
                                    onChange={(e) => setData('username', e.target.value)}
                                    placeholder="superadmin / manajer / kasir"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle pl-10 pr-3.5 text-sm text-foreground outline-none transition-colors focus:border-primary focus:bg-card"
                                />
                            </div>
                            {errors.username && (
                                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                    {errors.username}
                                </p>
                            )}
                        </div>

                        <div className="space-y-1.5">
                            <label
                                htmlFor="password"
                                className="text-xs font-medium text-muted-foreground"
                            >
                                Kata Sandi
                            </label>
                            <div className="relative">
                                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                                <input
                                    id="password"
                                    type={showPassword ? 'text' : 'password'}
                                    autoComplete="current-password"
                                    value={data.password}
                                    onChange={(e) => setData('password', e.target.value)}
                                    placeholder="••••••••"
                                    className="h-11 w-full rounded-[14px] border border-border bg-surface-subtle pl-10 pr-10 text-sm text-foreground outline-none transition-colors focus:border-primary focus:bg-card"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword((prev) => !prev)}
                                    aria-label="Tampilkan kata sandi"
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                                >
                                    {showPassword ? (
                                        <EyeOff className="h-4 w-4" />
                                    ) : (
                                        <Eye className="h-4 w-4" />
                                    )}
                                </button>
                            </div>
                            {errors.password && (
                                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                    {errors.password}
                                </p>
                            )}
                        </div>

                        <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-muted-foreground">
                            <input
                                type="checkbox"
                                checked={data.remember}
                                onChange={(e) => setData('remember', e.target.checked)}
                                className="h-4 w-4 rounded border-border accent-primary"
                            />
                            <span>Tetap masuk di perangkat ini</span>
                        </label>

                        <button
                            type="submit"
                            disabled={processing}
                            className="mt-2 flex h-11 w-full items-center justify-center rounded-full bg-nav-active text-sm font-medium text-nav-active-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                            {processing ? 'Memproses...' : 'Masuk ke MyCasier'}
                        </button>
                    </form>

                    {/* Quick Dev Account Switcher for Easy RBAC Testing */}
                    <div className="mt-6 border-t border-border pt-4">
                        <p className="mb-2.5 text-center text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                            Isi Cepat Akun Uji RBAC (PIN Manajer: 123456)
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                            <button
                                type="button"
                                onClick={() => fillDemo('superadmin')}
                                className="rounded-xl border border-border bg-surface-subtle px-2 py-2 text-xs font-medium text-foreground transition-colors hover:bg-card"
                            >
                                Super Admin
                            </button>
                            <button
                                type="button"
                                onClick={() => fillDemo('manajer')}
                                className="rounded-xl border border-border bg-surface-subtle px-2 py-2 text-xs font-medium text-foreground transition-colors hover:bg-card"
                            >
                                Manajer
                            </button>
                            <button
                                type="button"
                                onClick={() => fillDemo('kasir')}
                                className="rounded-xl border border-border bg-surface-subtle px-2 py-2 text-xs font-medium text-foreground transition-colors hover:bg-card"
                            >
                                Pegawai
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
