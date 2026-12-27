import { normalizeBarcode } from '@/lib/barcode';
import { useEffect, useRef } from 'react';

export interface UseBarcodeScannerOptions {
    /**
     * Disable automatically whenever a modal/checkout sheet is open so background scans never mutate cart silently.
     */
    enabled: boolean;
    /**
     * Invoked when a complete rapid HID barcode burst finishes with Enter or Tab.
     */
    onScan: (normalizedBarcode: string, rawBarcode: string) => void;
    /**
     * Optional search <input> element where rapid HID scans should ALSO be intercepted cleanly
     * without double-triggering the search input's manual Enter handler.
     */
    allowInElement?: HTMLElement | null;
    /**
     * Called right after intercepting a scan inside allowInElement so search state can be cleared.
     */
    onClearAllowedElement?: () => void;
    /**
     * Minimum barcode character length (default 6, covers EAN-8, UPC-A, EAN-13, and internal Code128).
     */
    minLength?: number;
    /**
     * Maximum gap (ms) between consecutive HID keystrokes.
     * Set to 95ms (average <= 60ms) so both wired USB (5-15ms) and Bluetooth/2.4GHz HID scanners (35-85ms) work reliably.
     */
    maxInterKeyMs?: number;
}

const IGNORED_MODIFIER_KEYS = new Set([
    'Shift',
    'CapsLock',
    'NumLock',
    'ScrollLock',
    'Dead',
    'Process',
]);

function isEditableInput(el: Element | null): boolean {
    if (!el || !(el instanceof HTMLElement)) {
        return false;
    }
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return true;
    }
    return el.isContentEditable;
}

export function useBarcodeScanner({
    enabled,
    onScan,
    allowInElement = null,
    onClearAllowedElement,
    minLength = 6,
    maxInterKeyMs = 95,
}: UseBarcodeScannerOptions): void {
    const onScanRef = useRef(onScan);
    const onClearRef = useRef(onClearAllowedElement);
    const allowElRef = useRef(allowInElement);

    onScanRef.current = onScan;
    onClearRef.current = onClearAllowedElement;
    allowElRef.current = allowInElement;

    useEffect(() => {
        if (!enabled || typeof window === 'undefined') {
            return;
        }

        let buffer = '';
        let firstKeyTime = 0;
        let lastKeyTime = 0;
        let startedInAllowedInput = false;

        const resetBuffer = () => {
            buffer = '';
            firstKeyTime = 0;
            lastKeyTime = 0;
            startedInAllowedInput = false;
        };

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.altKey || e.metaKey) {
                resetBuffer();
                return;
            }

            if (IGNORED_MODIFIER_KEYS.has(e.key)) {
                return;
            }

            const activeEl = document.activeElement;
            const allowedEl = allowElRef.current;
            const inAllowedInput = Boolean(allowedEl && activeEl === allowedEl);

            if (isEditableInput(activeEl) && !inAllowedInput) {
                resetBuffer();
                return;
            }

            const now = performance.now();

            if (e.key === 'Enter' || e.key === 'Tab') {
                if (buffer.length >= minLength && lastKeyTime > 0 && now - lastKeyTime <= 130) {
                    const avgGap =
                        buffer.length > 1
                            ? (lastKeyTime - firstKeyTime) / (buffer.length - 1)
                            : 0;

                    if (avgGap <= 62) {
                        const raw = buffer;
                        const wasInAllowed = startedInAllowedInput || inAllowedInput;
                        resetBuffer();

                        const normalized = normalizeBarcode(raw);
                        if (normalized) {
                            // Stop Enter from clicking a focused <button> or double-firing search input onKeyDown
                            e.preventDefault();
                            e.stopPropagation();

                            if (wasInAllowed) {
                                onClearRef.current?.();
                            }
                            onScanRef.current(normalized, raw);
                            return;
                        }
                    }
                }
                resetBuffer();
                return;
            }

            if (e.key.length === 1) {
                if (lastKeyTime > 0 && now - lastKeyTime > maxInterKeyMs) {
                    resetBuffer();
                }

                if (buffer.length === 0) {
                    firstKeyTime = now;
                    startedInAllowedInput = inAllowedInput;
                }

                buffer += e.key;
                lastKeyTime = now;
            } else if (e.key !== 'Unidentified') {
                resetBuffer();
            }
        };

        // Capture phase ensures terminating Enter from a USB scanner never clicks a previously focused button
        window.addEventListener('keydown', handleKeyDown, true);
        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
        };
    }, [enabled, minLength, maxInterKeyMs]);
}
