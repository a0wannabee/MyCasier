import { cn } from '@/lib/utils';

interface DeltaPillProps {
    label: string;
    direction?: 'up' | 'down' | 'neutral';
    className?: string;
}

export function DeltaPill({
    label,
    direction = 'up',
    className,
}: DeltaPillProps) {
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-semibold tabular-nums shadow-[0_4px_14px_rgba(17,19,24,0.08)]',
                className,
            )}
        >
            {direction === 'up' && (
                <span className="text-[10px] leading-none text-emerald-600 dark:text-emerald-400">
                    ▲
                </span>
            )}
            {direction === 'down' && (
                <span className="text-[10px] leading-none text-rose-600 dark:text-rose-400">
                    ▼
                </span>
            )}
            <span className="text-foreground">{label}</span>
        </span>
    );
}
