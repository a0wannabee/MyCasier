import { formatRupiah } from '@/lib/utils';
import type { QrisConfig } from '@/types';
import { Maximize2, QrCode, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useState } from 'react';

interface QrisFullscreenModalProps {
    open: boolean;
    qrisConfig: QrisConfig;
    amount?: number | null;
    onClose: () => void;
}

export function QrisFullscreenModal({
    open,
    qrisConfig,
    amount = null,
    onClose,
}: QrisFullscreenModalProps) {
    const [scale, setScale] = useState(1);

    useEffect(() => {
        if (!open) {
            setScale(1);
            return;
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    if (!open) {
        return null;
    }

    return (
        <div
            onClick={onClose}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-6"
        >
            <div
                onClick={(e) => e.stopPropagation()}
                className="relative flex max-h-[94vh] w-full max-w-lg flex-col items-center overflow-y-auto rounded-3xl bg-white p-5 text-[#111318] shadow-2xl sm:p-7"
            >
                {/* Top Controls */}
                <div className="mb-3 flex w-full items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-600/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-blue-700">
                        <Maximize2 className="h-3.5 w-3.5" />
                        <span>QRIS Statis Toko</span>
                    </span>

                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => setScale((s) => Math.max(0.8, Number((s - 0.2).toFixed(2))))}
                            title="Perkecil QR"
                            className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200 bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                        >
                            <ZoomOut className="h-4 w-4" />
                        </button>
                        <button
                            type="button"
                            onClick={() => setScale(1)}
                            className="rounded-full border border-zinc-200 bg-zinc-100 px-2.5 py-1 font-mono text-[11px] font-bold text-zinc-700 hover:bg-zinc-200"
                        >
                            {Math.round(scale * 100)}%
                        </button>
                        <button
                            type="button"
                            onClick={() => setScale((s) => Math.min(1.8, Number((s + 0.2).toFixed(2))))}
                            title="Perbesar QR"
                            className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200 bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                        >
                            <ZoomIn className="h-4 w-4" />
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Tutup tampilan QRIS"
                            className="ml-1 flex h-8 w-8 items-center justify-center rounded-full bg-zinc-900 text-white hover:bg-zinc-700"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>
                </div>

                {/* Merchant Identity */}
                <h3 className="text-center text-lg font-extrabold tracking-tight text-zinc-900 sm:text-xl">
                    {qrisConfig.merchant_name}
                </h3>
                <p className="font-mono text-xs text-zinc-500">NMID: {qrisConfig.nmid}</p>

                {/* Crisp High-Contrast QR Container */}
                <div className="my-4 flex w-full items-center justify-center overflow-auto rounded-2xl border-2 border-zinc-200 bg-white p-3">
                    {qrisConfig.image_url ? (
                        <img
                            src={qrisConfig.image_url}
                            alt="QRIS Statis Toko Layar Penuh"
                            style={{
                                transform: `scale(${scale})`,
                                transformOrigin: 'center center',
                            }}
                            className="h-[280px] w-[280px] object-contain transition-transform duration-150 sm:h-[340px] sm:w-[340px]"
                        />
                    ) : (
                        <div className="flex h-64 w-64 flex-col items-center justify-center text-zinc-400">
                            <QrCode className="h-20 w-20 text-zinc-700" />
                            <p className="mt-2 text-center text-xs font-semibold text-zinc-600">
                                Gambar QRIS belum di-upload di menu Pengaturan → HPP & QRIS Statis
                            </p>
                        </div>
                    )}
                </div>

                {/* Bold Customer Amount Display */}
                {amount !== null && amount > 0 && (
                    <div className="w-full rounded-2xl bg-blue-50 px-4 py-3 text-center ring-1 ring-blue-200">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                            Nominal Pembayaran
                        </p>
                        <p className="mt-0.5 font-mono text-2xl font-extrabold tabular-nums text-zinc-900 sm:text-3xl">
                            {formatRupiah(amount)}
                        </p>
                    </div>
                )}

                <p className="mt-3 text-center text-[11px] text-zinc-500">
                    Arahkan kamera m-Banking / e-Wallet ke kode QRIS di atas.
                </p>
            </div>
        </div>
    );
}
