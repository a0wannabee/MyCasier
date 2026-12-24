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

export interface StockReceiptItemSummary {
    id: number;
    product_id: number;
    product_name: string | null;
    product_sku: string | null;
    unit_code: string | null;
    qty_input: string;
    conversion_factor: string;
    save_conversion_as_default: boolean;
    base_qty_added: string;
    unit_buy_price: string;
    line_discount: string;
    subtotal: string;
    net_base_buy_cost: string;
    prev_avg_cost?: string | null;
    new_avg_cost?: string | null;
    prev_base_sell_price: string | null;
    confirmed_base_sell_price: string;
    sell_price_changed: boolean;
    unit_sell_price_updates: Array<{
        product_unit_id: number;
        old: string;
        new: string;
    }> | null;
}

export interface StockReceiptSummary {
    id: number;
    receipt_number: string;
    source_type: 'manual' | 'excel' | 'ai_receipt' | string;
    supplier_invoice_no: string | null;
    invoice_date: string;
    status: string;
    has_price_or_cost_alert: boolean;
    total_amount: string;
    notes: string | null;
    committed_at: string | null;
    supplier: { id: number; name: string } | null;
    creator: { id: number; name: string } | null;
    items: StockReceiptItemSummary[];
}

export interface StockMovementSummary {
    id: number;
    product_name: string | null;
    unit_code: string | null;
    movement_type: string;
    qty_change: string;
    balance_before: string;
    balance_after: string;
    unit_cost?: string;
    notes: string | null;
    creator_name: string | null;
    created_at: string | null;
}

export interface ExcelMatchedRow {
    row_number: number;
    sku_or_barcode: string | null;
    product_name: string;
    unit_code: string;
    conversion_factor: string | null;
    qty_input: string;
    unit_buy_price: string;
    line_discount: string;
    warnings: string[];
    matched_product_id: number | null;
    matched_product_name: string | null;
    matched_product_unit_id: number | null;
    matched_conversion_factor: string;
    current_base_sell_price: string;
}

export interface ExcelPreviewResponse {
    engine: string;
    headers_detected: string[];
    total_rows: number;
    valid_rows: ExcelMatchedRow[];
    warning_rows: ExcelMatchedRow[];
    error_rows: Array<{
        row_number: number;
        raw_name: string;
        message: string;
    }>;
    source_file_path: string;
}

export interface AiCandidateProduct {
    product_id: number;
    product_name: string;
    sku: string;
    score: number;
}

export interface AiExtractedItem {
    raw_ocr_text: string;
    qty_input: string;
    raw_unit: string | null;
    unit_buy_price: string;
    line_discount: string;
    subtotal: string;
    matched_product_id: number | null;
    matched_product_name: string | null;
    matched_product_unit_id: number | null;
    matched_unit_code: string | null;
    confidence_score: number;
    match_status: 'exact_alias' | 'high_confidence' | 'needs_review' | 'new_product';
    top_candidates: AiCandidateProduct[];
}

export interface AiExtractionResponse {
    engine: string;
    archived_webp_path: string;
    image_url: string;
    supplier_name: string | null;
    supplier_invoice_no: string | null;
    invoice_date: string | null;
    items: AiExtractedItem[];
    raw_extraction: Record<string, unknown>;
}

export interface AiConfigSummary {
    provider: string;
    model: string;
    has_api_key: boolean;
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
