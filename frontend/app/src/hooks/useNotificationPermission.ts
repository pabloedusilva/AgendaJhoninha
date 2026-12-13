/**
 * Hook das notificações push do cliente.
 *
 * Antes era só a permissão local do navegador; agora ativa o Web Push
 * de verdade: permissão + inscrição no service worker + registro no
 * backend vinculado ao telefone. A permissão só é pedida a partir de
 * uma ação do usuário (botão/modal), nunca ao abrir a página.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  aoMudarInscricaoPush,
  appInstalado,
  ativarPush,
  desativarPush,
  ehIOS,
  estadoPush,
  pushSuportado,
  sincronizarPush,
  type EstadoPush,
} from '@/servicos/notificacoesPush'

const CHAVE_PREFERENCIA = 'notification_preference'

export function useNotificationPermission(telefone?: string | null) {
  const [estado, setEstado] = useState<EstadoPush>(() =>
    pushSuportado() ? 'desativado' : 'nao_suportado',
  )
  const [processando, setProcessando] = useState(false)

  const atualizarEstado = useCallback(async () => {
    setEstado(await estadoPush(telefone).catch((): EstadoPush => 'desativado'))
  }, [telefone])

  // Ao conhecer o telefone: confere o estado e ressincroniza a
  // inscrição de quem já tinha ativado (sem pedir permissão).
  useEffect(() => {
    if (!telefone) return
    let ativo = true
    sincronizarPush(telefone)
      .then(() => estadoPush(telefone))
      .then((novoEstado) => {
        if (ativo) setEstado(novoEstado)
      })
      .catch(() => {})
    const parar = aoMudarInscricaoPush(() => {
      sincronizarPush(telefone).then(atualizarEstado).catch(() => {})
    })
    return () => {
      ativo = false
      parar()
    }
  }, [telefone, atualizarEstado])

  const shouldShowModal = useCallback(() => {
    if (!pushSuportado() || estado !== 'desativado') return false
    // Não insistir com quem já decidiu (ativou ou recusou antes).
    return localStorage.getItem(CHAVE_PREFERENCIA) === null
  }, [estado])

  const requestPermission = useCallback(async () => {
    if (!telefone) return false
    setProcessando(true)
    try {
      const novoEstado = await ativarPush(telefone)
      setEstado(novoEstado)
      return novoEstado === 'ativado'
    } catch {
      setEstado(await estadoPush(telefone).catch((): EstadoPush => 'desativado'))
      return false
    } finally {
      setProcessando(false)
    }
  }, [telefone])

  const desativar = useCallback(async () => {
    if (!telefone) return
    setProcessando(true)
    try {
      setEstado(await desativarPush(telefone))
    } finally {
      setProcessando(false)
    }
  }, [telefone])

  const denyPermission = useCallback(() => {
    localStorage.setItem(CHAVE_PREFERENCIA, 'disabled')
  }, [])

  const resetPreference = useCallback(() => {
    localStorage.removeItem(CHAVE_PREFERENCIA)
  }, [])

  return {
    estado,
    processando,
    isSupported: pushSuportado(),
    // No iPhone o push exige o app instalado na tela inicial.
    precisaInstalarNoIOS: ehIOS() && !appInstalado() && !pushSuportado(),
    shouldShowModal,
    requestPermission,
    desativar,
    denyPermission,
    resetPreference,
  }
}
