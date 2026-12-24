import { cn } from '@/lib/utils';

interface HatchedProgressBarProps {
    label: string;
    valueText: string;
    percent: number;
    variant: 'green' | 'blue' | 'pink';
}

const VARIANT_CLASSES: Record<HatchedProgressBarProps['variant'], string> = {
    green: 'bg-hatch-green',
    blue: 'bg-hatch-blue',
    pink: 'bg-hatch-pink',
};

export function HatchedProgressBar({
    label,
    valueText,
    percent,
    variant,
}: HatchedProgressBarProps) {
    const clamped = Math.max(4, Math.min(100, percent));

    return (
        <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="text-muted-foreground">{label}</span>
                <span className="font-semibold tabular-nums text-foreground">
                    {valueText}
                </span>
            </div>
            <div className="h-3 w-full overflow-hidden rounded-full bg-surface-subtle">
                <div
                    className={cn(
                        'h-full rounded-full transition-all duration-500',
                        VARIANT_CLASSES[variant],
                    )}
                    style={{ width: `${clamped}%` }}
                />
            </div>
        </div>
    );
}
