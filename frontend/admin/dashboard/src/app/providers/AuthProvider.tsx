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
  ErroApi,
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
  entrar: (usuario: string, senha: string, manterConectado?: boolean) => Promise<void>
  sair: () => Promise<void>
  /** Atualiza os dados do administrador sem encerrar a sessão. */
  atualizarAdministrador: (administrador: Administrador) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

/**
 * Sessão do painel: o access token fica só em memória (lib/api) e a
 * restauração ao abrir o painel acontece pelo cookie httpOnly de
 * refresh (POST /autenticacao/renovar), então atualizar a página
 * não desloga. A senha nunca é gravada no navegador; no máximo o
 * nome de usuário é lembrado para preencher o login.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [administrador, setAdministrador] = useState<Administrador | null>(null)
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    let ativo = true
    // Restaura a sessão pelo cookie. Falha transitória (API
    // acordando no Render, rede) NÃO desloga: tenta de novo com
    // espera crescente. Só 401 definitivo manda para o login.
    const restaurar = async (tentativa: number): Promise<void> => {
      try {
        const sessao = await renovarSessao()
        if (ativo) {
          setAdministrador(sessao.administrador)
          setCarregando(false)
        }
      } catch (erro) {
        const definitivo = erro instanceof ErroApi && erro.status === 401
        if (!definitivo) {
          // Falha transitória (rede, API acordando no Render, 5xx)
          // NUNCA desloga: continua tentando com espera crescente
          // até a API responder. A tela fica no carregamento, sem
          // piscar o login. Só o 401 definitivo encerra a sessão.
          const esperaMs = Math.min(1000 * 2 ** tentativa, 10_000)
          await new Promise((resolver) => setTimeout(resolver, esperaMs))
          if (ativo) return restaurar(tentativa + 1)
          return
        }
        if (ativo) {
          setAdministrador(null)
          setCarregando(false)
        }
      }
    }
    restaurar(0)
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

  const entrarNaConta = useCallback(
    async (usuario: string, senha: string, manterConectado = false) => {
      const sessao = await entrar(usuario, senha, manterConectado)
      setAdministrador(sessao.administrador)
    },
    [],
  )

  const sair = useCallback(async () => {
    try {
      await sairDaApi()
    } catch {
      // Mesmo se a API falhar, a sessão local é encerrada.
      definirAccessToken(null)
    }
    setAdministrador(null)
  }, [])

  const atualizarAdministrador = useCallback((novo: Administrador) => {
    setAdministrador(novo)
  }, [])

  const valor = useMemo<AuthContextValue>(
    () => ({
      administrador,
      carregando,
      entrar: entrarNaConta,
      sair,
      atualizarAdministrador,
    }),
    [administrador, carregando, entrarNaConta, sair, atualizarAdministrador],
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
