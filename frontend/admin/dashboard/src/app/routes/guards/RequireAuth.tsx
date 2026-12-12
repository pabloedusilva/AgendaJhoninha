import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../providers/AuthProvider'

/** Protege as telas do painel: sem sessão real, volta para o login. */
export default function RequireAuth({ children }: { children: ReactNode }) {
  const { administrador, carregando } = useAuth()
  const location = useLocation()

  if (carregando) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-text-dim">Carregando...</p>
        </div>
      </div>
    )
  }

  if (!administrador) {
    return <Navigate to="/login" replace state={{ de: location.pathname }} />
  }

  return <>{children}</>
}
