import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'logo-orthospine.png', 'pwa-192x192.png', 'pwa-512x512.png'],
      manifest: {
        name: 'ORTHO SPINE CENTER · Historias Médicas',
        short_name: 'ORTHO SPINE',
        description: 'Historia clínica, agenda y consultas para tu clínica.',
        theme_color: '#0f766e',
        background_color: '#f4f7f5',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: '/',
        lang: 'es',
        categories: ['medical', 'health', 'productivity'],
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
      }
    })
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.PORT || 8080}`,
        changeOrigin: true
      }
    }
  },
  preview: {
    port: 4173
  },
  // App Hosting serves the built SPA through Fastify; this fallback keeps direct
  // React Router URLs working while leaving API and real static-file requests alone.
  appType: 'spa'
});
