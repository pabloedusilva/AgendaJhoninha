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
  invalidarCacheEstado,
  pushSuportado,
  sincronizarPush,
  type EstadoPush,
} from '@/servicos/notificacoesPush'

const CHAVE_PREFERENCIA = 'notification_preference'

export function useNotificationPermission(telefone?: string | null) {
  const [estado, setEstado] = useState<EstadoPush | null>(null)
  const [processando, setProcessando] = useState(false)
  const [carregandoEstado, setCarregandoEstado] = useState(true)

  const atualizarEstado = useCallback(async () => {
    setEstado(await estadoPush(telefone).catch((): EstadoPush => 'desativado'))
  }, [telefone])

  useEffect(() => {
    // Reinicia estado ao mudar telefone
    setEstado(null)
    setCarregandoEstado(true)
    
    if (!telefone) {
      const estadoInicial = pushSuportado() ? 'desativado' : 'nao_suportado'
      setEstado(estadoInicial)
      setCarregandoEstado(false)
      return
    }
    
    let ativo = true
    
    const verificarEstado = async () => {
      try {
        // Invalida cache para garantir estado real
        invalidarCacheEstado()
        
        // Verifica estado atual
        const novoEstado = await estadoPush(telefone)
        
        if (ativo) {
          setEstado(novoEstado)
          setCarregandoEstado(false)
          
          // Sincroniza inscrição em background se ativado
          if (novoEstado === 'ativado') {
            sincronizarPush(telefone).catch(() => {})
          }
        }
      } catch (error) {
        if (ativo) {
          setEstado('desativado')
          setCarregandoEstado(false)
        }
      }
    }
    
    verificarEstado()
    
    const parar = aoMudarInscricaoPush(() => {
      sincronizarPush(telefone).then(atualizarEstado).catch(() => {})
    })
    
    return () => {
      ativo = false
      parar()
    }
  }, [telefone, atualizarEstado])

  const shouldShowModal = useCallback(() => {
    if (!pushSuportado() || !estado || estado !== 'desativado') return false
    return localStorage.getItem(CHAVE_PREFERENCIA) === null
  }, [estado])

  const requestPermission = useCallback(async () => {
    if (!telefone) return false
    setProcessando(true)
    invalidarCacheEstado() // Limpa cache antes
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
    invalidarCacheEstado()
    try {
      const novoEstado = await desativarPush(telefone)
      setEstado(novoEstado)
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
    carregandoEstado,
    isSupported: pushSuportado(),
    precisaInstalarNoIOS: ehIOS() && !appInstalado() && !pushSuportado(),
    shouldShowModal,
    requestPermission,
    desativar,
    denyPermission,
    resetPreference,
  }
}
