import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import pkg from './package.json' with { type: 'json' }

// `--mode cloud` builds the version served by the Cloudflare Worker.
export default defineConfig(({ mode }) => ({
  // Relative, so one build works at /any-repo-name/, on a custom domain, or from a local folder server.
  base: process.env.BASE_PATH ?? './',
  // Shown on the home screen and in Settings.
  define: { 'import.meta.env.VITE_VERSION': JSON.stringify(pkg.version) },
  build: { target: 'es2022', outDir: mode === 'cloud' ? 'dist-cloud' : 'dist' },
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectRegister: false,
      injectManifest: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'], globIgnores: ['404.html'] },
      manifest: {
        id: './',
        name: 'Disc Putt Score',
        short_name: 'Putt Score',
        description: 'Score disc golf putting leagues, party games and tournaments.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#10171b',
        theme_color: '#10171b',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
}))
