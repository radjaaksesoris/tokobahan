import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'path'

function githubPagesFallback(baseUrl: string) {
  return {
    name: 'github-pages-fallback',
    closeBundle() {
      const distIndex = path.resolve(__dirname, 'dist/index.html')
      const distFallback = path.resolve(__dirname, 'dist/404.html')
      if (fs.existsSync(distIndex)) fs.copyFileSync(distIndex, distFallback)

      const assetsDirectory = path.resolve(__dirname, 'dist/assets')
      const serviceWorkerPath = path.resolve(__dirname, 'dist/sw.js')
      if (!fs.existsSync(assetsDirectory) || !fs.existsSync(serviceWorkerPath)) return

      const precacheAssets = fs.readdirSync(assetsDirectory)
        .filter((file) => !file.endsWith('.map'))
        .map((file) => `${baseUrl}assets/${file}`)
      const serviceWorker = fs.readFileSync(serviceWorkerPath, 'utf8')
        .replace(
          /const CACHE_NAME = 'konveksipos-v\d+'/,
          `const CACHE_NAME = 'konveksipos-v${Date.now()}'`,
        )
        .replace(
          'const PRECACHE_ASSETS = []',
          `const PRECACHE_ASSETS = ${JSON.stringify(precacheAssets)}`,
        )
      fs.writeFileSync(serviceWorkerPath, serviceWorker)
    },
  }
}

const baseUrl = process.env.GITHUB_ACTIONS ? '/tokobahan/' : '/'

export default defineConfig({
  base: baseUrl,
  plugins: [react(), tailwindcss(), githubPagesFallback(baseUrl)],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-supabase': ['@supabase/supabase-js'],
          'vendor-ui': ['lucide-react', 'sonner'],
        },
      },
    },
  },
})
