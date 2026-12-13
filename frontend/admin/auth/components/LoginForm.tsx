import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import Input from './ui/Input'
import Button from './ui/Button'
import { useAuth } from '../hooks/useAuth'
import { mensagemDeErro, obterUsuarioLembrado } from '@barber/lib/api'

export default function LoginForm() {
  const navigate = useNavigate()
  const location = useLocation()
  const { entrar } = useAuth()
  const [username, setUsername] = useState(() => obterUsuarioLembrado())
  const [manterConectado, setManterConectado] = useState(true)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErro(null)
    setEnviando(true)
    try {
      await entrar(username.trim(), password, manterConectado)
      const destino = (location.state as { de?: string } | null)?.de
      navigate(destino && destino !== '/login' ? destino : '/dashboard', { replace: true })
    } catch (error) {
      setErro(mensagemDeErro(error, 'Não foi possível entrar. Tente novamente.'))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-5">
      <Input
        label="Nome de Usuário"
        type="text"
        placeholder="Digite seu usuário"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        autoComplete="username"
        required
      />

      <div className="relative">
        <Input
          label="Senha"
          type={showPassword ? 'text' : 'password'}
          placeholder="••••••••"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />
        <button
          type="button"
          onClick={() => setShowPassword(!showPassword)}
          className="absolute right-3 top-[34px] text-text-dim hover:text-text transition-colors"
          aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
        >
          {showPassword ? (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
              <line x1="1" y1="1" x2="23" y2="23" />
            </svg>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          )}
        </button>
      </div>

      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={manterConectado}
          onChange={(e) => setManterConectado(e.target.checked)}
          className="w-5 h-5 rounded border-border bg-surface text-gold focus:ring-2 focus:ring-gold/60"
        />
        <span className="text-sm text-text">Salvar entrada e manter conectado neste aparelho</span>
      </label>

      {erro && (
        <div
          role="alert"
          className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 text-sm"
        >
          {erro}
        </div>
      )}

      <Button type="submit" className="w-full mt-2" loading={enviando}>
        {enviando ? 'Entrando...' : 'Entrar'}
      </Button>

      <div className="flex items-center justify-center gap-1.5 text-xs text-muted mt-1">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        <span>Acesso restrito</span>
      </div>
    </form>
  )
}
