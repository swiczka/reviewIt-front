import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    vueDevTools(),
  ],
  server: {
    proxy: {
      '/api/Admin': {
        target: 'http://localhost:5003',
        changeOrigin: true,
        secure: false,
      },
      '/api/Auth': {
        target: 'http://localhost:5003',
        changeOrigin: true,
        secure: false,
      },
      '/api': {
        target: 'http://localhost:5210',
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    },
  },
})
