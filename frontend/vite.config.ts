import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, './src') },
      {
        find: '@sliding-doors/shared/pdf-templates',
        replacement: path.resolve(__dirname, '../packages/shared/src/pdf-templates/index.ts'),
      },
      {
        find: '@sliding-doors/shared',
        replacement: path.resolve(__dirname, '../packages/shared/src/index.ts'),
      },
    ],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              id.includes('react-dom') ||
              id.includes('react-router') ||
              id.includes('@radix-ui') ||
              id.includes('radix-ui') ||
              /[/\\]react[/\\]/.test(id)
            ) {
              return 'react-vendor';
            }
            if (id.includes('motion') || id.includes('framer-motion')) {
              return 'motion-vendor';
            }
            if (id.includes('lucide-react')) {
              return 'lucide-vendor';
            }
            if (id.includes('@tanstack')) {
              return 'tanstack-vendor';
            }
          }
          if (id.includes('pdf-templates')) {
            return 'pdf-templates';
          }
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: process.env.VITE_DEV_WORKER_URL || 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
})
