import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  main: { build: { rollupOptions: { input: { index: resolve('main/index.ts'), pdfWorker: resolve('main/pdfWorker.ts') } } } },
  preload: { build: { rollupOptions: { input: resolve('preload/index.ts') } } },
  renderer: {
    root: 'renderer',
    plugins: [react()],
    build: { rollupOptions: { input: resolve('renderer/index.html') } }
  }
})
