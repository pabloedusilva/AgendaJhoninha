import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'

interface LogoutButtonProps {
  className?: string
  title?: string
  children: ReactNode
}

/** Botão de sair: chama o logout da API e volta para a tela de login. */
export default function LogoutButton({ className, title, children }: LogoutButtonProps) {
  const { sair } = useAuth()
  const navigate = useNavigate()

  const handleLogout = async () => {
    await sair()
    navigate('/login', { replace: true })
  }

  return (
    <button type="button" onClick={handleLogout} className={className} title={title}>
      {children}
    </button>
  )
}
