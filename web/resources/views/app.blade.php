<!DOCTYPE html>
<html lang="id">
    <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="csrf-token" content="{{ csrf_token() }}" />
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <title inertia>{{ config('app.name', 'MyCasier') }}</title>
        <script>
            (function () {
                try {
                    var theme = localStorage.getItem('mycasier-theme');
                    if (theme === 'dark' || (!theme && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
                        document.documentElement.classList.add('dark');
                    }
                } catch (e) {}
            })();
        </script>
        @viteReactRefresh
        @vite(['resources/css/app.css', 'resources/js/app.tsx'])
        @inertiaHead
    </head>
    <body class="bg-background text-foreground antialiased selection:bg-primary/15 selection:text-primary">
        @inertia
    </body>
</html>
