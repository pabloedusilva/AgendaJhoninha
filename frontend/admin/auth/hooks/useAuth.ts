// Re-exporta o hook de sessão do dashboard para manter a API do módulo @auth.
export { useAuth } from '@barber/app/providers/AuthProvider'
export { useAuth as default } from '@barber/app/providers/AuthProvider'
