/**
 * Image Helpers
 * Utilities for image handling and fallbacks
 */

// Imagem padrão exibida quando a foto do profissional/serviço falta ou falha ao carregar
export const DEFAULT_IMAGE = '/assets/images/defaults/default.webp'

/**
 * Handle image loading errors by setting a default fallback image
 * Usage: <img src={src} onError={handleImageError} />
 */
export const handleImageError = (e: React.SyntheticEvent<HTMLImageElement>) => {
  const target = e.target as HTMLImageElement
  if (!target.src.endsWith(DEFAULT_IMAGE)) {
    target.src = DEFAULT_IMAGE
  }
}

/**
 * Get image source with fallback
 * Returns the provided src or default image if src is empty/null
 */
export const getImageSrc = (src?: string | null): string => {
  return src || DEFAULT_IMAGE
}

// Imagem de serviço só pode vir da galeria oficial (a mesma do modal
// da dashboard, espelhada no build deste app). Qualquer outro valor
// cai na imagem padrão, nunca em URL de terceiro.
const IMAGEM_SERVICO = /^\/assets\/images\/services\/[a-z0-9-]+\.jpg$/

/**
 * Resolve a imagem do serviço para o caminho canônico da galeria.
 * Aceita variações legítimas de registros antigos (sem barra
 * inicial, ./, barras duplicadas, query/hash e URL completa cujo
 * caminho seja o da galeria, descartando a origem). Qualquer outro
 * valor cai na imagem padrão, nunca em URL de terceiro.
 */
export const getServiceImageSrc = (src?: string | null): string => {
  if (!src) return DEFAULT_IMAGE
  let caminho = src.trim().replace(/\\/g, '/')
  try {
    caminho = new URL(caminho).pathname
  } catch {
    caminho = caminho.split(/[?#]/)[0]
  }
  try {
    caminho = decodeURIComponent(caminho)
  } catch {
    return DEFAULT_IMAGE
  }
  caminho = `/${caminho.replace(/^\.?\/+/, '').replace(/\/{2,}/g, '/')}`.toLowerCase()
  return IMAGEM_SERVICO.test(caminho) ? caminho : DEFAULT_IMAGE
}
