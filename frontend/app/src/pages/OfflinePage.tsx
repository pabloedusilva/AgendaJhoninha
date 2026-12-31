import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import TelaSemInternet from '@compartilhado/TelaSemInternet'

/**
 * Rota direta /offline do app do cliente. No uso normal, a
 * mesma tela aparece sobre a página atual sem trocar de rota;
 * esta página existe para acesso direto e reutiliza exatamente
 * o componente compartilhado com a dashboard.
 */
export default function OfflinePage() {
  const navegar = useNavigate()
  const temporizadorRef = useRef<number | null>(null)

  const voltar = useCallback(() => navegar('/', { replace: true }), [navegar])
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
