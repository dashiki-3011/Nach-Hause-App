import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Relative base: the build works at any path, e.g. https://<user>.github.io/<repo>/
export default defineConfig({
  base: './',
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'sounds/*'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,wav,mp3,m4a}'],
        // The setup guide is a separate page: not cached for offline use, and
        // the service worker must not answer it with the app itself.
        globIgnores: ['anleitung/**'],
        navigateFallbackDenylist: [/\/anleitung\//],
      },
      manifest: {
        name: 'Nach Hause',
        short_name: 'Nach Hause',
        description: 'Mit einem Tipp zurück zum Zielort.',
        lang: 'de',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0b1530',
        theme_color: '#0b1530',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
});
