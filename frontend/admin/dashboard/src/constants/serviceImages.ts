/**
 * Galeria oficial de imagens dos serviços, oferecida no modal de
 * adicionar/editar serviço. Os arquivos vivem em
 * public/assets/images/services/ desta dashboard; o build do app do
 * cliente espelha a pasta e o backend só aceita caminhos desta lista
 * (backend/src/modulos/catalogo/imagens-servicos.js). Ao adicionar
 * uma imagem, inclua o arquivo, o caminho aqui e na lista do backend.
 */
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
 * (aceita sem barra inicial, ./, query/hash e URL completa cujo
 * caminho seja o da galeria). Fora da galeria, devolve null.
 */
export function normalizarImagemServico(valor?: string | null): string | null {
  if (!valor) return null
  let caminho = valor.trim().replace(/\\/g, '/')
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
