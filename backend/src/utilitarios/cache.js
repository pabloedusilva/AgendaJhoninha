/**
 * Cache em memória com prazo de validade e coalescência de chamadas.
 *
 * Serve para leituras quentes e repetidas (catálogo público, perfil,
 * disponibilidade): quando muitas requisições chegam ao mesmo tempo
 * pedindo a mesma coisa, só UMA consulta vai ao banco e todas as
 * outras aguardam o mesmo resultado ("single-flight"). Isso evita a
 * enxurrada de consultas simultâneas que sobrecarrega o Supabase.
 *
 * Regras:
 * - só guardar dados que podem ficar alguns segundos defasados;
 * - toda escrita que afeta o dado deve invalidar a chave na hora;
 * - erro nunca fica em cache (a próxima chamada tenta de novo);
 * - o cache é por processo: com uma instância no Render ele é exato;
 *   com várias instâncias, cada uma tem o seu, e o prazo curto
 *   limita a defasagem entre elas.
 */

const MAXIMO_ENTRADAS = 500

export function criarCache() {
  /** chave -> { valor, expiraEm } */
  const entradas = new Map()
  /** chave -> Promise em andamento (coalescência) */
  const emAndamento = new Map()

  function limparExpiradas(agora) {
    for (const [chave, entrada] of entradas) {
      if (entrada.expiraEm <= agora) entradas.delete(chave)
    }
    // Teto de segurança: nunca deixar o cache crescer sem limite.
    while (entradas.size > MAXIMO_ENTRADAS) {
      entradas.delete(entradas.keys().next().value)
    }
  }

  /**
   * Retorna o valor em cache ou executa `buscar` uma única vez,
   * compartilhando a promessa entre chamadas simultâneas.
   */
  async function obter(chave, ttlMs, buscar) {
    const agora = Date.now()
    const entrada = entradas.get(chave)
    if (entrada && entrada.expiraEm > agora) return entrada.valor
    if (entrada) entradas.delete(chave)

    const pendente = emAndamento.get(chave)
    if (pendente) return pendente

    const promessa = (async () => {
      const valor = await buscar()
      limparExpiradas(Date.now())
      entradas.set(chave, { valor, expiraEm: Date.now() + ttlMs })
      return valor
    })()
    emAndamento.set(chave, promessa)
    try {
      return await promessa
    } finally {
      emAndamento.delete(chave)
    }
  }

  /** Invalida uma chave exata ou todas as que começam com o prefixo. */
  function invalidar(chaveOuPrefixo) {
    for (const chave of entradas.keys()) {
      if (chave === chaveOuPrefixo || chave.startsWith(chaveOuPrefixo)) {
        entradas.delete(chave)
      }
    }
  }

  function limpar() {
    entradas.clear()
  }

  return { obter, invalidar, limpar }
}

/** Cache compartilhado da aplicação (catálogo, perfil, disponibilidade). */
export const cacheAplicacao = criarCache()
