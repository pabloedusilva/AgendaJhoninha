import { useEffect } from 'react'
import { Navigate } from 'react-router-dom'
import LoginForm from '../components/LoginForm'
import { useAuth } from '../hooks/useAuth'
import { LOGO, LOGO_SRCSET } from '@imagens/catalogo'
import ImageWithFallback from '../../dashboard/src/components/ui/ImageWithFallback'

export default function Login() {
  const { administrador, carregando } = useAuth()

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard';
  }, []);

  // Sessão restaurada pelo cookie: não precisa passar pelo login.
  if (!carregando && administrador) {
    return <Navigate to="/dashboard" replace />
  }

  return (
    <div className="min-h-full flex flex-col items-center justify-between p-4 sm:p-6">
      <div className="flex-1 flex items-center justify-center w-full">
        <div className="w-full max-w-md">
          {/* Logo e Header */}
          <div className="text-center mb-8 animate-fade-in">
            <div className="flex justify-center mb-6">
              <ImageWithFallback
                src={LOGO}
                srcSet={LOGO_SRCSET}
                sizes="(max-width: 639px) 140px, 160px"
                alt="Logo"
                containerClassName="imagem-otimizada--inline w-[140px] sm:w-[160px] aspect-square rounded-3xl"
                transparente
                className="w-full h-full object-contain"
                width={800}
                height={800}
                prioridade
              />
            </div>
            <h1 className="font-display text-4xl sm:text-5xl text-gold mb-2 tracking-wide">
              Dashboard Barbeiro
            </h1>
            <p className="text-text-dim text-sm sm:text-base">
              Acesse o painel administrativo da sua barbearia
            </p>
          </div>

          {/* Card de Login */}
          <div className="card hover-lift animate-fade-in-delayed">
            <h2 className="text-xl font-semibold mb-6 text-center">Fazer Login</h2>
            <LoginForm />
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-6 text-center text-sm text-muted animate-fade-in-delayed">
        <p>© {new Date().getFullYear() + 1}</p>
      </div>
    </div>
  )
}
