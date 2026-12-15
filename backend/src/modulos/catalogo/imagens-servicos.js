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
  return GALERIA.has(caminho) ? caminho : null
}
