import { normalizeBarcode } from '@/lib/barcode';
import { decode1DBarcodeFromImageData } from '@/lib/barcode1dDecoder';
import { cn } from '@/lib/utils';
import { Camera, CheckCircle2, Flashlight, RefreshCw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface NativeBarcodeDetection {
    rawValue?: string;
}

interface NativeBarcodeDetector {
    detect(source: ImageBitmapSource): Promise<NativeBarcodeDetection[]>;
}

interface NativeBarcodeDetectorConstructor {
    new (options?: { formats?: string[] }): NativeBarcodeDetector;
    getSupportedFormats?: () => Promise<string[]>;
}

// Strictly 1D retail formats only (no QR Code), so BPOM/promo QR codes beside EAN-13 are ignored.
const RETAIL_1D_FORMATS = [
    'ean_13',
    'ean_8',
    'upc_a',
    'upc_e',
    'code_128',
    'code_39',
    'itf',
];

export interface BarcodeCameraModalProps {
    open: boolean;
    /**
     * 'continuous': stays open in POS & Stock-In with 1.3s anti-double cooldown per same barcode.
     * 'single': immediately closes on first valid 1D read (used in Product Form barcode field).
     */
    mode: 'continuous' | 'single';
    title?: string;
    lastResolvedLabel?: string | null;
    onDetected: (normalizedBarcode: string) => void;
    onClose: () => void;
}

export function BarcodeCameraModal({
    open,
    mode,
    title,
    lastResolvedLabel,
    onDetected,
    onClose,
}: BarcodeCameraModalProps) {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const onDetectedRef = useRef(onDetected);
    const onCloseRef = useRef(onClose);
    onDetectedRef.current = onDetected;
    onCloseRef.current = onClose;

    const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
    const [torchAvailable, setTorchAvailable] = useState(false);
    const [torchOn, setTorchOn] = useState(false);
    const [engineLabel, setEngineLabel] = useState<'Native 1D' | 'Offline 1D'>('Native 1D');
    const [cameraError, setCameraError] = useState<string | null>(null);
    const [scanCount, setScanCount] = useState(0);
    const [lastCode, setLastCode] = useState<string | null>(null);
    const [flashHit, setFlashHit] = useState(false);

    useEffect(() => {
        if (!open) {
            setScanCount(0);
            setLastCode(null);
            setTorchOn(false);
            setTorchAvailable(false);
            setCameraError(null);
            return;
        }

        let cancelled = false;
        let timerId: number | null = null;
        let lastCodeValue = '';
        let lastCodeTimestamp = 0;
        let pendingFallbackCandidate = '';

        const stopStream = () => {
            if (timerId !== null) {
                window.clearTimeout(timerId);
                timerId = null;
            }
            if (streamRef.current) {
                streamRef.current.getTracks().forEach((t) => t.stop());
                streamRef.current = null;
            }
        };

        const startScanner = async () => {
            setCameraError(null);

            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                setCameraError(
                    'Kamera membutuhkan koneksi HTTPS aman (misal https://mycasier... atau localhost).',
                );
                return;
            }

            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    audio: false,
                    video: {
                        facingMode: { ideal: facingMode },
                        width: { ideal: 1280 },
                        height: { ideal: 720 },
                    },
                });

                if (cancelled) {
                    stream.getTracks().forEach((t) => t.stop());
                    return;
                }

                streamRef.current = stream;
                const track = stream.getVideoTracks()[0];
                if (track && typeof track.getCapabilities === 'function') {
                    const caps = track.getCapabilities() as { torch?: boolean };
                    setTorchAvailable(Boolean(caps?.torch));
                } else {
                    setTorchAvailable(false);
                }

                if (videoRef.current) {
                    videoRef.current.srcObject = stream;
                    await videoRef.current.play().catch(() => {});
                }

                // Resolve native 1D BarcodeDetector or offline TypeScript 1D scanline engine
                let nativeDetector: NativeBarcodeDetector | null = null;
                const DetectorCtor = (
                    window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor }
                ).BarcodeDetector;

                if (DetectorCtor) {
                    try {
                        let formats = RETAIL_1D_FORMATS;
                        if (typeof DetectorCtor.getSupportedFormats === 'function') {
                            const supported = await DetectorCtor.getSupportedFormats();
                            formats = RETAIL_1D_FORMATS.filter((f) => supported.includes(f));
                        }
                        if (formats.length > 0) {
                            nativeDetector = new DetectorCtor({ formats });
                            setEngineLabel('Native 1D');
                        }
                    } catch {
                        nativeDetector = null;
                    }
                }

                if (!nativeDetector) {
                    setEngineLabel('Offline 1D');
                }

                const emitBarcode = (rawDetected: string) => {
                    const normalized = normalizeBarcode(rawDetected);
                    if (!normalized || normalized.length < 6) {
                        return;
                    }

                    const now = performance.now();
                    // 1.3s anti-double cooldown for the SAME barcode; different barcode fires immediately!
                    if (normalized === lastCodeValue && now - lastCodeTimestamp < 1300) {
                        return;
                    }

                    lastCodeValue = normalized;
                    lastCodeTimestamp = now;

                    setLastCode(normalized);
                    setScanCount((c) => c + 1);
                    setFlashHit(true);
                    window.setTimeout(() => setFlashHit(false), 320);

                    onDetectedRef.current(normalized);

                    if (mode === 'single') {
                        stopStream();
                        onCloseRef.current();
                    }
                };

                const tick = async () => {
                    if (cancelled) {
                        return;
                    }

                    const video = videoRef.current;
                    if (video && video.readyState >= 2 && video.videoWidth > 0) {
                        if (nativeDetector) {
                            try {
                                const results = await nativeDetector.detect(video);
                                if (results.length > 0 && results[0].rawValue) {
                                    emitBarcode(results[0].rawValue);
                                }
                            } catch {
                                // Ignore transient frame decode errors
                            }
                        } else {
                            let canvas = canvasRef.current;
                            if (!canvas) {
                                canvas = document.createElement('canvas');
                                canvasRef.current = canvas;
                            }
                            const targetW = Math.min(800, video.videoWidth);
                            const scale = targetW / video.videoWidth;
                            const bandH = Math.max(120, Math.floor(video.videoHeight * 0.45 * scale));
                            canvas.width = targetW;
                            canvas.height = bandH;

                            const ctx = canvas.getContext('2d', { willReadFrequently: true });
                            if (ctx) {
                                const cropY = Math.floor(video.videoHeight * 0.275);
                                const cropH = Math.floor(video.videoHeight * 0.45);
                                ctx.drawImage(
                                    video,
                                    0,
                                    cropY,
                                    video.videoWidth,
                                    cropH,
                                    0,
                                    0,
                                    targetW,
                                    bandH,
                                );
                                const imgData = ctx.getImageData(0, 0, targetW, bandH);
                                const hit = decode1DBarcodeFromImageData(imgData);
                                if (hit) {
                                    if (pendingFallbackCandidate === hit) {
                                        pendingFallbackCandidate = '';
                                        emitBarcode(hit);
                                    } else {
                                        pendingFallbackCandidate = hit;
                                    }
                                }
                            }
                        }
                    }

                    if (!cancelled) {
                        timerId = window.setTimeout(() => {
                            void tick();
                        }, 110);
                    }
                };

                void tick();
            } catch (err) {
                if (!cancelled) {
                    const msg =
                        err instanceof Error && err.name === 'NotAllowedError'
                            ? 'Izin kamera ditolak browser. Klik ikon gembok di address bar lalu izinkan Kamera.'
                            : 'Tidak dapat membuka kamera perangkat. Pastikan kamera tidak sedang dipakai aplikasi lain.';
                    setCameraError(msg);
                }
            }
        };

        void startScanner();

        return () => {
            cancelled = true;
            stopStream();
        };
    }, [open, facingMode, mode]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                onCloseRef.current();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open]);

    const toggleTorch = async () => {
        const track = streamRef.current?.getVideoTracks()[0];
        if (!track) return;
        const next = !torchOn;
        try {
            await track.applyConstraints({
                advanced: [{ torch: next } as MediaTrackConstraintSet],
            });
            setTorchOn(next);
        } catch {
            setTorchAvailable(false);
        }
    };

    if (!open) {
        return null;
    }

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="barcode-camera-modal-title"
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-2 backdrop-blur-xs sm:items-center sm:p-4"
        >
            <div className="w-full max-w-md overflow-hidden rounded-[22px] border border-border bg-card shadow-xl">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-border px-4 py-3">
                    <div className="flex items-center gap-2.5">
                        <div className="flex h-9 w-9 items-center justify-center rounded-[14px] bg-primary/12 text-primary">
                            <Camera className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div>
                            <h3
                                id="barcode-camera-modal-title"
                                className="text-sm font-bold text-foreground"
                            >
                                {title ??
                                    (mode === 'continuous'
                                        ? 'Scan Kamera Beruntun (1D)'
                                        : 'Scan Barcode Kamera')}
                            </h3>
                            <p className="text-[11px] text-muted-foreground">
                                {engineLabel} • Hanya baca barcode garis (abaikan QR BPOM/promo)
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Tutup pemindai kamera"
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface-subtle text-muted-foreground hover:text-foreground"
                    >
                        <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                </div>

                {/* Camera Viewfinder */}
                <div className="relative aspect-4/3 w-full bg-black">
                    {cameraError ? (
                        <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-white">
                            <Camera className="h-8 w-8 text-rose-400" aria-hidden="true" />
                            <p className="text-xs leading-relaxed text-white/90">{cameraError}</p>
                        </div>
                    ) : (
                        <>
                            <video
                                ref={videoRef}
                                width={640}
                                height={480}
                                playsInline
                                muted
                                autoPlay
                                className="h-full w-full object-cover"
                            />
                            {/* 1D Aiming Guide Box */}
                            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                                <div
                                    className={cn(
                                        'relative h-28 w-full max-w-xs rounded-2xl border-2 transition-colors duration-200',
                                        flashHit
                                            ? 'border-emerald-400 bg-emerald-400/15'
                                            : 'border-white/80 bg-black/15',
                                    )}
                                >
                                    <div
                                        className={cn(
                                            'absolute top-1/2 right-3 left-3 h-0.5 -translate-y-1/2 rounded-full',
                                            flashHit ? 'bg-emerald-300' : 'bg-rose-500/90',
                                        )}
                                    />
                                </div>
                            </div>

                            {/* Floating Camera Controls */}
                            <div className="absolute top-3 right-3 flex items-center gap-2">
                                {torchAvailable && (
                                    <button
                                        type="button"
                                        onClick={() => void toggleTorch()}
                                        aria-label={torchOn ? 'Matikan senter kamera' : 'Nyalakan senter kamera'}
                                        title="Senter Kamera"
                                        className={cn(
                                            'flex h-11 w-11 items-center justify-center rounded-full border text-white backdrop-blur-md',
                                            torchOn
                                                ? 'border-amber-400 bg-amber-500/80'
                                                : 'border-white/25 bg-black/50',
                                        )}
                                    >
                                        <Flashlight className="h-4 w-4" aria-hidden="true" />
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() =>
                                        setFacingMode((prev) =>
                                            prev === 'environment' ? 'user' : 'environment',
                                        )
                                    }
                                    aria-label="Ganti kamera depan atau belakang"
                                    title="Ganti Kamera Depan/Belakang"
                                    className="flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-black/50 text-white backdrop-blur-md"
                                >
                                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                                </button>
                            </div>

                            {mode === 'continuous' && scanCount > 0 && (
                                <div className="absolute top-3 left-3 rounded-full bg-emerald-600/90 px-3 py-1 text-[11px] font-bold text-white">
                                    {scanCount}x Terbaca
                                </div>
                            )}
                        </>
                    )}
                </div>

                {/* Footer Status */}
                <div className="space-y-3 p-4">
                    {lastCode ? (
                        <div className="flex items-center gap-2.5 rounded-[14px] border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5">
                            <CheckCircle2
                                className="h-4.5 w-4.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                                aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1">
                                <div className="font-mono text-xs font-bold text-foreground">
                                    {lastCode}
                                </div>
                                <div className="truncate text-[11px] text-muted-foreground">
                                    {lastResolvedLabel ?? 'Berhasil dipindai • Arahkan ke barang berikutnya'}
                                </div>
                            </div>
                        </div>
                    ) : (
                        <p className="text-center text-xs text-muted-foreground">
                            Sejajarkan garis merah mendatar melintasi batang barcode kemasan.
                        </p>
                    )}

                    <button
                        type="button"
                        onClick={onClose}
                        className="h-11 w-full rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95"
                    >
                        {mode === 'continuous' ? 'Selesai Scan' : 'Tutup Kamera'}
                    </button>
                </div>
            </div>
        </div>
    );
}
