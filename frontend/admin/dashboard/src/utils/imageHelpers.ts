/**
 * Image Helpers
 * Utilities for image handling and fallbacks
 */

// Imagem padrão de public/assets/images/defaults/ (mesma do app)
export const DEFAULT_IMAGE = '/assets/images/defaults/default.webp'

/**
 * Handle image loading errors by setting a default fallback image
 * Usage: <img src={src} onError={handleImageError} />
 */
export const handleImageError = (e: React.SyntheticEvent<HTMLImageElement>) => {
  const target = e.target as HTMLImageElement
  if (target.src !== DEFAULT_IMAGE) {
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
