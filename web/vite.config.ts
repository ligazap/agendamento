/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// O app novo fica em /app/, servido pela mesma API (mesma origem): a CSP do Express (script-src 'self',
// connect-src 'self', font-src 'self') vale sem mudança, e a sessão (sessionStorage) é a mesma do front atual.
export default defineConfig({
  base: '/app/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    // Em desenvolvimento, a API local (npm run dev na raiz) responde em :3000.
    proxy: { '/api': { target: process.env.LIGASYSTEM_API ?? 'http://localhost:3000', changeOrigin: true } },
  },
  build: {
    outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900,
    // embutido.html: o agendamento dentro da aba "Novo agendamento" do site principal (iframe da mesma origem).
    rollupOptions: { input: { index: fileURLToPath(new URL('./index.html', import.meta.url)), embutido: fileURLToPath(new URL('./embutido.html', import.meta.url)) } },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // Telas carregadas sob demanda (lazy) podem demorar no CI frio.
    testTimeout: 15_000,
  },
});
