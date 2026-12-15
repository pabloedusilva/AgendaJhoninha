import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'
import path from 'path'
// Pasta global de imagens, compartilhada com o app do cliente:
// frontend/imagens/ é a única fonte de imagens dos dois frontends.
import { imagensGlobais } from '../../imagens/plugin-vite.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [
    imagensGlobais(),
    react(),
  ],
  publicDir: 'public',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@barber': path.resolve(__dirname, './src'),
      '@auth': path.resolve(__dirname, '../auth'),
      '@imagens': path.resolve(__dirname, '../../imagens'),
      'react': path.resolve(__dirname, 'node_modules/react'),
      'react-dom': path.resolve(__dirname, 'node_modules/react-dom'),
      'react-router-dom': path.resolve(__dirname, 'node_modules/react-router-dom'),
    },
  },
  server: {
    host: '0.0.0.0', // Permite acesso de outros dispositivos
    port: 5175,
    open: false, // Não abrir automaticamente o navegador
    fs: {
      allow: [
        // Permite servir arquivos da pasta barber
        path.resolve(__dirname),
        // Permite servir arquivos da pasta auth (um nível acima)
        path.resolve(__dirname, '../auth'),
        // Permite servir arquivos da raiz do frontend
        path.resolve(__dirname, '..'),
        // Catálogo da pasta global de imagens
        path.resolve(__dirname, '../../imagens')
      ]
    }
  },
  build: {
    outDir: 'dist',
  },
})
