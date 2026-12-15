import { defineConfig, type Plugin } from 'vite'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'fs'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'
import path from 'path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))


/**
 * Espelha a galeria de imagens dos serviços (fonte única na
 * dashboard) para o public/ deste app em TODO dev/build do Vite,
 * sem depender de prebuild/predev do npm nem do comando exato que
 * o Render usa: se o Vite roda, a galeria entra no dist e o
 * caminho /assets/images/services/... resolve nesta origem.
 */
function galeriaServicos(): Plugin {
  const origem = path.resolve(__dirname, '../admin/dashboard/public/assets/images/services')
  const destino = path.resolve(__dirname, 'public/assets/images/services')
  const nomeValido = /^[a-z0-9-]+\.jpg$/
  return {
    name: 'galeria-servicos',
    buildStart() {
      if (!existsSync(origem)) {
        throw new Error(`Galeria de imagens dos serviços ausente em ${origem}`)
      }
      const arquivos = readdirSync(origem).filter((nome) => nomeValido.test(nome))
      if (arquivos.length === 0) throw new Error(`Galeria de imagens dos serviços vazia em ${origem}`)
      mkdirSync(destino, { recursive: true })
      for (const existente of readdirSync(destino)) {
        if (nomeValido.test(existente) && !arquivos.includes(existente)) {
          rmSync(path.join(destino, existente))
        }
      }
      for (const arquivo of arquivos) cpSync(path.join(origem, arquivo), path.join(destino, arquivo))
    },
  }
}

export default defineConfig({
  plugins: [galeriaServicos(), react()],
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
    },
  },
  server: {
    host: '0.0.0.0', // Permite acesso de outros dispositivos
    port: 5173,
    open: false, // Não abrir automaticamente o navegador
  },
  build: {
    outDir: 'dist',
  },
})
