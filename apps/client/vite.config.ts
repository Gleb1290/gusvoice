import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { hoverOnly } from './hoverOnly';
import { offlineShell } from './offlineShell';

// Alias the shared workspace package to its TypeScript source so Vite transpiles it
// as part of the app (rather than serving raw .ts from node_modules).
export default defineConfig({
  plugins: [
    react(),
    offlineShell(),
    {
      name: 'public-landing-dev',
      configureServer({ middlewares }) {
        // В веб-образе nginx раздаёт эту папку по /download/. Нативные сборки её не вшивают.
        middlewares.use((req, _res, next) => {
          const path = req.url?.split('?')[0];
          if (path && /^\/g(?:\/|$)/.test(path)) req.url = '/landing/index.html';
          else if (path === '/voice-guest.js') req.url = '/src/voiceGuest/landing.ts';
          else if (req.url?.startsWith('/download/')) req.url = req.url.replace('/download/', '/landing/');
          next();
        });
      },
    },
  ],
  // `:hover` только у мыши: на телефоне касание оставляло подсветку висеть (#212) — подробности в `hoverOnly.ts`.
  css: { postcss: { plugins: [hoverOnly()] } },
  resolve: {
    alias: {
      '@gusvoice/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
    },
  },
  server: {
    host: true,
    port: 5173,
  },
  build: {
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        'voice-guest': fileURLToPath(new URL('./src/voiceGuest/landing.ts', import.meta.url)),
      },
      output: {
        // The statically served landing loads this entry. Its room is a separate lazy chunk.
        entryFileNames: ({ name }) => name === 'voice-guest' ? 'voice-guest.js' : 'assets/[name]-[hash].js',
      },
    },
    // Never inline fonts as data: URIs — the CSP in nginx.conf is `font-src 'self'`, so an inlined face is
    // blocked (console errors, and the tiny fontsource subsets — Cyrillic-ext: ґ є қ ә ү ₴…, Vietnamese —
    // silently fall back to a system font). Other small assets keep Vite's default 4 KiB rule.
    assetsInlineLimit: (filePath) => (/\.(woff2?|ttf|otf|eot)$/i.test(filePath) ? false : undefined),
  },
});
