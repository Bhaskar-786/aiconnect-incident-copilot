import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API_TARGET = 'http://localhost:4701';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 4700,
    strictPort: true,
    proxy: {
      '/api': API_TARGET,
      '/mcp': API_TARGET,
      '/.well-known': API_TARGET,
    },
  },
});
