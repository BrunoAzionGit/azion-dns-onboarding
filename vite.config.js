import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // Em dev, /api é encaminhado ao proxy local (npm run dev:proxy).
    proxy: { '/api': 'http://localhost:8787' },
  },
});
