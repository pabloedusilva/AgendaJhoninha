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
import { createRequire } from 'node:module'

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


// Perfis de otimização por tipo de imagem. As variantes responsivas
// são geradas no build (e sob demanda em dev) com o sharp que cada
// frontend já tem como dependência de desenvolvimento: nenhum
// binário duplicado entra no repositório e o navegador baixa só a
// largura adequada à tela. Os caminhos públicos originais continuam
// existindo, também recomprimidos, para compatibilidade.
const PERFIS = [
  { prefixo: 'assets/images/logos/', larguras: [160, 320, 480, 640], qualidade: 82 },
  { prefixo: 'assets/images/background.webp', larguras: [640, 960, 1280], qualidade: 70 },
  { prefixo: 'assets/images/defaults/', larguras: [320, 640], qualidade: 76 },
  { prefixo: 'assets/images/profissional/', larguras: [320, 640], qualidade: 76 },
  { prefixo: 'assets/images/services/', larguras: [320, 480, 640], qualidade: 74 },
]

function perfilImagem(caminhoPublico) {
  return PERFIS.find((perfil) => caminhoPublico.startsWith(perfil.prefixo)) ?? null
}

// Caminhos antigos da logo (pré-WebP). O arquivo não existe mais
// com esse nome, mas registro gravado no banco, cache de service
// worker e notificação antiga ainda podem pedir a URL: em vez de
// 404, ela responde com a logo atual gerada em PNG transparente,
// sem duplicar binário no repositório.
const ALIASES_LOGO_ANTIGA = new Set([
  'assets/images/logos/jhoninhadocorte.png',
  'assets/images/logos/logo.png',
])
const LOGO_ATUAL = 'assets/images/logos/logo.webp'

// Foto padrão do profissional sem imagem: o arquivo definitivo
// (frontend/imagens/profissional/profissional.webp, pasta própria
// do profissional) é colocado manualmente depois. Enquanto ele
// não existe, este caminho responde com a imagem padrão geral —
// build e telas funcionam antes e depois, e basta adicionar o
// arquivo para ele passar a ser usado, sem mudar código. O
// caminho anterior (defaults/profissional.webp) continua
// respondendo como alias, para cache/registro antigo não dar 404.
const PROFISSIONAL_PADRAO = 'assets/images/profissional/profissional.webp'
const PROFISSIONAL_ANTIGO = 'assets/images/defaults/profissional.webp'
const CAMINHOS_PROFISSIONAL = new Set([PROFISSIONAL_PADRAO, PROFISSIONAL_ANTIGO])
const IMAGEM_PADRAO = 'assets/images/defaults/default.webp'

function nomeVariante(caminhoPublico, largura) {
  return caminhoPublico.replace(/\.webp$/, `-${largura}w.webp`)
}

let sharpCarregado
function carregarSharp() {
  if (!sharpCarregado) {
    // sharp é dependência de desenvolvimento de cada frontend;
    // resolve a partir da raiz do frontend que está buildando.
    const requireDoFrontend = createRequire(path.join(process.cwd(), 'package.json'))
    sharpCarregado = requireDoFrontend('sharp')
  }
  return sharpCarregado
}

// Cache em memória das otimizações em dev, invalidado pela
// modificação do arquivo de origem.
const cacheOtimizacao = new Map()
let avisouFalhaOtimizacao = false

async function otimizarImagem(arquivo, caminhoPublico, largura, formato, falharEmErro = false) {
  const extensao = path.extname(arquivo).toLowerCase()
  const perfil = perfilImagem(caminhoPublico)
  if (extensao !== '.webp' && extensao !== '.png') return readFileSync(arquivo)

  const info = statSync(arquivo)
  const chave = `${arquivo}|${info.mtimeMs}|${info.size}|${largura ?? 'original'}|${formato ?? extensao}`
  if (!cacheOtimizacao.has(chave)) {
    cacheOtimizacao.set(
      chave,
      (async () => {
        try {
          const sharp = carregarSharp()
          let imagem = sharp(arquivo, { failOn: 'error' }).rotate()
          if (largura) imagem = imagem.resize({ width: largura, withoutEnlargement: true })
          if (formato === 'png' || extensao === '.png') {
            // Ícones do PWA/favicon: paleta otimizada mantém o visual
            // e reduz bastante o peso sem mudar as dimensões exigidas.
            return await imagem
              .png({ palette: true, quality: 92, compressionLevel: 9, effort: 10 })
              .toBuffer()
          }
          return await imagem
            .webp({
              quality: perfil?.qualidade ?? 76,
              effort: 4,
              smartSubsample: true,
            })
            .toBuffer()
        } catch (erro) {
          // Em build, falhar é melhor do que publicar variante com
          // bytes errados/pesados. Em dev, serve o original e avisa.
          if (falharEmErro) throw erro
          if (!avisouFalhaOtimizacao) {
            avisouFalhaOtimizacao = true
            console.warn(
              '[imagens] otimização indisponível, servindo originais:',
              erro instanceof Error ? erro.message : erro,
            )
          }
          return readFileSync(arquivo)
        }
      })(),
    )
  }
  return cacheOtimizacao.get(chave)
}

/** Resolve uma variante -NNNw.webp para o arquivo original dela. */
function resolverVariante(caminhoPublico, arquivos) {
  const casamento = caminhoPublico.match(/^(.+)-(\d+)w\.webp$/)
  if (!casamento) return null
  const original = `${casamento[1]}.webp`
  const largura = Number(casamento[2])
  const perfil = perfilImagem(original)
  if (!perfil || !perfil.larguras.includes(largura)) return null
  const arquivo = arquivos.get(original)
  return arquivo ? { arquivo, original, largura } : null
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
      ['assets/images/profissional', 'assets/images/profissional'],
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
    ['profissional', 'assets/images/profissional'],
    ['services', 'assets/images/services'],
    ['favicon', 'favicon'], // favicon.ico e tamanhos pequenos
    [pastaFavicon, 'favicon'], // Ícones do PWA específicos vencem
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
      servidor.middlewares.use(async (requisicao, resposta, proximo) => {
        let caminho
        try {
          caminho = decodeURIComponent((requisicao.url ?? '').split('?')[0]).replace(/^\//, '')
        } catch {
          return proximo()
        }
        if (!caminho.startsWith('assets/images/') && !caminho.startsWith('favicon/')) {
          return proximo()
        }

        const { arquivos, usouPastaAntiga } = inventario(pastaFavicon)
        avisarTransicao(usouPastaAntiga)
        const variante = resolverVariante(caminho, arquivos)
        const ehLogoAntiga = ALIASES_LOGO_ANTIGA.has(caminho)
        // Variante da foto padrão resolve mesmo sem o arquivo
        // definitivo: o original dela não está no inventário
        // enquanto profissional.webp não foi adicionado.
        const varianteProfissional = caminho.match(
          /^(assets\/images\/(?:profissional|defaults)\/profissional)-(320|640)w\.webp$/,
        )
        const ehProfissionalPadrao =
          CAMINHOS_PROFISSIONAL.has(caminho) ||
          CAMINHOS_PROFISSIONAL.has(variante?.original) ||
          Boolean(varianteProfissional)
        const arquivo =
          (ehProfissionalPadrao
            ? (arquivos.get(PROFISSIONAL_PADRAO) ?? arquivos.get(IMAGEM_PADRAO))
            : undefined) ??
          variante?.arquivo ??
          arquivos.get(caminho) ??
          (ehLogoAntiga ? arquivos.get(LOGO_ATUAL) : undefined)
        if (!arquivo) {
          // 404 de verdade: devolver o HTML da SPA numa URL de imagem
          // envenena o cache do navegador para aquela URL.
          resposta.statusCode = 404
          resposta.setHeader('Content-Type', 'text/plain; charset=utf-8')
          resposta.setHeader('Cache-Control', 'no-store')
          return resposta.end('Imagem não encontrada')
        }
        const conteudo = await otimizarImagem(
          arquivo,
          variante?.original ?? caminho,
          variante?.largura ??
            (varianteProfissional ? Number(varianteProfissional[2]) : undefined) ??
            (ehLogoAntiga ? 320 : undefined),
          ehLogoAntiga ? 'png' : undefined,
        )
        resposta.setHeader(
          'Content-Type',
          ehLogoAntiga ? TIPOS['.png'] : TIPOS[path.extname(arquivo).toLowerCase()],
        )
        resposta.setHeader('Content-Length', conteudo.length)
        resposta.setHeader('Cache-Control', 'no-cache')
        resposta.end(conteudo)
      })
    },

    // Build: emite cada imagem no dist, no caminho público dela.
    async generateBundle() {
      const { arquivos, usouPastaAntiga } = inventario(pastaFavicon)
      avisarTransicao(usouPastaAntiga)
      const totalServicos = conferirGaleria(arquivos)

      const tarefas = []
      for (const [caminhoPublico, arquivo] of arquivos) {
        tarefas.push({ caminhoPublico, arquivo })
        const perfil = perfilImagem(caminhoPublico)
        if (perfil && caminhoPublico.endsWith('.webp')) {
          for (const largura of perfil.larguras) {
            tarefas.push({
              caminhoPublico: nomeVariante(caminhoPublico, largura),
              arquivo,
              original: caminhoPublico,
              largura,
            })
          }
        }
      }

      // Aliases da logo antiga: PNG transparente gerado da logo
      // atual, para URL gravada antiga nunca responder 404.
      const arquivoLogo = arquivos.get(LOGO_ATUAL)
      if (arquivoLogo) {
        for (const alias of ALIASES_LOGO_ANTIGA) {
          if (!arquivos.has(alias)) {
            tarefas.push({
              caminhoPublico: alias,
              arquivo: arquivoLogo,
              original: LOGO_ATUAL,
              largura: 320,
              formato: 'png',
            })
          }
        }
      }

      // Foto padrão do profissional: emite o caminho atual
      // (profissional/) e o alias antigo (defaults/), com as
      // variantes responsivas dos dois, a partir do arquivo
      // definitivo quando ele já foi adicionado ou da imagem
      // padrão geral enquanto isso não acontece. Assim a opção
      // "sem imagem" e qualquer cache antigo nunca respondem 404,
      // sem duplicar binário no repositório.
      const arquivoProfissional =
        arquivos.get(PROFISSIONAL_PADRAO) ?? arquivos.get(IMAGEM_PADRAO)
      if (arquivoProfissional) {
        for (const caminhoProfissional of CAMINHOS_PROFISSIONAL) {
          if (!arquivos.has(caminhoProfissional)) {
            tarefas.push({
              caminhoPublico: caminhoProfissional,
              arquivo: arquivoProfissional,
              original: caminhoProfissional,
            })
            for (const largura of [320, 640]) {
              tarefas.push({
                caminhoPublico: nomeVariante(caminhoProfissional, largura),
                arquivo: arquivoProfissional,
                original: caminhoProfissional,
                largura,
              })
            }
          }
        }
      }

      // Concorrência limitada para não saturar máquinas fracas no build.
      let bytesOriginais = 0
      let bytesEmitidos = 0
      const fila = [...tarefas]
      const trabalhadores = Array.from({ length: 4 }, async () => {
        while (fila.length > 0) {
          const tarefa = fila.shift()
          const conteudo = await otimizarImagem(
            tarefa.arquivo,
            tarefa.original ?? tarefa.caminhoPublico,
            tarefa.largura,
            tarefa.formato,
            true,
          )
          if (!tarefa.largura) bytesOriginais += statSync(tarefa.arquivo).size
          bytesEmitidos += conteudo.length
          this.emitFile({
            type: 'asset',
            fileName: tarefa.caminhoPublico,
            source: conteudo,
          })
        }
      })
      await Promise.all(trabalhadores)

      console.log(
        `[imagens] ${arquivos.size} imagens da pasta global emitidas ` +
          `(${totalServicos} da galeria de serviços), ` +
          `${tarefas.length - arquivos.size} variantes responsivas geradas; ` +
          `originais ${(bytesOriginais / 1024).toFixed(0)} kB, ` +
          `emitido ${(bytesEmitidos / 1024).toFixed(0)} kB no dist ` +
          `(o navegador baixa só uma variante por imagem).`,
      )
    },
  }
}
