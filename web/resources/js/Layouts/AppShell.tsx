import { BrandLogo } from '@/Components/BrandLogo';
import { ManagerPinModal } from '@/Components/ManagerPinModal';
import { cn } from '@/lib/utils';
import type { SharedPageProps } from '@/types';
import { Link, router, usePage } from '@inertiajs/react';
import {
    BarChart3,
    Bell,
    BookOpen,
    Box,
    CheckCircle2,
    LayoutGrid,
    LogOut,
    Moon,
    PackagePlus,
    Search,
    Settings,
    ShieldCheck,
    ShoppingCart,
    Sun,
    Users,
    X,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

interface NavItem {
    key: string;
    label: string;
    href: string;
    icon: typeof LayoutGrid;
    permission?: string;
    mobilePrimary?: boolean;
}

const NAV_ITEMS: NavItem[] = [
    { key: 'overview', label: 'Overview', href: '/', icon: LayoutGrid, permission: 'finance.view_dashboard', mobilePrimary: true },
    { key: 'pos', label: 'Kasir', href: '/pos', icon: ShoppingCart, permission: 'pos.access', mobilePrimary: true },
    { key: 'stock-in', label: 'Stok Masuk', href: '/stock-in', icon: PackagePlus, permission: 'inventory.stock_in', mobilePrimary: true },
    { key: 'products', label: 'Produk', href: '/products', icon: Box, permission: 'products.manage', mobilePrimary: true },
    { key: 'kasbon', label: 'Kasbon', href: '/kasbon', icon: BookOpen, permission: 'pos.access' },
    { key: 'finance', label: 'Keuangan', href: '/finance', icon: BarChart3, permission: 'finance.view_dashboard', mobilePrimary: true },
    { key: 'users', label: 'Pengguna', href: '/users', icon: Users, permission: 'admin.settings' },
    { key: 'settings', label: 'Pengaturan', href: '/settings', icon: Settings, permission: 'admin.settings' },
];

interface AppShellProps {
    children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
    const { auth, flash, currentRoute, store } = usePage<SharedPageProps>().props;
    const [isDark, setIsDark] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const [pinTestOpen, setPinTestOpen] = useState(false);
    const [pinSuccessMsg, setPinSuccessMsg] = useState<string | null>(null);
    const [dismissedFlash, setDismissedFlash] = useState<string | null>(null);

    useEffect(() => {
        setIsDark(document.documentElement.classList.contains('dark'));
    }, []);

    useEffect(() => {
        if (store?.primary_hex && /^#[0-9A-Fa-f]{6}$/.test(store.primary_hex)) {
            document.documentElement.style.setProperty('--primary', store.primary_hex);
        }
    }, [store?.primary_hex]);

    useEffect(() => {
        setDismissedFlash(null);
    }, [flash?.success, flash?.error]);

    const toggleTheme = () => {
        const nextDark = !isDark;
        setIsDark(nextDark);
        document.documentElement.classList.toggle('dark', nextDark);
        try {
            localStorage.setItem('mycasier-theme', nextDark ? 'dark' : 'light');
        } catch {
            // ignore
        }
    };

    const userPermissions = auth.permissions ?? [];
    const visibleNavItems = NAV_ITEMS.filter(
        (item) => !item.permission || userPermissions.includes(item.permission),
    );
    const mobileNavItems = visibleNavItems.filter((item) => item.mobilePrimary).slice(0, 5);

    const activeFlash =
        flash?.error && dismissedFlash !== flash.error
            ? { type: 'error' as const, text: flash.error }
            : flash?.success && dismissedFlash !== flash.success
              ? { type: 'success' as const, text: flash.success }
              : pinSuccessMsg
                ? { type: 'success' as const, text: pinSuccessMsg }
                : null;

    const handleLogout = () => {
        setMenuOpen(false);
        router.post('/logout');
    };

    return (
        <div className="min-h-screen bg-background text-foreground">
            {/* Top Navigation Bar (Desktop & Tablet — Soft Bento Reference Style) */}
            <header className="sticky top-0 z-30 border-b border-border/60 bg-background/85 backdrop-blur-md">
                <div className="mx-auto flex h-16 max-w-[1380px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
                    <Link
                        href={userPermissions.includes('finance.view_dashboard') ? '/' : '/pos'}
                        className="group flex shrink-0 items-center focus:outline-none"
                    >
                        <BrandLogo size="md" />
                    </Link>

                    {/* Center Horizontal Pill Tabs */}
                    <nav
                        aria-label="Navigasi utama"
                        className="hidden items-center gap-1 overflow-x-auto py-1 md:flex"
                    >
                        {visibleNavItems.map((item) => {
                            const isActive = currentRoute === item.key;

                            return (
                                <Link
                                    key={item.key}
                                    href={item.href}
                                    className={cn(
                                        'whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13.5px] font-medium transition-all',
                                        isActive
                                            ? 'bg-nav-active text-nav-active-foreground shadow-sm'
                                            : 'text-muted-foreground hover:bg-surface-subtle hover:text-foreground',
                                    )}
                                >
                                    {item.label}
                                </Link>
                            );
                        })}
                    </nav>

                    {/* Right Circular Utility Buttons */}
                    <div className="relative flex shrink-0 items-center gap-2">
                        <Link
                            href="/products"
                            aria-label="Cari produk"
                            className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-surface-subtle"
                        >
                            <Search className="h-4 w-4" />
                        </Link>

                        <button
                            type="button"
                            onClick={toggleTheme}
                            aria-label="Ganti tema terang/gelap"
                            className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-surface-subtle"
                        >
                            {isDark ? (
                                <Sun className="h-4 w-4 text-amber-400" />
                            ) : (
                                <Moon className="h-4 w-4" />
                            )}
                        </button>

                        <button
                            type="button"
                            aria-label="Notifikasi toko"
                            className="relative flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-surface-subtle"
                        >
                            <Bell className="h-4 w-4" />
                            <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-orange-500 ring-2 ring-card" />
                        </button>

                        {/* User Avatar Dropdown */}
                        <button
                            type="button"
                            onClick={() => setMenuOpen((prev) => !prev)}
                            aria-label="Menu akun"
                            className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-tr from-blue-600 via-sky-400 to-emerald-500 p-[2px]"
                        >
                            <div className="flex h-full w-full items-center justify-center rounded-full bg-card text-xs font-semibold text-foreground">
                                {auth.user
                                    ? auth.user.name.slice(0, 2).toUpperCase()
                                    : 'MC'}
                            </div>
                        </button>

                        {menuOpen && auth.user && (
                            <div className="bento-card absolute right-0 top-12 z-50 w-64 p-3">
                                <div className="border-b border-border pb-2.5">
                                    <p className="truncate text-sm font-semibold text-foreground">
                                        {auth.user.name}
                                    </p>
                                    <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                                        <span>@{auth.user.username}</span>
                                        <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary">
                                            {auth.user.roleName}
                                        </span>
                                    </div>
                                </div>

                                <div className="mt-2 space-y-1">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setMenuOpen(false);
                                            setPinTestOpen(true);
                                        }}
                                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-surface-subtle"
                                    >
                                        <ShieldCheck className="h-4 w-4 text-primary" />
                                        <span>Uji Otorisasi PIN Manajer</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={handleLogout}
                                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
                                    >
                                        <LogOut className="h-4 w-4" />
                                        <span>Keluar</span>
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </header>

            {/* Flash Notification Banner */}
            {activeFlash && (
                <div className="mx-auto max-w-[1380px] px-4 pt-4 sm:px-6 lg:px-8">
                    <div
                        className={cn(
                            'flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm font-medium',
                            activeFlash.type === 'success'
                                ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                                : 'border-rose-500/20 bg-rose-500/10 text-rose-800 dark:text-rose-300',
                        )}
                    >
                        <span className="inline-flex items-center gap-2">
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            <span>{activeFlash.text}</span>
                        </span>
                        <button
                            type="button"
                            onClick={() => {
                                setDismissedFlash(activeFlash.text);
                                setPinSuccessMsg(null);
                            }}
                            aria-label="Tutup notifikasi"
                            className="rounded-full p-1 opacity-70 hover:opacity-100"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>
                </div>
            )}

            {/* Main Content Container */}
            <main className="mx-auto max-w-[1380px] px-4 pb-28 pt-5 sm:px-6 md:pb-10 md:pt-7 lg:px-8">
                {children}
            </main>

            {/* Mobile Floating Bottom Pill Navigation (< 768px) */}
            <nav
                aria-label="Navigasi mobile"
                className="safe-pb fixed inset-x-0 bottom-0 z-40 px-3 pt-2 md:hidden"
            >
                <div className="mx-auto flex max-w-md items-center justify-between rounded-full border border-border bg-card/95 p-1.5 shadow-[0_8px_30px_rgba(17,19,24,0.14)] backdrop-blur-lg">
                    {mobileNavItems.map((item) => {
                        const Icon = item.icon;
                        const isActive = currentRoute === item.key;

                        return (
                            <Link
                                key={item.key}
                                href={item.href}
                                className={cn(
                                    'flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-2 py-1.5 text-[11px] font-medium transition-all',
                                    isActive
                                        ? 'bg-nav-active text-nav-active-foreground shadow-sm'
                                        : 'text-muted-foreground hover:text-foreground',
                                )}
                            >
                                <Icon className="h-4 w-4" />
                                <span className="truncate">{item.label}</span>
                            </Link>
                        );
                    })}
                </div>
            </nav>

            <ManagerPinModal
                open={pinTestOpen}
                requiredPermission="pos.void_approve"
                onClose={() => setPinTestOpen(false)}
                onVerified={(approver) =>
                    setPinSuccessMsg(
                        `PIN terverifikasi atas nama ${approver.name} (${approver.role}). Tercatat di Audit Log.`,
                    )
                }
            />
        </div>
    );
}
