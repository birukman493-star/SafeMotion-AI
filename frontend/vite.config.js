import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const API_PROXY = {
  '/api': {
    target: 'http://127.0.0.1:8000',
    changeOrigin: true,
    ws: true,
    timeout: 15000,
    proxyTimeout: 15000,
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    proxy: API_PROXY,
  },
  preview: {
    host: true,
    proxy: API_PROXY,
  },
})
