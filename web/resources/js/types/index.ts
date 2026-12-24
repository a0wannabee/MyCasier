export interface StoreSummary {
    id: number;
    code: string;
    name: string;
    timezone: string;
}

export interface AuthUser {
    id: number;
    name: string;
    username: string;
    role: 'super_admin' | 'manager' | 'staff' | string;
    roleName: string;
    canViewCost: boolean;
}

export interface RustHealthStatus {
    online: boolean;
    status: string;
    service?: string;
    version?: string;
    uptime_seconds?: number;
    capabilities?: string[];
    error?: string;
}

export interface SystemStatus {
    databaseDriver: string;
    domainTablesCount: number;
    domainTablesExpected: number;
    storesCount: number;
    rolesCount: number;
    permissionsCount: number;
    usersCount: number;
    unitsCount: number;
    categoriesCount: number;
    cacheDriver: string;
    sessionDriver: string;
    queueDriver: string;
    rustEngine: RustHealthStatus;
}

export interface CategoryItem {
    id: number;
    name: string;
    color_hex: string | null;
    sort_order: number;
    is_active: boolean;
}

export interface UnitItem {
    id: number;
    code: string;
    name: string;
    allow_decimal: boolean;
}

export interface SupplierItem {
    id: number;
    name: string;
    phone: string | null;
    address: string | null;
    notes: string | null;
}

export interface ProductUnitItem {
    id?: number;
    unit_id: number;
    unit_code?: string;
    unit_name?: string;
    allow_decimal?: boolean;
    is_base: boolean;
    conversion_factor: string;
    barcode: string | null;
    sell_price: string;
    member_price?: string | null;
    is_default_pos_unit: boolean;
}

export interface ProductItem {
    id: number;
    sku: string;
    name: string;
    category_id: number | null;
    category: {
        id: number;
        name: string;
        color_hex: string | null;
    } | null;
    base_unit_id: number;
    base_unit: UnitItem | null;
    stock_qty: string;
    min_stock_qty: string;
    avg_cost?: string;
    last_buy_cost?: string;
    is_pinned_pos: boolean;
    allow_negative_stock: boolean;
    is_active: boolean;
    units: ProductUnitItem[];
}

export interface ManagedUserItem {
    id: number;
    name: string;
    username: string;
    email: string | null;
    role_id: number;
    role_slug: string | null;
    role_name: string | null;
    has_pin: boolean;
    is_active: boolean;
    last_login_at: string | null;
}

export interface RoleOption {
    id: number;
    slug: string;
    name: string;
}

export interface SharedPageProps {
    appName: string;
    store: StoreSummary | null;
    auth: {
        user: AuthUser | null;
        permissions: string[];
    };
    flash: {
        success?: string | null;
        error?: string | null;
    };
    currentRoute: string;
    [key: string]: unknown;
}
