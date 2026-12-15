/**
 * Catálogo global de imagens do AgendaJhoninha.
 *
 * TODAS as imagens dos dois frontends (app do cliente e dashboard)
 * vivem numa única pasta: frontend/imagens/. Não existe mais pasta
 * de imagens dentro de cada frontend; o plugin do Vite
 * (frontend/imagens/plugin-vite.mjs) emite estes arquivos no build
 * dos dois apps, então os caminhos públicos abaixo resolvem nas
 * duas origens.
 *
 * Estrutura da pasta global:
 *   logos/      logo.png e jhoninhadocorte.png
 *   defaults/   default.webp (imagem padrão)
 *   services/   galeria oficial dos serviços (modal da dashboard)
 *   favicon/    favicons e ícones do PWA
 *   background.png
 *
 * Ao adicionar uma imagem de serviço: coloque o arquivo em
 * services/, o caminho em SERVICE_IMAGES aqui e na lista do backend
 * (backend/src/modulos/catalogo/imagens-servicos.js).
 */

// Versão das URLs de imagem. O Render servia /assets/* com cache
// imutável de 1 ano; quando uma imagem ainda não existia numa
// origem, o rewrite da SPA devolvia o index.html e o navegador
// guardava esse HTML como se fosse a imagem, caindo para sempre na
// imagem padrão mesmo depois do deploy corrigido. A query de versão
// fura esse cache envenenado. Suba a versão se trocar um arquivo
// mantendo o mesmo nome.
export const VERSAO_IMAGENS = '2'

export const LOGO = '/assets/images/logos/logo.png'
export const LOGO_NOME = '/assets/images/logos/jhoninhadocorte.png'
export const IMAGEM_PADRAO = '/assets/images/defaults/default.webp'
export const BACKGROUND = '/assets/images/background.png'

/** Galeria oficial oferecida no modal de adicionar/editar serviço. */
export const SERVICE_IMAGES = [
  '/assets/images/services/servico-cabelo-preto.jpg',
  '/assets/images/services/servico-barba-preto.jpg',
  '/assets/images/services/servico-sobrancelha-preto.jpg',
  '/assets/images/services/servico-maquina-preto.jpg',
  '/assets/images/services/servico-corte2-preto.jpg',
  '/assets/images/services/servico-corte-infantil-preto.jpg',
  '/assets/images/services/servico-corte1-preto.jpg',
  '/assets/images/services/servico-corte3-preto.jpg',
  '/assets/images/services/servico-corte4-preto.jpg',
  '/assets/images/services/servico-cabelo-branco.jpg',
  '/assets/images/services/servico-barba-branco.jpg',
  '/assets/images/services/servico-sobrancelha-branco.jpg',
  '/assets/images/services/servico-cabelo-azul.jpg',
  '/assets/images/services/servico-cabelo-rosa.jpg',
  '/assets/images/services/servico-cabelo-vermelho.jpg',
  '/assets/images/services/servico-corte-azul.jpg',
  '/assets/images/services/servico-corte-rosa.jpg',
  '/assets/images/services/servico-corte-vermelho.jpg',
  '/assets/images/services/servico-bigode-branco.jpg',
  '/assets/images/services/servico-bigode-preto.jpg',
  '/assets/images/services/servico-corte-2-branco.jpg',
  '/assets/images/services/servico-corte-branco.jpg',
  '/assets/images/services/servico-corte-infantil-branco.jpg',
  '/assets/images/services/servico-corte1-branco.jpg',
  '/assets/images/services/servico-corte3-branco.jpg',
  '/assets/images/services/servico-corte4-branco.jpg',
  '/assets/images/services/servico-maquina-branco.jpg',
  '/assets/images/services/servico-tesoura-branco.jpg',
  '/assets/images/services/servico-tesoura-preto.jpg',
] as const

/**
 * Normaliza um valor gravado para o caminho canônico da galeria
 * (aceita sem barra inicial, ./, barras duplicadas ou invertidas,
 * query/hash e URL completa cujo caminho seja o da galeria, com a
 * origem descartada). Fora da galeria, devolve null: nenhuma URL
 * externa ou arbitrária é exibida nem gravada.
 */
export function normalizarImagemServico(valor?: string | null): string | null {
  if (!valor) return null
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
  return (SERVICE_IMAGES as readonly string[]).includes(caminho) ? caminho : null
}

/**
 * URL de exibição da imagem do serviço: caminho canônico da galeria
 * com a query de versão que fura cache antigo. Valor fora da
 * galeria cai na imagem padrão. O banco guarda só o caminho
 * canônico, sem a query (o backend normaliza ao gravar).
 */
export function urlImagemServico(valor?: string | null): string {
  const caminho = normalizarImagemServico(valor)
  return caminho ? `${caminho}?v=${VERSAO_IMAGENS}` : IMAGEM_PADRAO
}
