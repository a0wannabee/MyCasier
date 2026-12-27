const MUTE_STORAGE_KEY = 'mycasier_scanner_mute';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') {
        return null;
    }
    const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
    if (!Ctor) {
        return null;
    }
    if (!sharedAudioCtx) {
        sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
        void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
}

export function isScannerMuted(): boolean {
    if (typeof window === 'undefined') {
        return false;
    }
    try {
        return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
    } catch {
        return false;
    }
}

export function setScannerMuted(muted: boolean): void {
    if (typeof window === 'undefined') {
        return;
    }
    try {
        if (muted) {
            window.localStorage.setItem(MUTE_STORAGE_KEY, '1');
        } else {
            window.localStorage.removeItem(MUTE_STORAGE_KEY);
        }
    } catch {
        // Ignore storage quota errors
    }
}

/**
 * Short crisp supermarket laser beep (100% offline Web Audio API, zero external assets).
 */
export function playScanSuccessBeep(): void {
    if (isScannerMuted()) {
        return;
    }
    const ctx = getAudioContext();
    if (!ctx) {
        return;
    }

    try {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(1880, now);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.16, now + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.08);
    } catch {
        // Ignore autoplay restrictions
    }
}

/**
 * Distinct two-tone low warning buzz when barcode is unknown, duplicate, or blocked.
 */
export function playScanErrorBeep(): void {
    if (isScannerMuted()) {
        return;
    }
    const ctx = getAudioContext();
    if (!ctx) {
        return;
    }

    try {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.setValueAtTime(230, now + 0.09);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.2, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.2);
    } catch {
        // Ignore autoplay restrictions
    }
}
