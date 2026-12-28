import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { offlineApp, pdfDecoders } from './offlineApp';

const server = {
  port: 5173,
  strictPort: true, // Google only accepts the address registered for the client ID
  proxy: { '/api': 'http://127.0.0.1:8787' },
  headers: { 'Referrer-Policy': 'no-referrer-when-downgrade' }, // Google asks for this on http://localhost
};

export default defineConfig({ plugins: [react(), pdfDecoders(), offlineApp()], server, preview: server });
