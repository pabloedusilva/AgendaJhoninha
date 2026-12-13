/**
 * Notificações push do administrador/barbeiro (Web Push).
 *
 * Ativação sempre por ação do usuário (botão em Minha Conta):
 * permissão do navegador + inscrição no service worker + registro no
 * backend vinculado ao administrador autenticado. Ao logar, quem já
 * ativou tem a inscrição ressincronizada sem novo pedido de permissão.
 *
 * No iPhone/iPad, o push web só funciona com o painel instalado na
 * tela inicial (iOS 16.4+).
 */
import {
  buscarChavePublicaPush,
  consultarInscricaoPush,
  registrarInscricaoPush,
  removerInscricaoPush,
  type InscricaoPush,
} from './api'

export type EstadoPush =
  | 'nao_suportado'
  | 'nao_configurado'
  | 'negado'
  | 'desativado'
  | 'ativado'

const CHAVE_PREFERENCIA = 'admin_push_preference'

export function pushSuportado(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

export function ehIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
}

export function appInstalado(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  )
}

/** Converte a chave pública VAPID (base64url) para o formato do navegador. */
function chaveParaArrayBuffer(chaveBase64Url: string): ArrayBuffer {
  const preenchimento = '='.repeat((4 - (chaveBase64Url.length % 4)) % 4)
  const base64 = (chaveBase64Url + preenchimento).replace(/-/g, '+').replace(/_/g, '/')
  const bruto = window.atob(base64)
  const bytes = new Uint8Array(bruto.length)
  for (let i = 0; i < bruto.length; i += 1) bytes[i] = bruto.charCodeAt(i)
  return bytes.buffer
}

function paraInscricaoApi(inscricao: PushSubscription): InscricaoPush {
  const json = inscricao.toJSON()
  return {
    endpoint: inscricao.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
  }
}

async function inscricaoAtual(): Promise<PushSubscription | null> {
  if (!pushSuportado()) return null
  const registro = await navigator.serviceWorker.ready
  return registro.pushManager.getSubscription()
}

/** Estado atual sem pedir permissão nem alterar nada. */
export async function estadoPush(): Promise<EstadoPush> {
  if (!pushSuportado()) return 'nao_suportado'
  if (Notification.permission === 'denied') return 'negado'
  const inscricao = await inscricaoAtual().catch(() => null)
  if (!inscricao || Notification.permission !== 'granted') return 'desativado'
  const { inscrito, configurado } = await consultarInscricaoPush(inscricao.endpoint).catch(
    () => ({ inscrito: false, configurado: true }),
  )
  if (!configurado) return 'nao_configurado'
  return inscrito ? 'ativado' : 'desativado'
}

/** Ativa as notificações neste aparelho (ação do usuário). */
export async function ativarPush(): Promise<EstadoPush> {
  if (!pushSuportado()) return 'nao_suportado'

  const { configurado, chavePublica } = await buscarChavePublicaPush()
  if (!configurado || !chavePublica) return 'nao_configurado'

  const permissao = await Notification.requestPermission()
  if (permissao !== 'granted') {
    localStorage.setItem(CHAVE_PREFERENCIA, 'disabled')
    return permissao === 'denied' ? 'negado' : 'desativado'
  }

  const registro = await navigator.serviceWorker.ready
  let inscricao = await registro.pushManager.getSubscription()
  if (!inscricao) {
    inscricao = await registro.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: chaveParaArrayBuffer(chavePublica),
    })
  }
  await registrarInscricaoPush(paraInscricaoApi(inscricao))
  localStorage.setItem(CHAVE_PREFERENCIA, 'enabled')
  return 'ativado'
}

/** Desativa neste aparelho e remove a inscrição do backend. */
export async function desativarPush(): Promise<EstadoPush> {
  localStorage.setItem(CHAVE_PREFERENCIA, 'disabled')
  const inscricao = await inscricaoAtual().catch(() => null)
  if (inscricao) {
    await removerInscricaoPush(inscricao.endpoint).catch(() => {})
    await inscricao.unsubscribe().catch(() => false)
  }
  return pushSuportado() ? 'desativado' : 'nao_suportado'
}

/**
 * Ressincroniza a inscrição de quem já ativou (após login ou rotação
 * da inscrição). Nunca pede permissão sozinho.
 */
export async function sincronizarPush(): Promise<void> {
  if (!pushSuportado() || Notification.permission !== 'granted') return
  if (localStorage.getItem(CHAVE_PREFERENCIA) !== 'enabled') return
  const inscricao = await inscricaoAtual().catch(() => null)
  if (!inscricao) return
  await registrarInscricaoPush(paraInscricaoApi(inscricao)).catch(() => {})
}

/** Ouve o aviso do service worker de que a inscrição mudou. */
export function aoMudarInscricaoPush(ouvinte: () => void): () => void {
  if (!('serviceWorker' in navigator)) return () => {}
  const tratar = (evento: MessageEvent) => {
    if (evento.data?.tipo === 'push-inscricao-mudou') ouvinte()
  }
  navigator.serviceWorker.addEventListener('message', tratar)
  return () => navigator.serviceWorker.removeEventListener('message', tratar)
}
