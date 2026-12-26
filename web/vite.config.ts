import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

// The database is localhost-only on the server, so there is no local
// Postgres to run the API against. Dev proxies /api to the deployed service
// instead; set API_TARGET=http://localhost:8000 if you tunnel the DB and run
// uvicorn locally.
const API_TARGET = process.env.API_TARGET ?? 'https://study.hawayu.in'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const gscToken = (env.VITE_GSC_VERIFICATION || '').trim()

  return {
    plugins: [
      react(),
      {
        name: 'finna-gsc-meta',
        transformIndexHtml(html) {
          if (!gscToken) return html
          const safe = gscToken.replace(/["<>]/g, '')
          return html.replace(
            '</head>',
            `    <meta name="google-site-verification" content="${safe}" />\n  </head>`,
          )
        },
      },
    ],
    resolve: { alias: { '@': path.resolve(__dirname, './src') } },
    build: {
      target: 'es2020',
      cssCodeSplit: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/react-router')) {
              return 'vendor-react'
            }
            if (id.includes('node_modules/leaflet') || id.includes('node_modules/react-leaflet')) {
              return 'vendor-leaflet'
            }
          },
        },
      },
    },
    server: {
      proxy: {
        '/api': { target: API_TARGET, changeOrigin: true, secure: true },
        '/papers': { target: process.env.PAPER_TARGET ?? 'https://study.hawayu.in', changeOrigin: true, secure: true },
      },
    },
  }
})
