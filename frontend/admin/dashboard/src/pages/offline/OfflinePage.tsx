import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import TelaSemInternet from '@compartilhado/TelaSemInternet'

/**
 * Rota direta /offline da dashboard. No uso normal, a mesma
 * tela aparece sobre a página atual sem trocar de rota; esta
 * página existe para acesso direto e reutiliza exatamente o
 * componente compartilhado com o app do cliente.
 */
export default function OfflinePage() {
  const navegar = useNavigate()
  const temporizadorRef = useRef<number | null>(null)

  const voltar = useCallback(() => {
    const anterior = sessionStorage.getItem('offline_previous_path')
    sessionStorage.removeItem('offline_previous_path')
    // Só aceita caminho interno simples salvo pela própria
    // dashboard; qualquer outro valor cai na página inicial.
    const destino =
      anterior && /^\/[a-z0-9/_-]*$/i.test(anterior) && anterior !== '/offline'
        ? anterior
        : '/dashboard'
    navegar(destino, { replace: true })
  }, [navegar])

  const aoReconectar = useCallback(() => {
    if (temporizadorRef.current !== null) return
    temporizadorRef.current = window.setTimeout(voltar, 900)
  }, [voltar])

  useEffect(
    () => () => {
      if (temporizadorRef.current !== null) {
        window.clearTimeout(temporizadorRef.current)
      }
    },
    [],
  )

  return <TelaSemInternet aoReconectar={aoReconectar} aoVoltar={voltar} />
}
