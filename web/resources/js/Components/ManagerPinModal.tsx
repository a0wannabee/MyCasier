import { cn } from '@/lib/utils';
import { Delete, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';

interface ManagerPinModalProps {
    open: boolean;
    title?: string;
    subtitle?: string;
    requiredPermission: 'pos.void_approve' | 'pos.return_approve' | 'pos.override_debt_limit';
    onClose: () => void;
    onVerified: (approver: { id: number; name: string; role: string }, pin: string) => void;
}

export function ManagerPinModal({
    open,
    title = 'Otorisasi PIN Manajer',
    subtitle = 'Masukkan 6-digit PIN Manajer atau Super Admin untuk melanjutkan aksi ini.',
    requiredPermission,
    onClose,
    onVerified,
}: ManagerPinModalProps) {
    const [pin, setPin] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) {
            setPin('');
            setError(null);
            setLoading(false);
        }
    }, [open]);

    const submitPin = async (value: string) => {
        if (value.length !== 6 || loading) {
            return;
        }

        setLoading(true);
        setError(null);

        try {
            const csrfToken =
                document
                    .querySelector('meta[name="csrf-token"]')
                    ?.getAttribute('content') ?? '';

            const response = await fetch('/api/auth/verify-pin', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'X-CSRF-TOKEN': csrfToken,
                },
                body: JSON.stringify({
                    pin: value,
                    required_permission: requiredPermission,
                }),
            });

            const json = (await response.json()) as {
                verified?: boolean;
                approver?: { id: number; name: string; role: string };
                message?: string;
                errors?: { pin?: string[] };
            };

            if (!response.ok || !json.verified || !json.approver) {
                setError(
                    json.errors?.pin?.[0] ??
                        json.message ??
                        'PIN Manajer tidak valid.',
                );
                setPin('');
                return;
            }

            onVerified(json.approver, value);
            onClose();
        } catch {
            setError('Gagal menghubungi server untuk verifikasi PIN.');
            setPin('');
        } finally {
            setLoading(false);
        }
    };

    const appendDigit = (digit: string) => {
        if (loading || pin.length >= 6) {
            return;
        }
        const next = pin + digit;
        setPin(next);
        setError(null);
        if (next.length === 6) {
            void submitPin(next);
        }
    };

    const backspace = () => {
        if (loading) {
            return;
        }
        setPin((prev) => prev.slice(0, -1));
    };

    useEffect(() => {
        if (!open) {
            return;
        }
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            } else if (/^[0-9]$/.test(e.key)) {
                appendDigit(e.key);
            } else if (e.key === 'Backspace') {
                backspace();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    });

    if (!open) {
        return null;
    }

    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
            <div className="bento-card w-full max-w-sm p-6">
                <div className="mb-4 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-500/12 text-primary">
                            <ShieldCheck className="h-5 w-5" />
                        </span>
                        <div>
                            <h3 className="text-[16px] font-semibold text-foreground">
                                {title}
                            </h3>
                            <p className="text-xs text-muted-foreground">{subtitle}</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Tutup modal PIN"
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-border text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>

                {/* 6 PIN Dots */}
                <div className="my-5 flex items-center justify-center gap-3">
                    {Array.from({ length: 6 }).map((_, idx) => {
                        const filled = idx < pin.length;
                        return (
                            <span
                                key={idx}
                                className={cn(
                                    'flex h-11 w-10 items-center justify-center rounded-xl border font-mono text-lg transition-all',
                                    filled
                                        ? 'border-primary bg-primary/10 text-primary'
                                        : 'border-border bg-surface-subtle text-transparent',
                                )}
                            >
                                •
                            </span>
                        );
                    })}
                </div>

                {error && (
                    <div className="mb-4 rounded-xl bg-rose-500/12 px-3 py-2 text-center text-xs font-medium text-rose-700 dark:text-rose-300">
                        {error}
                    </div>
                )}

                {/* Tactile On-Screen Numpad (48px targets for Tablet/Mobile) */}
                <div className="grid grid-cols-3 gap-2.5">
                    {keys.map((digit) => (
                        <button
                            key={digit}
                            type="button"
                            disabled={loading}
                            onClick={() => appendDigit(digit)}
                            className="flex h-12 items-center justify-center rounded-2xl border border-border bg-surface-subtle font-mono text-lg font-semibold text-foreground transition-colors hover:bg-card active:scale-95"
                        >
                            {digit}
                        </button>
                    ))}
                    <button
                        type="button"
                        disabled={loading}
                        onClick={() => setPin('')}
                        className="flex h-12 items-center justify-center rounded-2xl border border-border bg-card text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-subtle"
                    >
                        Reset
                    </button>
                    <button
                        type="button"
                        disabled={loading}
                        onClick={() => appendDigit('0')}
                        className="flex h-12 items-center justify-center rounded-2xl border border-border bg-surface-subtle font-mono text-lg font-semibold text-foreground transition-colors hover:bg-card active:scale-95"
                    >
                        0
                    </button>
                    <button
                        type="button"
                        disabled={loading}
                        onClick={backspace}
                        aria-label="Hapus digit"
                        className="flex h-12 items-center justify-center rounded-2xl border border-border bg-card text-foreground transition-colors hover:bg-surface-subtle active:scale-95"
                    >
                        <Delete className="h-5 w-5" />
                    </button>
                </div>

                {loading && (
                    <p className="mt-4 text-center text-xs text-muted-foreground">
                        Memverifikasi PIN...
                    </p>
                )}
            </div>
        </div>
    );
}
