/**
 * Estado da conexão com o backend para a tela de carregamento.
 *
 * Fluxo:
 * 1. Ao abrir, consulta /health imediatamente, sem delay.
 * 2. Se falhar, tenta novamente após 3 segundos, repetindo.
 * 3. HTTP 200 com resposta validada fecha a tela suavemente.
 * 4. Passados 50 segundos sem conectar, mostra a falha com o
 *    botão "Tentar novamente", que reinicia o ciclo.
 * 5. Já conectado, um polling leve a cada 30s (só com a aba
 *    visível) e o aviso de falha de rede das chamadas da API
 *    fazem a tela reaparecer na hora se o backend cair.
 *
 * Intervalos documentados: nova tentativa 3s, limite do ciclo
 * 50s, polling de monitoramento 30s. O /health é cacheado no
 * backend, então isso não pesa no banco.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { aoFalharRede, verificarSaudeBackend } from '../../servicos/saudeBackend'

export type EstadoConexao = 'carregando' | 'falha' | 'saindo' | 'conectado'

const INTERVALO_NOVA_TENTATIVA_MS = 3_000
const LIMITE_CICLO_MS = 50_000
const INTERVALO_MONITORAMENTO_MS = 30_000
const DURACAO_SAIDA_MS = 550

export function useSaudeBackend() {
  const [estado, setEstado] = useState<EstadoConexao>('carregando')
  // O conteúdo só monta depois da primeira conexão (o /health é
  // consultado antes de tudo); depois disso fica montado atrás
  // da tela, para uma queda no meio do uso não perder o estado.
  const [jaConectou, setJaConectou] = useState(false)
  const geracaoRef = useRef(0)
  const estadoRef = useRef(estado)
  estadoRef.current = estado

  const iniciarCiclo = useCallback(() => {
    const geracao = ++geracaoRef.current
    const controlador = new AbortController()
    const inicio = Date.now()
    setEstado('carregando')

    const esperar = (ms: number) =>
      new Promise<void>((resolver) => {
        const temporizador = setTimeout(resolver, ms)
        controlador.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(temporizador)
            resolver()
          },
          { once: true },
        )
      })

    void (async () => {
      while (geracaoRef.current === geracao) {
        const saudavel = await verificarSaudeBackend(controlador.signal)
        if (geracaoRef.current !== geracao) return
        if (saudavel) {
          setJaConectou(true)
          setEstado('saindo')
          await esperar(DURACAO_SAIDA_MS)
          if (geracaoRef.current === geracao) setEstado('conectado')
          return
        }
        if (Date.now() - inicio >= LIMITE_CICLO_MS) {
          setEstado('falha')
          return
        }
        await esperar(INTERVALO_NOVA_TENTATIVA_MS)
      }
    })()

    return () => controlador.abort()
  }, [])

  // Primeira consulta imediata, sem nenhum delay.
  useEffect(() => iniciarCiclo(), [iniciarCiclo])

  // Backend caiu durante o uso: polling leve + falha de rede
  // das chamadas normais reabrem a tela imediatamente.
  useEffect(() => {
    if (estado !== 'conectado') return
    let ativo = true
    const verificar = async () => {
      if (document.visibilityState !== 'visible') return
      const saudavel = await verificarSaudeBackend()
      if (ativo && !saudavel && estadoRef.current === 'conectado') iniciarCiclo()
    }
    const intervalo = setInterval(verificar, INTERVALO_MONITORAMENTO_MS)
    const cancelarAviso = aoFalharRede(() => {
      if (estadoRef.current === 'conectado') iniciarCiclo()
    })
    return () => {
      ativo = false
      clearInterval(intervalo)
      cancelarAviso()
    }
  }, [estado, iniciarCiclo])

  const tentarNovamente = useCallback(() => iniciarCiclo(), [iniciarCiclo])

  return { estado, jaConectou, tentarNovamente }
}
