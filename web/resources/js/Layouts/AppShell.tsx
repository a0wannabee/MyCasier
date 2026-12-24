import { BrandLogo } from '@/Components/BrandLogo';
import { cn } from '@/lib/utils';
import type { SharedPageProps } from '@/types';
import { Link, usePage } from '@inertiajs/react';
import {
    BarChart3,
    Bell,
    BookOpen,
    Box,
    LayoutGrid,
    Moon,
    PackagePlus,
    Search,
    Settings,
    ShoppingCart,
    Sun,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

interface NavItem {
    key: string;
    label: string;
    href: string;
    icon: typeof LayoutGrid;
    mobilePrimary?: boolean;
}

const NAV_ITEMS: NavItem[] = [
    { key: 'overview', label: 'Overview', href: '/', icon: LayoutGrid, mobilePrimary: true },
    { key: 'pos', label: 'Kasir', href: '/pos', icon: ShoppingCart, mobilePrimary: true },
    { key: 'stock-in', label: 'Stok Masuk', href: '/stock-in', icon: PackagePlus, mobilePrimary: true },
    { key: 'products', label: 'Produk', href: '/products', icon: Box },
    { key: 'kasbon', label: 'Kasbon', href: '/kasbon', icon: BookOpen, mobilePrimary: true },
    { key: 'finance', label: 'Keuangan', href: '/finance', icon: BarChart3, mobilePrimary: true },
    { key: 'settings', label: 'Pengaturan', href: '/settings', icon: Settings },
];

interface AppShellProps {
    children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
    const { auth, currentRoute } = usePage<SharedPageProps>().props;
    const [isDark, setIsDark] = useState(false);

    useEffect(() => {
        setIsDark(document.documentElement.classList.contains('dark'));
    }, []);

    const toggleTheme = () => {
        const nextDark = !isDark;
        setIsDark(nextDark);
        document.documentElement.classList.toggle('dark', nextDark);
        try {
            localStorage.setItem('mycasier-theme', nextDark ? 'dark' : 'light');
        } catch {
            // ignore storage quota errors
        }
    };

    const mobileNavItems = NAV_ITEMS.filter((item) => item.mobilePrimary);

    return (
        <div className="min-h-screen bg-background text-foreground">
            {/* Top Navigation Bar (Desktop & Tablet — Reference Style) */}
            <header className="sticky top-0 z-30 border-b border-border/60 bg-background/85 backdrop-blur-md">
                <div className="mx-auto flex h-16 max-w-[1380px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
                    {/* Brand Logo (Adapted from Reference, tanpa subtitle nama toko) */}
                    <Link
                        href="/"
                        className="group flex shrink-0 items-center focus:outline-none"
                    >
                        <BrandLogo size="md" />
                    </Link>

                    {/* Center Horizontal Pill Tabs (Desktop & Tablet) */}
                    <nav
                        aria-label="Navigasi utama"
                        className="hidden items-center gap-1 overflow-x-auto py-1 md:flex"
                    >
                        {NAV_ITEMS.map((item) => {
                            const isActive = currentRoute === item.key;

                            return (
                                <Link
                                    key={item.key}
                                    href={item.href}
                                    className={cn(
                                        'whitespace-nowrap rounded-full px-4 py-1.5 text-[13.5px] font-medium transition-all',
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
                    <div className="flex shrink-0 items-center gap-2">
                        <button
                            type="button"
                            aria-label="Pencarian cepat"
                            className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-surface-subtle"
                        >
                            <Search className="h-4 w-4" />
                        </button>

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

                        {/* User Avatar with Warm Gradient Ring */}
                        <div
                            title={
                                auth.user
                                    ? `${auth.user.name} (${auth.user.roleName})`
                                    : 'Super Admin (Mode Dev Hari 1)'
                            }
                            className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-tr from-amber-400 via-rose-500 to-blue-600 p-[2px]"
                        >
                            <div className="flex h-full w-full items-center justify-center rounded-full bg-card text-xs font-semibold text-foreground">
                                {auth.user
                                    ? auth.user.name.slice(0, 2).toUpperCase()
                                    : 'SA'}
                            </div>
                        </div>
                    </div>
                </div>
            </header>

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
        </div>
    );
}
