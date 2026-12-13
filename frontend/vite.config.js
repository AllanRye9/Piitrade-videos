import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// https://vitejs.dev/config/
export default defineConfig({
    plugins: [react()],
    // Transpile down to a target that still covers older-but-common
    // mobile browsers (e.g. Safari on a few-year-old iPhone) instead of
    // Vite's default "evergreen only" esnext-ish target, so the app
    // doesn't ship syntax that silently fails to parse on them.
    build: {
        target: ['es2020', 'safari14'],
        reportCompressedSize: false,
        rollupOptions: {
            output: {
                // React and the router change rarely, so they get their own long-cached file instead of being re-downloaded
                // every time the app's own code changes — and the home page no longer ships the admin area's code with it.
                manualChunks: function (id) {
                    if (!id.includes('node_modules'))
                        return undefined;
                    if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|@remix-run)\//.test(id))
                        return 'react-vendor';
                    if (id.includes('lucide-react'))
                        return 'icons';
                    return undefined;
                },
            },
        },
    },
    server: {
        host: true,
        port: 5173,
        proxy: {
            '/api': { target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:4000', changeOrigin: true },
            '/uploads': { target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:4000', changeOrigin: true },
        },
    },
});
