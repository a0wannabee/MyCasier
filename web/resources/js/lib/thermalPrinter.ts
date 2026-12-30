export type PrinterTransport = 'none' | 'webusb' | 'webbluetooth' | 'webserial';

export interface PrinterConnectionState {
    connected: boolean;
    transport: PrinterTransport;
    deviceName: string | null;
}

export interface PrinterCapabilities {
    webUsb: boolean;
    webBluetooth: boolean;
    webSerial: boolean;
    isSecureContext: boolean;
}

interface UsbEndpointLike {
    endpointNumber: number;
    direction: string;
}

interface UsbAlternateLike {
    alternateSetting?: number;
    interfaceClass: number;
    endpoints: UsbEndpointLike[];
}

interface UsbInterfaceLike {
    interfaceNumber: number;
    alternates: UsbAlternateLike[];
}

interface UsbConfigurationLike {
    interfaces: UsbInterfaceLike[];
}

interface UsbDeviceLike {
    productName?: string;
    opened: boolean;
    configuration: UsbConfigurationLike | null;
    open(): Promise<void>;
    close(): Promise<void>;
    selectConfiguration(configurationValue: number): Promise<void>;
    claimInterface(interfaceNumber: number): Promise<void>;
    selectAlternateInterface?(
        interfaceNumber: number,
        alternateSetting: number,
    ): Promise<void>;
    transferOut(endpointNumber: number, data: Uint8Array): Promise<unknown>;
}

interface BluetoothCharacteristicLike {
    properties: { write?: boolean; writeWithoutResponse?: boolean };
    writeValue?(value: Uint8Array): Promise<void>;
    writeValueWithoutResponse?(value: Uint8Array): Promise<void>;
}

interface BluetoothServiceLike {
    getCharacteristics(): Promise<BluetoothCharacteristicLike[]>;
}

interface BluetoothGattLike {
    connected: boolean;
    connect(): Promise<BluetoothGattLike>;
    disconnect(): void;
    getPrimaryServices(): Promise<BluetoothServiceLike[]>;
}

interface BluetoothDeviceLike {
    name?: string;
    gatt?: BluetoothGattLike;
}

interface SerialPortLike {
    readable?: ReadableStream<Uint8Array> | null;
    writable?: WritableStream<Uint8Array> | null;
    open(options: { baudRate: number }): Promise<void>;
    close(): Promise<void>;
    getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

type NavigatorWithHardware = Navigator & {
    usb?: {
        requestDevice(options: {
            filters: Array<Record<string, number>>;
        }): Promise<UsbDeviceLike>;
    };
    bluetooth?: {
        requestDevice(options: {
            acceptAllDevices?: boolean;
            optionalServices?: string[];
        }): Promise<BluetoothDeviceLike>;
    };
    serial?: {
        requestPort(): Promise<SerialPortLike>;
    };
};

// Broad thermal printer BLE service UUID roster (H58, Jieli AC632N, RPP02N, Eppos, Panda, Xprinter, Gprinter, HM-10, Nordic UART)
const BLE_PRINTER_SERVICES = [
    '000018f0-0000-1000-8000-00805f9b34fb',
    '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    '0000ff00-0000-1000-8000-00805f9b34fb',
    '0000fee7-0000-1000-8000-00805f9b34fb',
    '0000ae30-0000-1000-8000-00805f9b34fb',
    '0000af30-0000-1000-8000-00805f9b34fb',
    '0000ffe0-0000-1000-8000-00805f9b34fb',
    '0000fff0-0000-1000-8000-00805f9b34fb',
    'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
    '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
    '0000180a-0000-1000-8000-00805f9b34fb',
];

// USB class & common thermal printer vendor filters (H58, Winbond, STMicro, CH340, Xprinter, Epson, Star, Rongta)
const USB_PRINTER_FILTERS: Array<Record<string, number>> = [
    { classCode: 7 },
    { classCode: 255 },
    { vendorId: 0x0416 },
    { vendorId: 0x0483 },
    { vendorId: 0x04b8 },
    { vendorId: 0x0525 },
    { vendorId: 0x0fe6 },
    { vendorId: 0x1504 },
    { vendorId: 0x1a86 },
    { vendorId: 0x28e9 },
    { vendorId: 0x6868 },
];

let activeUsbDevice: UsbDeviceLike | null = null;
let activeUsbEndpoint = 1;
let activeBleDevice: BluetoothDeviceLike | null = null;
let activeBleCharacteristic: BluetoothCharacteristicLike | null = null;
let activeSerialPort: SerialPortLike | null = null;

let currentState: PrinterConnectionState = {
    connected: false,
    transport: 'none',
    deviceName: null,
};

const listeners = new Set<(state: PrinterConnectionState) => void>();

function notify(): void {
    for (const listener of listeners) {
        listener(currentState);
    }
}

export function getPrinterCapabilities(): PrinterCapabilities {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') {
        return {
            webUsb: false,
            webBluetooth: false,
            webSerial: false,
            isSecureContext: false,
        };
    }
    const nav = navigator as NavigatorWithHardware;
    return {
        webUsb: typeof nav.usb !== 'undefined',
        webBluetooth: typeof nav.bluetooth !== 'undefined',
        webSerial: typeof nav.serial !== 'undefined',
        isSecureContext: window.isSecureContext,
    };
}

export function getPrinterConnection(): PrinterConnectionState {
    return currentState;
}

export function subscribePrinter(
    listener: (state: PrinterConnectionState) => void,
): () => void {
    listeners.add(listener);
    listener(currentState);
    return () => {
        listeners.delete(listener);
    };
}

async function clearPreviousConnections(): Promise<void> {
    if (activeUsbDevice?.opened) {
        try {
            await activeUsbDevice.close();
        } catch {
            // ignore
        }
    }
    if (activeBleDevice?.gatt?.connected) {
        try {
            activeBleDevice.gatt.disconnect();
        } catch {
            // ignore
        }
    }
    if (activeSerialPort) {
        try {
            await activeSerialPort.close();
        } catch {
            // ignore
        }
    }
    activeUsbDevice = null;
    activeBleDevice = null;
    activeBleCharacteristic = null;
    activeSerialPort = null;
}

export async function connectUsbPrinter(): Promise<PrinterConnectionState> {
    const nav = navigator as NavigatorWithHardware;
    if (!nav.usb) {
        throw new Error(
            'Browser ini tidak mendukung WebUSB. Gunakan Chrome/Edge pada HTTPS.',
        );
    }

    let device: UsbDeviceLike;
    try {
        device = await nav.usb.requestDevice({
            filters: USB_PRINTER_FILTERS,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('no device selected')) {
            throw new Error(
                'Belum ada printer yang dipilih. Klik dulu nama printer (misal H58 Printer USB) lalu klik Connect.',
            );
        }
        throw err;
    }

    try {
        await clearPreviousConnections();
        await device.open();
        if (!device.configuration) {
            await device.selectConfiguration(1);
        }

        let claimedInterface = 0;
        let claimedAlternate = 0;
        let outEndpoint = 1;
        let foundPrinterClass = false;
        let foundAnyOut = false;

        const interfaces = device.configuration?.interfaces ?? [];
        for (const iface of interfaces) {
            for (const alt of iface.alternates) {
                const ep = alt.endpoints.find((e) => e.direction === 'out');
                if (!ep) continue;
                if (alt.interfaceClass === 7) {
                    claimedInterface = iface.interfaceNumber;
                    claimedAlternate = alt.alternateSetting ?? 0;
                    outEndpoint = ep.endpointNumber;
                    foundPrinterClass = true;
                    break;
                }
                if (!foundAnyOut) {
                    claimedInterface = iface.interfaceNumber;
                    claimedAlternate = alt.alternateSetting ?? 0;
                    outEndpoint = ep.endpointNumber;
                    foundAnyOut = true;
                }
            }
            if (foundPrinterClass) {
                break;
            }
        }

        await device.claimInterface(claimedInterface);
        if (typeof device.selectAlternateInterface === 'function') {
            try {
                await device.selectAlternateInterface(claimedInterface, claimedAlternate);
            } catch {
                // Some printers use default alternate 0 and reject explicit selectAlternateInterface
            }
        }

        activeUsbDevice = device;
        activeUsbEndpoint = outEndpoint;

        currentState = {
            connected: true,
            transport: 'webusb',
            deviceName: device.productName || 'USB Thermal Printer',
        };
        notify();
        return currentState;
    } catch (err) {
        try {
            if (device.opened) {
                await device.close();
            }
        } catch {
            // ignore
        }
        const raw = err instanceof Error ? err.message : String(err);
        if (/access denied|claim|protected|busy/i.test(raw)) {
            throw new Error(
                'Port USB dikunci driver bawaan Windows (usbprint.sys). Solusi: gunakan tombol COM / Serial (Bluetooth), atau Cetak via Browser, atau ganti driver ke WinUSB lewat Zadig.',
            );
        }
        throw new Error(`Gagal membuka printer USB: ${raw}`);
    }
}

export async function connectBluetoothPrinter(): Promise<PrinterConnectionState> {
    const nav = navigator as NavigatorWithHardware;
    if (!nav.bluetooth) {
        throw new Error(
            'Browser ini tidak mendukung WebBluetooth. Gunakan Chrome di Android/Desktop HTTPS.',
        );
    }

    let device: BluetoothDeviceLike;
    try {
        device = await nav.bluetooth.requestDevice({
            acceptAllDevices: true,
            optionalServices: BLE_PRINTER_SERVICES,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/cancel|no device/i.test(msg)) {
            throw new Error(
                'Pemilihan Bluetooth dibatalkan. Di HP Android pastikan Bluetooth & Lokasi (GPS) aktif.',
            );
        }
        throw err;
    }

    if (!device.gatt) {
        throw new Error('Perangkat Bluetooth ini tidak menyediakan layanan BLE GATT.');
    }

    let server: BluetoothGattLike;
    try {
        server = await device.gatt.connect();
    } catch {
        throw new Error(
            'Gagal terhubung BLE GATT. Printer H58 tipe Bluetooth 2.0 (Classic SPP) di Windows bisa pakai tombol "COM / Serial" tanpa driver, atau di Android pastikan Lokasi (GPS) aktif & printer tidak sedang dipakai perangkat lain.',
        );
    }

    try {
        const services = await server.getPrimaryServices();
        let writable: BluetoothCharacteristicLike | null = null;

        for (const service of services) {
            try {
                const chars = await service.getCharacteristics();
                const found =
                    chars.find((c) => c.properties.writeWithoutResponse) ??
                    chars.find((c) => c.properties.write);
                if (found) {
                    writable = found;
                    break;
                }
            } catch {
                // Skip non-readable system services
            }
        }

        if (!writable) {
            server.disconnect();
            throw new Error(
                'Layanan tulis BLE tidak ditemukan pada printer ini. Jika printer menggunakan Bluetooth Classic (SPP), di Windows gunakan tombol "COM / Serial" lalu pilih port Bluetooth COM.',
            );
        }

        await clearPreviousConnections();
        activeBleDevice = device;
        activeBleCharacteristic = writable;

        currentState = {
            connected: true,
            transport: 'webbluetooth',
            deviceName: device.name || 'Bluetooth Thermal Printer',
        };
        notify();
        return currentState;
    } catch (err) {
        if (server.connected) {
            server.disconnect();
        }
        throw err;
    }
}

/**
 * Connects to Bluetooth Classic SPP (Windows Standard Serial over Bluetooth COM port)
 * or USB-to-Serial thermal printers via Chrome/Edge WebSerial API — zero POS-58 driver or Zadig needed!
 */
export async function connectSerialPrinter(
    baudRate = 9600,
): Promise<PrinterConnectionState> {
    const nav = navigator as NavigatorWithHardware;
    if (!nav.serial) {
        throw new Error(
            'WebSerial hanya tersedia di Chrome/Edge Desktop (Windows/macOS/Linux) pada HTTPS.',
        );
    }

    let port: SerialPortLike;
    try {
        port = await nav.serial.requestPort();
    } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/no port selected/i.test(msg)) {
            throw new Error(
                'Belum ada port COM yang dipilih. Pilih "Standard Serial over Bluetooth link (COM...)" lalu klik Connect.',
            );
        }
        throw err;
    }

    // Close any previously open connection BEFORE opening the newly chosen COM port
    await clearPreviousConnections();

    try {
        await port.open({ baudRate });
    } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        if (!/already open/i.test(raw)) {
            throw new Error(
                `Gagal membuka port COM Serial (${raw}). Pastikan printer H58 menyala dan pilih port Bluetooth COM Outgoing yang benar.`,
            );
        }
    }

    if (!port.writable) {
        try {
            await port.close();
        } catch {
            // ignore
        }
        throw new Error(
            'Port COM yang dipilih tidak bisa menerima data tulis (kemungkinan port Bluetooth Incoming). Klik COM / Serial lagi lalu pilih port COM yang satunya.',
        );
    }

    activeSerialPort = port;

    currentState = {
        connected: true,
        transport: 'webserial',
        deviceName: 'Serial / Bluetooth COM Printer',
    };
    notify();
    return currentState;
}

export async function disconnectPrinter(): Promise<void> {
    await clearPreviousConnections();
    currentState = {
        connected: false,
        transport: 'none',
        deviceName: null,
    };
    notify();
}

export async function sendEscPosBytes(bytes: Uint8Array): Promise<void> {
    if (currentState.transport === 'webusb' && activeUsbDevice) {
        await activeUsbDevice.transferOut(activeUsbEndpoint, bytes);
        return;
    }

    if (currentState.transport === 'webbluetooth' && activeBleCharacteristic) {
        // Conservative 100-byte chunks & 22ms pacing so cheap H58/Jieli BLE buffers never drop bytes
        const chunkSize = 100;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            const slice = bytes.slice(offset, offset + chunkSize);
            if (activeBleCharacteristic.writeValueWithoutResponse) {
                await activeBleCharacteristic.writeValueWithoutResponse(slice);
            } else if (activeBleCharacteristic.writeValue) {
                await activeBleCharacteristic.writeValue(slice);
            }
            await new Promise((resolve) => setTimeout(resolve, 22));
        }
        return;
    }

    if (currentState.transport === 'webserial' && activeSerialPort) {
        if (!activeSerialPort.writable) {
            try {
                await activeSerialPort.open({ baudRate: 9600 });
            } catch {
                // ignore if already open
            }
        }
        if (!activeSerialPort.writable) {
            throw new Error(
                'Stream tulis COM Serial tertutup. Klik tombol COM / Serial untuk menyambung ulang ke port Outgoing.',
            );
        }
        const writer = activeSerialPort.writable.getWriter();
        try {
            const chunkSize = 256;
            for (let offset = 0; offset < bytes.length; offset += chunkSize) {
                await writer.write(bytes.slice(offset, offset + chunkSize));
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
        } finally {
            writer.releaseLock();
        }
        return;
    }

    throw new Error(
        'Belum ada printer thermal WebUSB, Bluetooth, atau COM Serial yang tersambung.',
    );
}

/**
 * Universal offline fallback: prints clean thermal layout via hidden browser print iframe.
 */
export function printReceiptViaBrowser(plainText: string, paperWidthMm = 58): void {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const escaped = plainText
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const doc = iframe.contentWindow?.document;
    if (!doc) {
        document.body.removeChild(iframe);
        return;
    }

    doc.open();
    doc.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Struk MyCasier</title>
<style>
@page { size: ${paperWidthMm}mm auto; margin: 2mm; }
body {
    margin: 0;
    padding: 2mm;
    font-family: 'Courier New', Courier, monospace;
    font-size: ${paperWidthMm >= 80 ? '12px' : '11px'};
    line-height: 1.35;
    color: #000;
    background: #fff;
}
pre {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
}
</style>
</head>
<body><pre>${escaped}</pre></body>
</html>`);
    doc.close();

    setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => {
            if (iframe.parentNode) {
                iframe.parentNode.removeChild(iframe);
            }
        }, 1200);
    }, 150);
}
