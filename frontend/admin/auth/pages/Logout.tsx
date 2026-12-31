import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'

export default function Logout() {
  const navigate = useNavigate()
  const { sair } = useAuth()
  const jaSaiu = useRef(false)

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard'
    if (jaSaiu.current) return
    jaSaiu.current = true
    sair().finally(() => navigate('/login', { replace: true }))
  }, [navigate, sair])

  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="text-center">
        <div className="w-12 h-12 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
        <p className="text-text-dim">Saindo...</p>
      </div>
    </div>
  )
}
