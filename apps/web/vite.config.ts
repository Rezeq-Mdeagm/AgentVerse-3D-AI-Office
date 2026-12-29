import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const server = 'http://127.0.0.1:4300';

export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: server },
      '/preview': { target: server },
      '/ws': { target: server.replace('http', 'ws'), ws: true },
    },
  },
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 1500,
  },
});
