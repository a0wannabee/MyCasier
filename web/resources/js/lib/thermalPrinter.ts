export type PrinterTransport = 'none' | 'webusb' | 'webbluetooth';

export interface PrinterConnectionState {
    connected: boolean;
    transport: PrinterTransport;
    deviceName: string | null;
}

export interface PrinterCapabilities {
    webUsb: boolean;
    webBluetooth: boolean;
    isSecureContext: boolean;
}

interface UsbEndpointLike {
    endpointNumber: number;
    direction: string;
}

interface UsbAlternateLike {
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

type NavigatorWithHardware = Navigator & {
    usb?: {
        requestDevice(options: { filters: Array<Record<string, number>> }): Promise<UsbDeviceLike>;
    };
    bluetooth?: {
        requestDevice(options: {
            acceptAllDevices?: boolean;
            optionalServices?: string[];
        }): Promise<BluetoothDeviceLike>;
    };
};

const BLE_PRINTER_SERVICES = [
    '000018f0-0000-1000-8000-00805f9b34fb',
    '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    '0000ff00-0000-1000-8000-00805f9b34fb',
];

let activeUsbDevice: UsbDeviceLike | null = null;
let activeUsbEndpoint = 1;
let activeBleDevice: BluetoothDeviceLike | null = null;
let activeBleCharacteristic: BluetoothCharacteristicLike | null = null;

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
        return { webUsb: false, webBluetooth: false, isSecureContext: false };
    }
    const nav = navigator as NavigatorWithHardware;
    return {
        webUsb: typeof nav.usb !== 'undefined',
        webBluetooth: typeof nav.bluetooth !== 'undefined',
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

export async function connectUsbPrinter(): Promise<PrinterConnectionState> {
    const nav = navigator as NavigatorWithHardware;
    if (!nav.usb) {
        throw new Error('Browser ini tidak mendukung WebUSB. Gunakan Chrome/Edge pada HTTPS.');
    }

    const device = await nav.usb.requestDevice({
        filters: [{ classCode: 7 }], // USB Printer Class
    });

    await device.open();
    if (!device.configuration) {
        await device.selectConfiguration(1);
    }

    let claimedInterface = 0;
    let outEndpoint = 1;

    const interfaces = device.configuration?.interfaces ?? [];
    for (const iface of interfaces) {
        for (const alt of iface.alternates) {
            const ep = alt.endpoints.find((e) => e.direction === 'out');
            if (ep) {
                claimedInterface = iface.interfaceNumber;
                outEndpoint = ep.endpointNumber;
                break;
            }
        }
    }

    await device.claimInterface(claimedInterface);
    activeUsbDevice = device;
    activeUsbEndpoint = outEndpoint;
    activeBleDevice = null;
    activeBleCharacteristic = null;

    currentState = {
        connected: true,
        transport: 'webusb',
        deviceName: device.productName || 'USB Thermal Printer',
    };
    notify();
    return currentState;
}

export async function connectBluetoothPrinter(): Promise<PrinterConnectionState> {
    const nav = navigator as NavigatorWithHardware;
    if (!nav.bluetooth) {
        throw new Error('Browser ini tidak mendukung WebBluetooth. Gunakan Chrome di Android/Desktop HTTPS.');
    }

    const device = await nav.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: BLE_PRINTER_SERVICES,
    });

    if (!device.gatt) {
        throw new Error('Perangkat Bluetooth tidak menyediakan GATT server.');
    }

    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();

    let writable: BluetoothCharacteristicLike | null = null;
    for (const service of services) {
        const chars = await service.getCharacteristics();
        const found = chars.find(
            (c) => c.properties.writeWithoutResponse || c.properties.write,
        );
        if (found) {
            writable = found;
            break;
        }
    }

    if (!writable) {
        server.disconnect();
        throw new Error('Karakteristik tulis ESC/POS tidak ditemukan pada printer Bluetooth ini.');
    }

    activeBleDevice = device;
    activeBleCharacteristic = writable;
    activeUsbDevice = null;

    currentState = {
        connected: true,
        transport: 'webbluetooth',
        deviceName: device.name || 'Bluetooth Thermal Printer',
    };
    notify();
    return currentState;
}

export async function disconnectPrinter(): Promise<void> {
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
    activeUsbDevice = null;
    activeBleDevice = null;
    activeBleCharacteristic = null;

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
        // Chunk into 180-byte packets for reliable BLE thermal printer throughput
        const chunkSize = 180;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            const slice = bytes.slice(offset, offset + chunkSize);
            if (activeBleCharacteristic.writeValueWithoutResponse) {
                await activeBleCharacteristic.writeValueWithoutResponse(slice);
            } else if (activeBleCharacteristic.writeValue) {
                await activeBleCharacteristic.writeValue(slice);
            }
            await new Promise((resolve) => setTimeout(resolve, 14));
        }
        return;
    }

    throw new Error('Belum ada printer thermal WebUSB/WebBluetooth yang tersambung.');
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
