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
 *   logos/      logo.webp
 *   defaults/   default.webp (imagem padrão geral)
 *   profissional/ profissional.webp (foto padrão do profissional
 *               sem imagem, colocada manualmente nesta pasta;
 *               enquanto ela não existe, o plugin emite a imagem
 *               padrão geral nesse caminho)
 *   services/   galeria oficial dos serviços (modal da dashboard)
 *   favicon/    favicons e ícones do PWA
 *   background.webp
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
export const VERSAO_IMAGENS = '3'

export const LOGO = `/assets/images/logos/logo.webp?v=${VERSAO_IMAGENS}`
export const IMAGEM_PADRAO = `/assets/images/defaults/default.webp?v=${VERSAO_IMAGENS}`
// Foto exibida quando o profissional está "sem imagem". O arquivo
// é colocado manualmente em frontend/imagens/profissional/profissional.webp
// (quadrado, recomendado 800x800); antes disso, o plugin do Vite
// emite a imagem padrão nesse mesmo caminho, sem quebrar build nem
// tela. Ao trocar o arquivo mantendo o nome, suba VERSAO_IMAGENS.
export const IMAGEM_PROFISSIONAL_PADRAO = `/assets/images/profissional/profissional.webp?v=${VERSAO_IMAGENS}`
export const BACKGROUND = `/assets/images/background.webp?v=${VERSAO_IMAGENS}`

// Variantes responsivas geradas no build pelo plugin da pasta global
// (plugin-vite.mjs), sem duplicar binários no repositório. O navegador
// baixa só a largura adequada à tela e à densidade do aparelho.
function srcset(caminho: string, larguras: readonly number[]): string {
  const base = caminho.replace(/\.webp$/, '')
  return larguras
    .map((largura) => `${base}-${largura}w.webp?v=${VERSAO_IMAGENS} ${largura}w`)
    .join(', ')
}

export const LOGO_SRCSET = srcset('/assets/images/logos/logo.webp', [160, 320, 480, 640])
export const IMAGEM_PADRAO_SRCSET = srcset('/assets/images/defaults/default.webp', [320, 640])
export const IMAGEM_PROFISSIONAL_PADRAO_SRCSET = srcset(
  '/assets/images/profissional/profissional.webp',
  [320, 640],
)
export const BACKGROUND_SRCSET = srcset('/assets/images/background.webp', [640, 960, 1280])

/** Galeria oficial oferecida no modal de adicionar/editar serviço. */
export const SERVICE_IMAGES = [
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
  // Registros antigos podem guardar a extensão anterior à conversão
  // da galeria para WebP; o nome é o mesmo, só a extensão mudou.
  caminho = caminho.replace(/\.(?:jpe?g|png)$/, '.webp')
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

/** Variantes responsivas da imagem do serviço para o atributo srcset. */
export function srcsetImagemServico(valor?: string | null): string {
  const caminho = normalizarImagemServico(valor)
  return caminho ? srcset(caminho, [320, 480, 640]) : IMAGEM_PADRAO_SRCSET
}

/**
 * Caminhos antigos da logo, de antes da conversão para WebP e da
 * pasta global. Registros gravados no banco (foto do profissional)
 * e referências antigas ainda podem apontar para eles; o arquivo
 * não existe mais com esse nome, então sem este mapa a requisição
 * dava 404. Tudo que é logo antiga resolve para a logo atual.
 */
const LOGOS_ANTIGAS = new Set([
  '/assets/images/logos/jhoninhadocorte.png',
  '/assets/images/logos/logo.png',
])

/**
 * URL de exibição da foto do profissional: logo antiga vira a logo
 * atual, caminho local passa como está e URL externa só http(s).
 * Sem foto, vazia ou com esquema estranho: imagem padrão do
 * profissional. Foto enviada pela dashboard chega como caminho da
 * API (/api/publico/barbeiros/:id/foto) e passa como está; quem
 * resolve a origem da API é o helper de cada frontend.
 */
export function urlFotoProfissional(valor?: string | null): string {
  if (!valor) return IMAGEM_PROFISSIONAL_PADRAO
  const texto = valor.trim().replace(/\\/g, '/')
  if (!texto) return IMAGEM_PROFISSIONAL_PADRAO
  let caminho = texto
  try {
    caminho = new URL(texto).pathname
  } catch {
    caminho = texto.split(/[?#]/)[0]
  }
  try {
    caminho = decodeURIComponent(caminho)
  } catch {
    return IMAGEM_PROFISSIONAL_PADRAO
  }
  caminho = `/${caminho.replace(/^\.?\/+/, '').replace(/\/{2,}/g, '/')}`.toLowerCase()
  if (LOGOS_ANTIGAS.has(caminho)) return LOGO
  // Caminho anterior da foto padrão (pasta defaults/): registro ou
  // cache antigo resolve para a pasta profissional/ atual.
  if (
    caminho === '/assets/images/defaults/profissional.webp' ||
    /^\/assets\/images\/defaults\/profissional-\d+w\.webp$/.test(caminho)
  ) {
    return IMAGEM_PROFISSIONAL_PADRAO
  }
  if (texto.startsWith('/') && !texto.startsWith('//')) return texto
  try {
    const url = new URL(texto)
    return url.protocol === 'https:' || url.protocol === 'http:' ? texto : IMAGEM_PROFISSIONAL_PADRAO
  } catch {
    return IMAGEM_PROFISSIONAL_PADRAO
  }
}
