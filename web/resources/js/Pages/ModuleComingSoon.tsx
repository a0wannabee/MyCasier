import { BentoCard } from '@/Components/ui/BentoCard';
import { AppShell } from '@/Layouts/AppShell';
import { Head, Link } from '@inertiajs/react';
import { ArrowLeft, CalendarClock } from 'lucide-react';

interface ModuleComingSoonProps {
    title: string;
    schedule: string;
    description: string;
}

export default function ModuleComingSoon({
    title,
    schedule,
    description,
}: ModuleComingSoonProps) {
    return (
        <AppShell>
            <Head title={title} />

            <div className="mx-auto max-w-2xl py-8">
                <BentoCard className="p-8 text-center">
                    <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-primary">
                        <CalendarClock className="h-6 w-6" />
                    </div>
                    <span className="inline-flex rounded-full border border-border bg-surface-subtle px-3 py-1 text-xs font-medium text-muted-foreground">
                        Jadwal Sprint: {schedule}
                    </span>
                    <h1 className="mt-3 text-2xl font-medium tracking-[-0.02em] text-foreground">
                        {title}
                    </h1>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                        {description}
                    </p>
                    <div className="mt-6">
                        <Link
                            href="/"
                            className="inline-flex items-center gap-2 rounded-full bg-nav-active px-5 py-2.5 text-sm font-medium text-nav-active-foreground transition-opacity hover:opacity-90"
                        >
                            <ArrowLeft className="h-4 w-4" />
                            <span>Kembali ke Overview</span>
                        </Link>
                    </div>
                </BentoCard>
            </div>
        </AppShell>
    );
}
