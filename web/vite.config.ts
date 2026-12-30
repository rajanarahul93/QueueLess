import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Inlined data: fonts would need a looser Content-Security-Policy.
  build: { assetsInlineLimit: 0 },
  server: { port: 5173, proxy: { '/api': { target: 'http://localhost:4000', ws: true } } },
});
