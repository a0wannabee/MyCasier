export interface StoreSummary {
    id: number;
    code: string;
    name: string;
    timezone: string;
    primary_hex?: string;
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
    pic_name?: string | null;
    products_supplied?: string | null;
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

export interface InactiveBarcodeItem {
    barcode: string;
    product_id: number;
    product_name: string;
    product_sku: string;
    product_unit_id: number;
    unit_id: number;
    unit_code: string;
    unit_name: string;
    sell_price: string;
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
    arrived_date?: string | null;
    payment_method?: 'cash' | 'credit' | string;
    due_date?: string | null;
    payment_status?: 'paid' | 'partial' | 'unpaid' | string;
    status: string;
    has_price_or_cost_alert: boolean;
    total_amount: string;
    paid_amount?: string;
    remaining_payable?: string;
    notes: string | null;
    committed_at: string | null;
    paid_at?: string | null;
    supplier: {
        id: number;
        name: string;
        pic_name?: string | null;
        phone?: string | null;
    } | null;
    creator: { id: number; name: string } | null;
    items: StockReceiptItemSummary[];
}

export interface PayableSummary {
    total_unpaid: number;
    unpaid_count: number;
    overdue_count: number;
    overdue_total: number;
    next_due_date: string | null;
    next_due_supplier: string | null;
    upcoming: Array<{
        id: number;
        receipt_number: string;
        supplier_invoice_no: string | null;
        supplier_name: string;
        supplier_pic: string | null;
        supplier_phone: string | null;
        invoice_date: string | null;
        arrived_date: string | null;
        due_date: string | null;
        total_amount: string;
        paid_amount: string;
        remaining_amount: string;
        payment_status: 'unpaid' | 'partial' | 'paid' | string;
        is_overdue: boolean;
        days_until_due: number | null;
    }>;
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

export interface CustomerItem {
    id: number;
    code: string;
    name: string;
    phone: string | null;
    address: string | null;
    is_member: boolean;
    member_tier: string | null;
    allow_debt: boolean;
    credit_limit: string;
    current_debt_balance: string;
}

export interface CashDrawerLogItem {
    id: number;
    type: 'cash_in' | 'cash_out' | string;
    amount: string;
    reason: string;
    is_approved?: boolean;
    created_at: string | null;
}

export interface ActiveShiftSummary {
    id: number;
    status: string;
    cashier_name: string;
    opened_at: string | null;
    opening_cash: string;
    completed_count: number;
    voided_count: number;
    qris_sales: string;
    debt_sales: string;
    cash_in: string;
    cash_out: string;
    pending_cash_out?: string;
    drawer_logs: CashDrawerLogItem[];
}

export interface ClosedShiftSummary {
    id: number;
    opened_at: string | null;
    closed_at: string | null;
    opening_cash: string;
    expected_closing_cash: string;
    actual_closing_cash: string;
    cash_difference: string;
    closing_notes: string | null;
    breakdown: {
        opening_cash: string;
        cash_sales: string;
        qris_sales: string;
        debt_sales: string;
        gross_sales: string;
        cash_debt_payments: string;
        cash_refunds: string;
        cash_in: string;
        cash_out: string;
        pending_cash_out?: string;
        expected_closing_cash: string;
        completed_count: number;
        voided_count: number;
    };
}

export interface TransactionReceiptItem {
    id: number;
    product_id: number;
    product_name: string;
    unit_code: string;
    qty: string;
    qty_returned?: string;
    unit_sell_price: string;
    is_member_price: boolean;
    discount_amount: string;
    line_total: string;
}

export interface TransactionReceipt {
    id: number;
    client_uuid: string;
    invoice_number: string;
    status: string;
    shift_status?: string | null;
    can_void?: boolean;
    total_refunded?: string;
    tx_debt_remaining?: string;
    max_monetary_refund?: string;
    void_reason?: string | null;
    voided_at?: string | null;
    transacted_at: string | null;
    cashier_name: string;
    customer: {
        id: number;
        code: string;
        name: string;
        phone: string | null;
        is_member: boolean;
        current_debt_balance: string;
    } | null;
    subtotal: string;
    discount_amount: string;
    tax_amount: string;
    rounding_amount: string;
    grand_total: string;
    payment_method: 'cash' | 'qris_static' | 'debt' | 'split' | string;
    paid_cash: string;
    cash_received: string;
    change_amount: string;
    paid_qris: string;
    qris_buyer_note: string | null;
    debt_amount: string;
    items: TransactionReceiptItem[];
}

export interface ReceiptConfig {
    store_name: string;
    store_address: string;
    store_phone: string;
    paper_width_mm: number;
    header_lines: string[];
    footer_lines: string[];
    show_cashier_name: boolean;
    show_customer_total_debt: boolean;
    auto_kick_drawer_on_cash: boolean;
}

export interface QrisConfig {
    merchant_name: string;
    nmid: string;
    image_url: string | null;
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
