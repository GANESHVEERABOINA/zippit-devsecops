import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    strictPort: true,
    proxy: {
      '/api/v1': {
        target: process.env.VITE_DEV_GATEWAY_URL || 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});
