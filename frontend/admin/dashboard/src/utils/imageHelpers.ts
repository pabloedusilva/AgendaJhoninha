/**
 * Image Helpers
 * Utilities for image handling and fallbacks.
 * Os caminhos vêm do catálogo da pasta global de imagens
 * (frontend/imagens/catalogo.ts), compartilhado com o app.
 */
import {
  IMAGEM_PADRAO,
  IMAGEM_PROFISSIONAL_PADRAO_SRCSET,
  urlFotoProfissional,
} from '@imagens/catalogo'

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

const BASE_API = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

/**
 * Foto do profissional pronta para exibição: foto enviada pela
 * dashboard vem como caminho da API e ganha a origem dela (os
 * frontends vivem em outra origem); logo antiga resolve para a
 * logo atual, URL externa só http(s) e "sem imagem" mostra a
 * imagem padrão do profissional. Ver catálogo da pasta global.
 */
export const getImageSrc = (src?: string | null): string => {
  const resolvida = urlFotoProfissional(src)
  return resolvida.startsWith('/api/') ? `${BASE_API}${resolvida}` : resolvida
}

/**
 * Variantes da foto do profissional: enviada tem versão cheia
 * (800w) e miniatura (256w) servidas pela API; sem imagem usa as
 * variantes da imagem padrão do profissional; foto externa antiga
 * não tem variante conhecida e fica só no src.
 */
export const getFotoProfissionalSrcSet = (src?: string | null): string | undefined => {
  if (!src) return IMAGEM_PROFISSIONAL_PADRAO_SRCSET
  const resolvida = getImageSrc(src)
  if (!resolvida.includes('/api/publico/barbeiros/')) return undefined
  const separador = resolvida.includes('?') ? '&' : '?'
  return `${resolvida}${separador}tamanho=miniatura 256w, ${resolvida} 800w`
}
