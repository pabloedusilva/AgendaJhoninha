/**
 * Plugin do Vite da pasta global de imagens (frontend/imagens/).
 *
 * É a única fonte de imagens dos dois frontends: em dev, serve os
 * arquivos direto da pasta global; no build, emite cada imagem no
 * dist do app que está buildando, nos caminhos públicos de sempre
 * (/assets/images/... e /favicon/...). Não há cópia das imagens
 * dentro de frontend/app/public nem de
 * frontend/admin/dashboard/public, e não depende de prebuild nem do
 * comando exato que o Render usa: se o Vite roda, as imagens entram.
 *
 * Transição: enquanto os arquivos binários ainda não foram movidos
 * para a pasta global no Git (ver mover-para-pasta-global.sh), o
 * plugin completa o inventário a partir das pastas antigas dos dois
 * frontends, com a pasta global tendo prioridade. Depois da
 * mudança, as pastas antigas somem e só a global é usada.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const pastaGlobal = path.dirname(fileURLToPath(import.meta.url))
const pastaFrontend = path.resolve(pastaGlobal, '..')

// Pastas antigas (pré-pasta-global), só para a transição descrita
// acima. Cada uma tinha a mesma estrutura pública.
const pastasAntigas = [
  path.join(pastaFrontend, 'app/public'),
  path.join(pastaFrontend, 'admin/dashboard/public'),
]

const TIPOS = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
}

function listarArquivos(pasta) {
  if (!existsSync(pasta)) return []
  return readdirSync(pasta).filter((nome) => {
    const caminho = path.join(pasta, nome)
    return statSync(caminho).isFile() && TIPOS[path.extname(nome).toLowerCase()]
  })
}

/**
 * Inventário caminho público -> arquivo no disco. A pasta global
 * entra por último e vence qualquer duplicidade das pastas antigas.
 */
function inventario(pastaFavicon = 'favicon') {
  const arquivos = new Map()
  let usouPastaAntiga = false

  for (const antiga of pastasAntigas) {
    for (const [origem, prefixo] of [
      ['assets/images/logos', 'assets/images/logos'],
      ['assets/images/defaults', 'assets/images/defaults'],
      ['assets/images/services', 'assets/images/services'],
      ['favicon', 'favicon'],
    ]) {
      for (const nome of listarArquivos(path.join(antiga, origem))) {
        arquivos.set(`${prefixo}/${nome}`, path.join(antiga, origem, nome))
        usouPastaAntiga = true
      }
    }
    // Background pode estar nas pastas antigas como PNG
    const backgroundAntigo = path.join(antiga, 'assets/images/background.png')
    if (existsSync(backgroundAntigo)) {
      arquivos.set('assets/images/background.png', backgroundAntigo)
      usouPastaAntiga = true
    }
    const backgroundAntigoWebp = path.join(antiga, 'assets/images/background.webp')
    if (existsSync(backgroundAntigoWebp)) {
      arquivos.set('assets/images/background.webp', backgroundAntigoWebp)
      usouPastaAntiga = true
    }
  }

  for (const [origem, prefixo] of [
    ['logos', 'assets/images/logos'],
    ['defaults', 'assets/images/defaults'],
    ['services', 'assets/images/services'],
    [pastaFavicon, 'favicon'], // Usa a pasta de favicon específica
  ]) {
    for (const nome of listarArquivos(path.join(pastaGlobal, origem))) {
      arquivos.set(`${prefixo}/${nome}`, path.join(pastaGlobal, origem, nome))
    }
  }
  // Background pode ser PNG ou WebP
  const backgroundWebp = path.join(pastaGlobal, 'background.webp')
  const backgroundPng = path.join(pastaGlobal, 'background.png')
  if (existsSync(backgroundWebp)) {
    arquivos.set('assets/images/background.webp', backgroundWebp)
  } else if (existsSync(backgroundPng)) {
    arquivos.set('assets/images/background.png', backgroundPng)
  }

  return { arquivos, usouPastaAntiga }
}

function conferirGaleria(arquivos) {
  const servicos = [...arquivos.keys()].filter((caminho) =>
    caminho.startsWith('assets/images/services/'),
  )
  if (servicos.length === 0) {
    throw new Error(
      'Galeria de imagens dos serviços vazia: nenhum arquivo em ' +
        'frontend/imagens/services/ (nem nas pastas antigas de transição).',
    )
  }
  return servicos.length
}

export function imagensGlobais() {
  let avisouTransicao = false
  const avisarTransicao = (usouPastaAntiga) => {
    if (usouPastaAntiga && !avisouTransicao) {
      avisouTransicao = true
      console.warn(
        '[imagens] usando pastas antigas de imagens como transição; ' +
          'rode frontend/imagens/mover-para-pasta-global.sh e commite ' +
          'para deixar só a pasta global frontend/imagens/.',
      )
    }
  }

  // Detecta qual frontend está sendo usado
  const cwd = process.cwd()
  const isClientApp = cwd.includes('frontend/app') || cwd.includes('frontend\\app')
  const pastaFavicon = isClientApp ? 'favicon-app' : 'favicon-dashboard'

  return {
    name: 'imagens-globais',

    // Dev: serve /assets/images/... e /favicon/... da pasta global
    // (a query de versão ?v= é ignorada na resolução do arquivo).
    configureServer(servidor) {
      servidor.middlewares.use((requisicao, resposta, proximo) => {
        const caminho = decodeURIComponent((requisicao.url ?? '').split('?')[0]).replace(/^\//, '')
        if (!caminho.startsWith('assets/images/') && !caminho.startsWith('favicon/')) {
          return proximo()
        }
        
        // Redireciona favicon/* para favicon-app ou favicon-dashboard
        let caminhoReal = caminho
        if (caminho.startsWith('favicon/')) {
          const nomeArquivo = caminho.replace('favicon/', '')
          caminhoReal = `${pastaFavicon}/${nomeArquivo}`
        }
        
        const { arquivos, usouPastaAntiga } = inventario(pastaFavicon)
        avisarTransicao(usouPastaAntiga)
        const arquivo = arquivos.get(caminhoReal)
        if (!arquivo) return proximo()
        resposta.setHeader('Content-Type', TIPOS[path.extname(arquivo).toLowerCase()])
        resposta.setHeader('Cache-Control', 'no-cache')
        resposta.end(readFileSync(arquivo))
      })
    },

    // Build: emite cada imagem no dist, no caminho público dela.
    generateBundle() {
      const { arquivos, usouPastaAntiga } = inventario(pastaFavicon)
      avisarTransicao(usouPastaAntiga)
      const totalServicos = conferirGaleria(arquivos)
      for (const [caminhoPublico, arquivo] of arquivos) {
        this.emitFile({
          type: 'asset',
          fileName: caminhoPublico,
          source: readFileSync(arquivo),
        })
      }
      console.log(
        `[imagens] ${arquivos.size} imagens da pasta global emitidas ` +
          `(${totalServicos} da galeria de serviços).`,
      )
    },
  }
}
