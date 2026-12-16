import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'
import path from 'path'
// Pasta global de imagens, compartilhada com o app do cliente:
// frontend/imagens/ é a única fonte de imagens dos dois frontends.
import { imagensGlobais } from '../../imagens/plugin-vite.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ mode }) => {
  // Título e URL pública vêm do .env (VITE_APP_NOME/VITE_APP_URL),
  // nunca fixos no código: cada serviço é hospedado separadamente.
  const env = loadEnv(mode, process.cwd(), '')
  return {
  plugins: [
    {
      // Exibição do npm run dev: só título e URL, vindos do .env.
      name: 'exibicao-terminal',
      apply: 'serve' as const,
      configureServer(servidor: any) {
        servidor.printUrls = () => {
          const titulo = (env.VITE_APP_NOME || 'AgendaJhoninha - Dashboard')
            .replace(/[\u0000-\u001f\u007f]/g, ' ')
            .toUpperCase()
          const url = (env.VITE_APP_URL || servidor.resolvedUrls?.local?.[0] || '').replace(
            /[\u0000-\u001f\u007f]/g,
            ' ',
          )
          const linhas = ['', `URL          ${url}`]
          const largura = Math.max(titulo.length, ...linhas.map((linha) => linha.length)) + 2
          // Título em maiúsculas e centralizado na caixa.
          const margemTitulo = Math.max(largura - titulo.length, 0)
          const tituloCentralizado =
            ' '.repeat(Math.floor(margemTitulo / 2)) +
            titulo +
            ' '.repeat(Math.ceil(margemTitulo / 2))
          console.log(
            [
              `╔${'═'.repeat(largura)}╗`,
              `║${tituloCentralizado}║`,
              ...linhas.map((linha) => `║ ${linha.padEnd(largura - 1)}║`),
              `╚${'═'.repeat(largura)}╝`,
            ].join('\n'),
          )
        }
      },
    },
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
  }
})
