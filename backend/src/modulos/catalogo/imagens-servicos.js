/**
 * Galeria oficial de imagens dos serviços.
 *
 * A dashboard oferece exatamente estas imagens no modal de adicionar
 * e editar serviço (catálogo compartilhado em
 * frontend/imagens/catalogo.ts) e os arquivos vivem na pasta global
 * única de imagens, frontend/imagens/services/. O plugin do Vite
 * emite a pasta global no build dos dois frontends, então o mesmo
 * caminho salvo em servicos.imagem_url resolve nas duas origens.
 *
 * Só caminhos desta lista podem ser gravados: nenhuma URL externa ou
 * arbitrária entra no banco pela API, o que elimina imagem quebrada,
 * conteúdo de terceiro e qualquer vetor de SSRF/open redirect.
 * Ao adicionar uma imagem nova à galeria, inclua o arquivo em
 * frontend/imagens/services/, o caminho aqui e no catálogo
 * compartilhado (frontend/imagens/catalogo.ts).
 */
export const IMAGENS_SERVICOS = [
  '/assets/images/services/servico-cabelo-preto.webp',
  '/assets/images/services/servico-barba-preto.webp',
  '/assets/images/services/servico-sobrancelha-preto.webp',
  '/assets/images/services/servico-maquina-preto.webp',
  '/assets/images/services/servico-corte2-preto.webp',
  '/assets/images/services/servico-corte-infantil-preto.webp',
  '/assets/images/services/servico-corte1-preto.webp',
  '/assets/images/services/servico-corte3-preto.webp',
  '/assets/images/services/servico-corte4-preto.webp',
  '/assets/images/services/servico-corte5-preto.webp',
  '/assets/images/services/servico-corte6-preto.webp',
  '/assets/images/services/servico-pigmentacao.webp',
  '/assets/images/services/servico-cabelo-branco.webp',
  '/assets/images/services/servico-barba-branco.webp',
  '/assets/images/services/servico-sobrancelha-branco.webp',
  '/assets/images/services/servico-cabelo-azul.webp',
  '/assets/images/services/servico-cabelo-rosa.webp',
  '/assets/images/services/servico-cabelo-vermelho.webp',
  '/assets/images/services/servico-corte-azul.webp',
  '/assets/images/services/servico-corte-rosa.webp',
  '/assets/images/services/servico-corte-vermelho.webp',
  '/assets/images/services/servico-bigode-branco.webp',
  '/assets/images/services/servico-bigode-preto.webp',
  '/assets/images/services/servico-corte-2-branco.webp',
  '/assets/images/services/servico-corte-branco.webp',
  '/assets/images/services/servico-corte-infantil-branco.webp',
  '/assets/images/services/servico-corte1-branco.webp',
  '/assets/images/services/servico-corte3-branco.webp',
  '/assets/images/services/servico-corte4-branco.webp',
  '/assets/images/services/servico-maquina-branco.webp',
  '/assets/images/services/servico-tesoura-branco.webp',
  '/assets/images/services/servico-tesoura-preto.webp',
]

const GALERIA = new Set(IMAGENS_SERVICOS)

/** Verdadeiro somente para imagens da galeria oficial. */
export const ehImagemDaGaleria = (caminho) => GALERIA.has(caminho)

/**
 * Normaliza um valor já gravado (ou recebido) para o caminho
 * canônico da galeria, ou devolve null se não for imagem dela.
 *
 * Aceita as variações legítimas que registros antigos podem ter:
 * sem barra inicial, com ./, barras duplicadas ou invertidas,
 * query/hash no fim e URL completa de qualquer origem cujo caminho
 * seja exatamente o de uma imagem da galeria (a origem é descartada,
 * então nenhuma URL externa é servida nem gravada). É isto que faz
 * serviço antigo aparecer com a imagem escolhida, e não com a
 * imagem padrão, sem precisar corrigir o banco na mão.
 */
/** Logo atual, único arquivo de logo da pasta global. */
export const LOGO_ATUAL = '/assets/images/logos/logo.webp'

/**
 * Caminhos antigos da logo, de antes da conversão para WebP.
 * A foto do profissional semeada antigamente aponta para um
 * deles; o arquivo não existe mais, então a API devolve a logo
 * atual em vez de um caminho que dá 404 nos dois frontends.
 */
const LOGOS_ANTIGAS = new Set([
  '/assets/images/logos/jhoninhadocorte.png',
  '/assets/images/logos/logo.png',
])

/**
 * Normaliza a foto gravada do profissional: logo antiga vira a
 * logo atual (mesmo com query ou URL completa de qualquer origem,
 * descartando a origem); o restante passa como está, pois foto
 * externa cadastrada na dashboard continua válida.
 */
export const normalizarFotoProfissional = (valor) => {
  if (typeof valor !== 'string' || !valor.trim()) return valor ?? undefined
  let caminho = valor.trim().replace(/\\/g, '/')
  try {
    caminho = new URL(caminho).pathname
  } catch {
    caminho = caminho.split(/[?#]/)[0]
  }
  try {
    caminho = decodeURIComponent(caminho)
  } catch {
    return valor
  }
  caminho = `/${caminho.replace(/^\.?\/+/, '').replace(/\/{2,}/g, '/')}`.toLowerCase()
  return LOGOS_ANTIGAS.has(caminho) ? LOGO_ATUAL : valor
}

export const normalizarImagemServico = (valor) => {
  if (typeof valor !== 'string') return null
  let caminho = valor.trim().replace(/\\/g, '/')
  if (!caminho) return null
  try {
    caminho = new URL(caminho).pathname
  } catch {
    caminho = caminho.split(/[?#]/)[0]
  }
  try {
    caminho = decodeURIComponent(caminho)
  } catch {
    return null
  }
  caminho = `/${caminho.replace(/^\.?\/+/, '').replace(/\/{2,}/g, '/')}`.toLowerCase()
  // Registros antigos podem guardar .jpg/.jpeg/.png de antes da
  // conversão da galeria para WebP; o nome é o mesmo.
  caminho = caminho.replace(/\.(?:jpe?g|png)$/, '.webp')
  return GALERIA.has(caminho) ? caminho : null
}
