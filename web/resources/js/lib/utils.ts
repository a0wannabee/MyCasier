import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
    return twMerge(clsx(inputs));
}

export function formatRupiah(amount: number): string {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
    }).format(Math.round(amount));
}

export function formatCost(amount: number): string {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(amount);
}

export function formatQty(qty: number, unitCode: string): string {
    const formatted = new Intl.NumberFormat('id-ID', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 4,
    }).format(qty);

    return `${formatted} ${unitCode}`;
}

export function formatDateTimeWib(
    isoString: string | null | undefined,
    timezone = 'Asia/Jakarta',
): string {
    if (!isoString) {
        return '-';
    }
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) {
        return isoString;
    }
    const abbr =
        timezone === 'Asia/Makassar' ? 'WITA' : timezone === 'Asia/Jayapura' ? 'WIT' : 'WIB';

    const formatted = new Intl.DateTimeFormat('id-ID', {
        timeZone: timezone,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    })
        .format(date)
        .replace(/\./g, ':');

    return `${formatted} ${abbr}`;
}

export function getXsrfCookie(): string | null {
    if (typeof document === 'undefined') {
        return null;
    }
    const match = document.cookie
        .split('; ')
        .find((row) => row.startsWith('XSRF-TOKEN='));
    if (!match) {
        return null;
    }
    try {
        return decodeURIComponent(match.slice('XSRF-TOKEN='.length));
    } catch {
        return null;
    }
}

export function syncMetaCsrfToken(token: unknown): void {
    if (typeof document === 'undefined' || typeof token !== 'string' || !token) {
        return;
    }
    const meta = document.querySelector('meta[name="csrf-token"]');
    if (meta) {
        meta.setAttribute('content', token);
    }
}

export function csrfHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...extra,
    };

    const xsrfCookie = getXsrfCookie();
    if (xsrfCookie) {
        headers['X-XSRF-TOKEN'] = xsrfCookie;
    } else if (typeof document !== 'undefined') {
        const metaToken =
            document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? '';
        if (metaToken) {
            headers['X-CSRF-TOKEN'] = metaToken;
        }
    }

    return headers;
}

export async function csrfFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const extraHeaders = (init.headers as Record<string, string> | undefined) ?? {};
    const doFetch = () =>
        fetch(url, {
            credentials: 'same-origin',
            ...init,
            headers: csrfHeaders(extraHeaders),
        });

    const res = await doFetch();

    // Auto-refresh CSRF cookie once if session token rotated or tab sat idle (HTTP 419)
    if (res.status === 419) {
        try {
            const refreshRes = await fetch('/api/auth/csrf-cookie', {
                method: 'GET',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                },
            });
            if (refreshRes.ok) {
                const refreshJson = (await refreshRes.json()) as { csrf_token?: string };
                syncMetaCsrfToken(refreshJson.csrf_token);
            }
            return await doFetch();
        } catch {
            return res;
        }
    }

    return res;
}
