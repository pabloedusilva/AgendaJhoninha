import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'
import path from 'path'
// Pasta global de imagens, compartilhada com a dashboard:
// frontend/imagens/ é a única fonte de imagens dos dois frontends.
import { imagensGlobais } from '../imagens/plugin-vite.mjs'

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
          const titulo = (env.VITE_APP_NOME || 'AgendaJhoninha')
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
  }
})
