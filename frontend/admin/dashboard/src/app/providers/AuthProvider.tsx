import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  aoExpirarSessao,
  definirAccessToken,
  entrar,
  renovarSessao,
  sairDaApi,
  type Administrador,
} from '@barber/lib/api'
import { aoMudarInscricaoPush, sincronizarPush } from '@barber/lib/notificacoesPush'

interface AuthContextValue {
  administrador: Administrador | null
  /** true enquanto a sessão inicial está sendo restaurada pelo cookie. */
  carregando: boolean
  entrar: (usuario: string, senha: string) => Promise<void>
  sair: () => Promise<void>
  /** Limpa a sessão local (ex.: após trocar a senha, que encerra as sessões). */
  encerrarSessaoLocal: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

/**
 * Sessão do painel: o access token fica só em memória (lib/api) e a
 * restauração ao abrir o painel acontece pelo cookie httpOnly de
 * refresh (POST /autenticacao/renovar). Nada é gravado no navegador.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [administrador, setAdministrador] = useState<Administrador | null>(null)
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    let ativo = true
    renovarSessao()
      .then((sessao) => {
        if (ativo) setAdministrador(sessao.administrador)
      })
      .catch(() => {
        // Sem cookie válido: segue deslogado e o guard manda para o login.
        if (ativo) setAdministrador(null)
      })
      .finally(() => {
        if (ativo) setCarregando(false)
      })
    return () => {
      ativo = false
    }
  }, [])

  // Com sessão ativa, ressincroniza a inscrição push de quem já ativou
  // (sem pedir permissão) e ouve rotações da inscrição.
  useEffect(() => {
    if (!administrador) return
    sincronizarPush().catch(() => {})
    return aoMudarInscricaoPush(() => {
      sincronizarPush().catch(() => {})
    })
  }, [administrador])

  // Se uma chamada autenticada não conseguir renovar a sessão, desloga.
  useEffect(() => aoExpirarSessao(() => setAdministrador(null)), [])

  const entrarNaConta = useCallback(async (usuario: string, senha: string) => {
    const sessao = await entrar(usuario, senha)
    setAdministrador(sessao.administrador)
  }, [])

  const sair = useCallback(async () => {
    try {
      await sairDaApi()
    } catch {
      // Mesmo se a API falhar, a sessão local é encerrada.
      definirAccessToken(null)
    }
    setAdministrador(null)
  }, [])

  const encerrarSessaoLocal = useCallback(() => {
    definirAccessToken(null)
    setAdministrador(null)
  }, [])

  const valor = useMemo<AuthContextValue>(
    () => ({
      administrador,
      carregando,
      entrar: entrarNaConta,
      sair,
      encerrarSessaoLocal,
    }),
    [administrador, carregando, entrarNaConta, sair, encerrarSessaoLocal],
  )

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const contexto = useContext(AuthContext)
  if (!contexto) {
    throw new Error('useAuth deve ser usado dentro de <AuthProvider>')
  }
  return contexto
}
