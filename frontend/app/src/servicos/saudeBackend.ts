/**
 * Saúde do backend para a tela de carregamento.
 *
 * Consulta a rota pública /health (sem autenticação, resposta
 * mínima { status: 'ok' }) antes de qualquer outra chamada.
 * Também expõe um aviso simples de falha de rede: quando uma
 * chamada normal da API falha por conexão, a tela de
 * carregamento reaparece na hora e volta a consultar /health.
 */

const URL_BASE = (import.meta.env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/+$/, '')

/** Tempo máximo de cada tentativa de /health. */
export const TEMPO_LIMITE_HEALTH_MS = 10_000

/**
 * Verdadeiro somente com HTTP 200 e corpo validado
 * ({ status: 'ok' }); qualquer outra coisa é backend fora.
 */
export async function verificarSaudeBackend(sinalExterno?: AbortSignal): Promise<boolean> {
  const controlador = new AbortController()
  const temporizador = setTimeout(() => controlador.abort(), TEMPO_LIMITE_HEALTH_MS)
  const abortar = () => controlador.abort()
  sinalExterno?.addEventListener('abort', abortar, { once: true })
  try {
    const resposta = await fetch(`${URL_BASE}/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controlador.signal,
    })
    if (!resposta.ok) return false
    const corpo: unknown = await resposta.json().catch(() => null)
    return (
      typeof corpo === 'object' &&
      corpo !== null &&
      (corpo as { status?: unknown }).status === 'ok'
    )
  } catch {
    return false
  } finally {
    clearTimeout(temporizador)
    sinalExterno?.removeEventListener('abort', abortar)
  }
}

// Aviso de falha de rede das chamadas normais da API, para a
// tela de carregamento reaparecer imediatamente se o backend
// cair durante o uso (sem esperar o próximo polling).
const ouvintesFalhaDeRede = new Set<() => void>()

export function aoFalharRede(ouvinte: () => void): () => void {
  ouvintesFalhaDeRede.add(ouvinte)
  return () => ouvintesFalhaDeRede.delete(ouvinte)
}

export function notificarFalhaDeRede(): void {
  ouvintesFalhaDeRede.forEach((ouvinte) => ouvinte())
}
