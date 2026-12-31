/**
 * Estado da conexão com o backend para a tela de carregamento.
 *
 * Fluxo (anti-flash):
 * 1. Ao abrir, só uma tela preta lisa cobre o aplicativo
 *    enquanto o /health é consultado imediatamente. Se o
 *    backend responder dentro do limiar anti-flash, o app
 *    abre direto, sem nunca mostrar logo nem "Carregando...".
 *    Só passando do limiar a tela completa aparece suave.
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

export type EstadoConexao =
  | 'aguardando'
  | 'carregando'
  | 'sem-internet'
  | 'falha'
  | 'saindo'
  | 'conectado'

const INTERVALO_NOVA_TENTATIVA_MS = 3_000
const LIMITE_CICLO_MS = 50_000
const INTERVALO_MONITORAMENTO_MS = 30_000
const DURACAO_SAIDA_MS = 550
// Limiar anti-flash: resposta do /health mais rápida que isso
// abre o app direto da tela preta lisa, sem piscar a tela de
// carregamento. 600ms cobre a resposta normal do backend já
// acordado e ainda mostra o carregamento cedo quando ele está
// acordando ou caiu.
const LIMIAR_ANTI_FLASH_MS = 600

export function useSaudeBackend() {
  const [estado, setEstado] = useState<EstadoConexao>('aguardando')
  // Logo, texto e rodapé só aparecem depois do limiar anti-flash
  // (ou na falha); antes disso é só a tela preta lisa.
  const [mostrarConteudo, setMostrarConteudo] = useState(false)
  // O conteúdo só monta depois da primeira conexão (o /health é
  // consultado antes de tudo); depois disso fica montado atrás
  // da tela, para uma queda no meio do uso não perder o estado.
  const [jaConectou, setJaConectou] = useState(false)
  const geracaoRef = useRef(0)
  const cancelarCicloRef = useRef<(() => void) | null>(null)
  const estadoRef = useRef(estado)
  estadoRef.current = estado

  const iniciarCiclo = useCallback((mostrarImediatamente = false) => {
    cancelarCicloRef.current?.()
    const geracao = ++geracaoRef.current
    const controlador = new AbortController()
    const inicio = Date.now()
    const semInternet = !navigator.onLine
    setMostrarConteudo(mostrarImediatamente || semInternet)
    setEstado(semInternet ? 'sem-internet' : mostrarImediatamente ? 'carregando' : 'aguardando')
    // Passou do limiar sem conectar: revela a tela completa.
    const temporizadorAntiFlash = mostrarImediatamente || semInternet
      ? undefined
      : setTimeout(() => {
          if (geracaoRef.current !== geracao) return
          setMostrarConteudo(true)
          setEstado((atual) => (atual === 'aguardando' ? 'carregando' : atual))
        }, LIMIAR_ANTI_FLASH_MS)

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
        // Sem internet não adianta consultar o backend: a tela
        // compartilhada aparece na hora e o ciclo aguarda a rede
        // voltar, sem navegar nem desmontar a página atual.
        if (!navigator.onLine) {
          clearTimeout(temporizadorAntiFlash)
          setMostrarConteudo(true)
          setEstado('sem-internet')
          await esperar(INTERVALO_NOVA_TENTATIVA_MS)
          continue
        }
        if (estadoRef.current === 'sem-internet') setEstado('carregando')
        const saudavel = await verificarSaudeBackend(controlador.signal)
        if (geracaoRef.current !== geracao) return
        if (saudavel) {
          clearTimeout(temporizadorAntiFlash)
          setJaConectou(true)
          setEstado('saindo')
          await esperar(DURACAO_SAIDA_MS)
          if (geracaoRef.current === geracao) setEstado('conectado')
          return
        }
        if (!navigator.onLine) continue
        if (Date.now() - inicio >= LIMITE_CICLO_MS) {
          clearTimeout(temporizadorAntiFlash)
          setMostrarConteudo(true)
          setEstado('falha')
          return
        }
        await esperar(INTERVALO_NOVA_TENTATIVA_MS)
      }
    })()

    const cancelar = () => {
      clearTimeout(temporizadorAntiFlash)
      controlador.abort()
    }
    cancelarCicloRef.current = cancelar
    return cancelar
  }, [])

  // Primeira consulta imediata, sem nenhum delay.
  useEffect(() => iniciarCiclo(), [iniciarCiclo])

  // Cair ou voltar a internet reage na hora, sem trocar de rota:
  // o conteúdo já aberto continua montado atrás da tela offline.
  useEffect(() => {
    const aoFicarOffline = () => iniciarCiclo(true)
    const aoFicarOnline = () => {
      if (estadoRef.current !== 'conectado' && estadoRef.current !== 'saindo') {
        iniciarCiclo(true)
      }
    }
    window.addEventListener('offline', aoFicarOffline)
    window.addEventListener('online', aoFicarOnline)
    return () => {
      window.removeEventListener('offline', aoFicarOffline)
      window.removeEventListener('online', aoFicarOnline)
    }
  }, [iniciarCiclo])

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

  // Quem clicou em "Tentar novamente" já está vendo a tela:
// o carregamento volta na hora, sem passar pela tela preta.
  const tentarNovamente = useCallback(
    () => iniciarCiclo(true),
    [iniciarCiclo],
  )

  return { estado, jaConectou, mostrarConteudo, tentarNovamente }
}
