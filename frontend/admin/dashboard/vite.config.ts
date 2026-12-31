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
  // Conexões da rede local (Wi-Fi) só existem em development:
  // em qualquer outro modo o servidor fica só nesta máquina e
  // nenhum endereço de rede aparece no terminal.
  const desenvolvimento = mode === 'development'
  // Build de produção falha fechado: publicar bundle apontando
  // para localhost ou sem API é pior do que o deploy não sair.
  if (mode === 'production') {
    for (const campo of ['VITE_APP_URL', 'VITE_API_URL', 'VITE_CLIENTE_URL']) {
      const valor = (env[campo] || '').replace(/\/$/, '')
      let url: URL | null = null
      try { url = new URL(valor) } catch { url = null }
      if (!url || url.protocol !== 'https:' || url.origin !== valor || ['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
        throw new Error(`${campo} deve ser a URL HTTPS pública do serviço, sem caminho nem barra final, para build de produção.`)
      }
    }
  }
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
          const limpar = (valor: string) => valor.replace(/[\u0000-\u001f\u007f]/g, ' ')
          const url = limpar(servidor.resolvedUrls?.local?.[0] || env.VITE_APP_URL || '')
          // Em development, também os endereços da rede local para
          // abrir de outro dispositivo no mesmo Wi-Fi.
          const rede = desenvolvimento ? (servidor.resolvedUrls?.network ?? []) : []
          const linhas = [
            '',
            `URL   ${url}`,
            ...rede.map((endereco: string) => `Rede  ${limpar(endereco)}`),
          ]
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
      '@compartilhado': path.resolve(__dirname, '../../compartilhado'),
      'react': path.resolve(__dirname, 'node_modules/react'),
      'react-dom': path.resolve(__dirname, 'node_modules/react-dom'),
      'react-router-dom': path.resolve(__dirname, 'node_modules/react-router-dom'),
    },
  },
  server: {
    host: desenvolvimento ? '0.0.0.0' : '127.0.0.1', // Rede local só em development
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
        path.resolve(__dirname, '../../imagens'),
        path.resolve(__dirname, '../../compartilhado')
      ]
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    // Chunks preguiçosos ficam numa pasta própria com hash. Isso
    // permite cache imutável no Render sem alcançar imagens de
    // nome fixo em /assets/images/*.
    rollupOptions: {
      output: {
        entryFileNames: 'assets/index-[hash].js',
        chunkFileNames: 'assets/chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
        manualChunks: {
          react: ['react', 'react-dom'],
          roteador: ['react-router-dom'],
        },
      },
    },
  },
  }
})
