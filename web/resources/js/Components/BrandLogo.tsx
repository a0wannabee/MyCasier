import { cn } from '@/lib/utils';

interface BrandLogoProps {
    showWordmark?: boolean;
    size?: 'sm' | 'md' | 'lg';
    className?: string;
}

const ICON_SIZES: Record<NonNullable<BrandLogoProps['size']>, string> = {
    sm: 'h-8 w-8',
    md: 'h-9 w-9',
    lg: 'h-12 w-12',
};

const TEXT_SIZES: Record<NonNullable<BrandLogoProps['size']>, string> = {
    sm: 'text-[16px]',
    md: 'text-[18px]',
    lg: 'text-[24px]',
};

export function BrandLogo({
    showWordmark = true,
    size = 'md',
    className,
}: BrandLogoProps) {
    return (
        <span className={cn('inline-flex items-center gap-2.5 select-none', className)}>
            <svg
                viewBox="0 0 64 60"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className={cn(
                    ICON_SIZES[size],
                    'shrink-0 transition-transform duration-200 group-hover:scale-[1.03]',
                )}
                aria-hidden="true"
            >
                {/* Cashier Head (Primary Royal Cobalt) */}
                <circle
                    cx="40"
                    cy="14.5"
                    r="10.5"
                    className="fill-[#2563EB] dark:fill-[#3B82F6]"
                />

                {/* Cashier Shoulders / Shirt (Soft Sky Blue — harmonizes with Bento theme) */}
                <path
                    d="M23 44C23 33.8 29.8 27.5 40 27.5C50.2 27.5 57 33.8 57 44V50.5C57 53.5 54.5 56 51.5 56H28.5C25.5 56 23 53.5 23 50.5V44Z"
                    className="fill-[#60A5FA] dark:fill-[#1D4ED8]"
                />

                {/* Cashier Neck Cutout */}
                <path
                    d="M34.2 27.5C35.8 29.8 37.8 30.8 40 30.8C42.2 30.8 44.2 29.8 45.8 27.5"
                    fill="var(--background)"
                />

                {/* Cashier Apron (Vibrant Emerald — matches Cash progress & Transaction dots) */}
                <path
                    d="M30.5 29.4L34.5 28.4V38H45.5V28.4L49.5 29.4V56H30.5V29.4Z"
                    className="fill-[#16A34A] dark:fill-[#22C55E]"
                />

                {/* Cash Register Knockout Outline (Clean separation in Light & Dark) */}
                <path
                    d="M15 24.5C15 22 17 20 19.5 20H27.5C30 20 32 22 32 24.5V29.5C32 32 30 34 27.5 34H25.8V36.5H29C32.5 36.5 34.4 39.2 35.6 42.3L36.5 44.5H39.5C41.7 44.5 43.5 46.3 43.5 48.5V52.5C43.5 54.7 41.7 56.5 39.5 56.5H12.5C9.5 56.5 7 54 7 51V42.5C7 39.2 9.7 36.5 13 36.5H21.2V34H19.5C17 34 15 32 15 29.5V24.5Z"
                    className="fill-[#18181B] stroke-background dark:fill-[#0F172A]"
                    strokeWidth="3.2"
                    strokeLinejoin="round"
                />

                {/* Cash Register Body & Pole (Obsidian Charcoal — matches active nav pill) */}
                <path
                    d="M15 24.5C15 22 17 20 19.5 20H27.5C30 20 32 22 32 24.5V29.5C32 32 30 34 27.5 34H25.8V36.5H29C32.5 36.5 34.4 39.2 35.6 42.3L36.5 44.5H39.5C41.7 44.5 43.5 46.3 43.5 48.5V52.5C43.5 54.7 41.7 56.5 39.5 56.5H12.5C9.5 56.5 7 54 7 51V42.5C7 39.2 9.7 36.5 13 36.5H21.2V34H19.5C17 34 15 32 15 29.5V24.5Z"
                    className="fill-[#18181B] dark:fill-[#131B2E] dark:stroke-slate-600/80"
                    strokeWidth="0.9"
                />

                {/* Register Display Screen (Crisp Sky-Blue) */}
                <rect x="18.2" y="23.2" width="10.6" height="7.4" rx="2" fill="#60A5FA" />

                {/* Register Keypad 3x2 Buttons (Ice-Blue + Emerald Enter Key) */}
                <rect x="12" y="42" width="4.4" height="3" rx="1.5" fill="#93C5FD" />
                <rect x="18.3" y="42" width="4.4" height="3" rx="1.5" fill="#93C5FD" />
                <rect x="24.6" y="42" width="4.4" height="3" rx="1.5" fill="#93C5FD" />
                <rect x="12" y="47.2" width="4.4" height="3" rx="1.5" fill="#93C5FD" />
                <rect x="18.3" y="47.2" width="4.4" height="3" rx="1.5" fill="#93C5FD" />
                <rect x="24.6" y="47.2" width="4.4" height="3" rx="1.5" fill="#34D399" />
            </svg>

            {showWordmark && (
                <span
                    className={cn(
                        TEXT_SIZES[size],
                        'font-bold leading-none tracking-[-0.03em]',
                    )}
                >
                    <span className="text-foreground">My</span>
                    <span className="text-primary">Casier</span>
                </span>
            )}
        </span>
    );
}
