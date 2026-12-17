/**
 * Image Helpers
 * Utilities for image handling and fallbacks.
 * Os caminhos vêm do catálogo da pasta global de imagens
 * (frontend/imagens/catalogo.ts), compartilhado com o app.
 */
import { IMAGEM_PADRAO, urlFotoProfissional } from '@imagens/catalogo'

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
export const getImageSrc = (src?: string | null): string =>
  // Logo antiga gravada no banco resolve para a logo atual (sem
  // 404), caminho local passa como está e URL externa só http(s);
  // qualquer outro esquema cai na imagem padrão. Ver catálogo.
  urlFotoProfissional(src)
