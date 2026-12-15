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

export const getServiceImageSrc = (src?: string | null): string => {
  return src && IMAGEM_SERVICO.test(src) ? src : DEFAULT_IMAGE
}
