import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'
import path from 'path'
// Pasta global de imagens, compartilhada com a dashboard:
// frontend/imagens/ é a única fonte de imagens dos dois frontends.
import { imagensGlobais } from '../imagens/plugin-vite.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [imagensGlobais(), react()],
  publicDir: 'public',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@client': path.resolve(__dirname, './src'),
      '@components': path.resolve(__dirname, './src/components'),
      '@context': path.resolve(__dirname, './src/context'),
      '@types': path.resolve(__dirname, './src/types'),
      '@utils': path.resolve(__dirname, './src/utils'),
      '@pages': path.resolve(__dirname, './src/pages'),
      '@imagens': path.resolve(__dirname, '../imagens'),
    },
  },
  server: {
    host: '0.0.0.0', // Permite acesso de outros dispositivos
    port: 5173,
    open: false, // Não abrir automaticamente o navegador
    fs: {
      allow: [
        path.resolve(__dirname),
        // Catálogo da pasta global de imagens (um nível acima)
        path.resolve(__dirname, '../imagens'),
      ],
    },
  },
  build: {
    outDir: 'dist',
  },
})
