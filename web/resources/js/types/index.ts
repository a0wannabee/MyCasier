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

export interface SharedPageProps {
    appName: string;
    store: StoreSummary | null;
    auth: {
        user: AuthUser | null;
    };
    currentRoute: string;
    [key: string]: unknown;
}
