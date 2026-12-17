/**
 * Image Helpers
 * Utilities for image handling and fallbacks.
 * Os caminhos vêm do catálogo da pasta global de imagens
 * (frontend/imagens/catalogo.ts), compartilhado com o app.
 */
import { IMAGEM_PADRAO } from '@imagens/catalogo'

// Imagem padrão da pasta global (mesma do app do cliente)
export const DEFAULT_IMAGE = IMAGEM_PADRAO

/**
 * Handle image loading errors by setting a default fallback image
 * Usage: <img src={src} onError={handleImageError} />
 */
export const handleImageError = (e: React.SyntheticEvent<HTMLImageElement>) => {
  const target = e.target as HTMLImageElement
  if (!target.src.endsWith(DEFAULT_IMAGE)) {
    target.removeAttribute('srcset')
    target.src = DEFAULT_IMAGE
  }
}

/**
 * Get image source with fallback
 * Returns the provided src or default image if src is empty/null
 */
export const getImageSrc = (src?: string | null): string => {
  if (!src) return DEFAULT_IMAGE
  const valor = src.trim()
  // Foto de profissional pode ser URL externa cadastrada na
  // dashboard: só http(s) ou caminho local da própria origem.
  // Qualquer outro esquema (javascript:, data:, //host) cai na padrão.
  if (valor.startsWith('/') && !valor.startsWith('//')) return valor
  try {
    const url = new URL(valor)
    return url.protocol === 'https:' || url.protocol === 'http:' ? valor : DEFAULT_IMAGE
  } catch {
    return DEFAULT_IMAGE
  }
}
