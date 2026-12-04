import { execSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Which commit a reader is running, for the feedback link to quote.
 *
 * CI builds from a detached checkout where the branch name says nothing, and
 * `package.json`'s version never moves, so the commit is the only honest
 * answer. Both CI providers hand it over in the environment; `git` covers a
 * local build, and a source tarball with no git at all still builds.
 */
function buildId(): string {
  const fromCi = process.env.GITHUB_SHA ?? process.env.CF_PAGES_COMMIT_SHA;
  if (fromCi !== undefined && fromCi !== '') return fromCi.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

/**
 * Cloudflare Web Analytics, injected only when a site token is in the
 * environment — which is only in the deploy job. A pull-request build, a local
 * build and `vite dev` therefore ship no beacon at all, so development traffic
 * can never reach the dashboard and nobody has to remember to filter it out.
 *
 * Deliberately a snippet in version control rather than the one-click switch
 * on the Pages dashboard, which injects the same beacon invisibly: this way
 * the fact that the app phones home at all is visible in the diff, reviewable,
 * and covered by the Content-Security-Policy in `public/_headers`. Turning on
 * both would count every visit twice.
 */
function cloudflareAnalytics(token: string | undefined): Plugin {
  return {
    name: 'cloudflare-web-analytics',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (token === undefined || token === '') return html;
        return {
          html,
          tags: [
            {
              tag: 'script',
              // The beacon tracks client-side route changes on its own (its
              // `spa` option defaults to watching the History API), which is
              // what this app does — every parsha is a pushState away.
              attrs: {
                defer: true,
                src: 'https://static.cloudflareinsights.com/beacon.min.js',
                'data-cf-beacon': JSON.stringify({ token }),
              },
              injectTo: 'body',
            },
          ],
        };
      },
    },
  };
}

export default defineConfig({
  define: { __BUILD__: JSON.stringify(buildId()) },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  plugins: [
    react(),
    tailwindcss(),
    cloudflareAnalytics(process.env.CF_BEACON_TOKEN),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'fonts/*.woff2', 'fonts/*.woff'],
      manifest: {
        name: 'Shnayim Mikra',
        short_name: 'Shnayim',
        description:
          'Read the weekly parsha shnayim mikra v’echad targum — twice in Hebrew, once in Targum, with Rashi and translation.',
        theme_color: '#1c1917',
        background_color: '#fafaf9',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff,woff2}'],
        // Text data is content-addressed by filename (.v1.json) and never mutates.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/data/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'torah-text-v1',
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    target: 'es2022',
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks: { react: ['react', 'react-dom'] },
      },
    },
  },
});
