/**
 * Observabilidade leve e política de cache das respostas da API.
 *
 * O padrão é não guardar resposta: dado de cliente, sessão, painel e
 * disponibilidade precisam refletir o banco. Rotas públicas de
 * catálogo sobrescrevem o cabeçalho com revalidação obrigatória e a
 * foto versionada usa cache imutável, ambos definidos na própria rota.
 */

const LIMITE_LOG_LENTO_MS = 1_000

function caminhoSeguro(caminho) {
  return String(caminho || '/')
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id')
    .replace(/\/\d+(?=\/|$)/g, '/:numero')
    .slice(0, 160)
}

/** Impede cache compartilhado ou do navegador por padrão. */
export function naoGuardarResposta(_requisicao, resposta, proximo) {
  resposta.set('Cache-Control', 'no-store')
  proximo()
}

/**
 * Mede o tempo da aplicação sem registrar corpo, consulta, IP ou
 * credencial. Só respostas lentas ou com erro de servidor viram log;
 * o cabeçalho Server-Timing ajuda a diagnosticar sem custo de banco.
 */
export function registrarTempoResposta(requisicao, resposta, proximo) {
  const inicio = process.hrtime.bigint()
  resposta.once('finish', () => {
    const duracaoMs = Number(process.hrtime.bigint() - inicio) / 1_000_000
    if (duracaoMs < LIMITE_LOG_LENTO_MS && resposta.statusCode < 500) return
    console.warn(JSON.stringify({
      nivel: 'alerta-desempenho',
      evento: 'resposta-lenta-ou-erro',
      metodo: requisicao.method,
      caminho: caminhoSeguro(requisicao.path),
      status: resposta.statusCode,
      duracaoMs: Math.round(duracaoMs),
    }))
  })
  proximo()
}
