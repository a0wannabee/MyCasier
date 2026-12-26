import { syncMetaCsrfToken } from '@/lib/utils';
import { createInertiaApp, router } from '@inertiajs/react';
import { resolvePageComponent } from 'laravel-vite-plugin/inertia-helpers';
import { StrictMode, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';

const appName = import.meta.env.VITE_APP_NAME || 'MyCasier';

router.on('navigate', (event) => {
    syncMetaCsrfToken(event.detail.page.props?.csrf_token);
});

createInertiaApp({
    title: (title) => (title ? `${title} — ${appName}` : appName),
    resolve: async (name) => {
        const mod = await resolvePageComponent(
            `./Pages/${name}.tsx`,
            import.meta.glob<{ default: ComponentType<Record<string, unknown>> }>(
                './Pages/**/*.tsx',
            ),
        );

        return mod.default;
    },
    setup({ el, App, props }) {
        if (!el) {
            return;
        }
        syncMetaCsrfToken(props.initialPage.props?.csrf_token);
        const root = createRoot(el);
        root.render(
            <StrictMode>
                <App {...props} />
            </StrictMode>,
        );
    },
    progress: {
        color: '#2563EB',
    },
});
