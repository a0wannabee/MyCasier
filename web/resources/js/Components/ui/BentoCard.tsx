import { cn } from '@/lib/utils';
import { MoreHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';

interface BentoCardProps {
    title?: string;
    action?: ReactNode;
    showMoreButton?: boolean;
    onMoreClick?: () => void;
    className?: string;
    children: ReactNode;
}

export function BentoCard({
    title,
    action,
    showMoreButton = false,
    onMoreClick,
    className,
    children,
}: BentoCardProps) {
    return (
        <section className={cn('bento-card p-5 md:p-6', className)}>
            {(title || action || showMoreButton) && (
                <header className="mb-4 flex items-center justify-between gap-3">
                    {title && (
                        <h2 className="text-[15px] font-medium tracking-[-0.01em] text-foreground md:text-[16px]">
                            {title}
                        </h2>
                    )}
                    <div className="flex items-center gap-2">
                        {action}
                        {showMoreButton && (
                            <button
                                type="button"
                                onClick={onMoreClick}
                                aria-label="Opsi kartu"
                                className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
                            >
                                <MoreHorizontal className="h-4 w-4" />
                            </button>
                        )}
                    </div>
                </header>
            )}
            {children}
        </section>
    );
}
