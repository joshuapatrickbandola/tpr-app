import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true, // Google only accepts the address registered for the client ID
    proxy: { '/auth': 'http://127.0.0.1:8787' },
    headers: { 'Referrer-Policy': 'no-referrer-when-downgrade' }, // Google asks for this on http://localhost
  },
});
