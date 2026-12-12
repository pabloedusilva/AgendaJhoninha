import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../../providers/AuthProvider'

interface RequireRoleProps {
  /** Papéis aceitos (campo `papel` do administrador na API). */
  papeis: string[]
  children: ReactNode
}

/** Restringe uma tela a determinados papéis de administrador. */
export default function RequireRole({ papeis, children }: RequireRoleProps) {
  const { administrador, carregando } = useAuth()

  if (carregando) return null
  if (!administrador) return <Navigate to="/login" replace />
  if (!papeis.includes(administrador.papel)) {
    return <Navigate to="/dashboard" replace />
  }

  return <>{children}</>
}
