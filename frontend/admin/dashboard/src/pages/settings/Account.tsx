import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, BellOff, Eye, EyeOff, Lock, User, Edit3, Save } from 'lucide-react'
import { useNotification } from '../../contexts/NotificationContext'
import { useAuth } from '../../app/providers/AuthProvider'
import { mensagemDeErro, trocarSenha } from '../../lib/api'
import {
  appInstalado,
  ativarPush,
  desativarPush,
  ehIOS,
  estadoPush,
  pushSuportado,
  type EstadoPush,
} from '../../lib/notificacoesPush'

export default function Account() {
  const { showSuccess, showError } = useNotification()
  const { administrador, encerrarSessaoLocal } = useAuth()
  const navigate = useNavigate()

  const [isEditingPassword, setIsEditingPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null)

  useEffect(() => {
    document.title = 'Agenda Jhoninha | Minha Conta'
  }, [])

  // Notificações push neste aparelho (Web Push).
  const [estadoNotificacoes, setEstadoNotificacoes] = useState<EstadoPush>(() =>
    pushSuportado() ? 'desativado' : 'nao_suportado',
  )
  const [processandoPush, setProcessandoPush] = useState(false)

  useEffect(() => {
    estadoPush().then(setEstadoNotificacoes).catch(() => {})
  }, [])

  const alternarNotificacoes = async () => {
    setProcessandoPush(true)
    try {
      const novoEstado =
        estadoNotificacoes === 'ativado' ? await desativarPush() : await ativarPush()
      setEstadoNotificacoes(novoEstado)
      if (novoEstado === 'ativado') {
        showSuccess('Notificações ativadas!', 'Você será avisado de novos agendamentos e cancelamentos.')
      } else if (novoEstado === 'negado') {
        showError('Permissão negada', 'Libere as notificações nas configurações do navegador.')
      } else if (novoEstado === 'nao_configurado') {
        showError('Push não configurado', 'Configure as chaves VAPID no servidor para ativar.')
      }
    } catch (error) {
      showError('Não foi possível alterar as notificações', mensagemDeErro(error))
      estadoPush().then(setEstadoNotificacoes).catch(() => {})
    } finally {
      setProcessandoPush(false)
    }
  }

  const handlePasswordEdit = () => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setIsEditingPassword(true)
    setMessage(null)
  }

  const handlePasswordSave = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      showError('Campos incompletos', 'Preencha todos os campos de senha')
      return
    }

    if (newPassword !== confirmPassword) {
      showError('Senhas diferentes', 'As senhas não coincidem')
      return
    }

    if (newPassword.length < 10) {
      showError('Senha muito curta', 'A nova senha deve ter no mínimo 10 caracteres')
      return
    }

    setIsSaving(true)

    try {
      await trocarSenha(currentPassword, newPassword)
      showSuccess(
        'Senha atualizada!',
        'Por segurança, todas as sessões foram encerradas. Entre novamente.'
      )
      // O backend encerra as sessões ao trocar a senha.
      encerrarSessaoLocal()
      navigate('/login', { replace: true })
    } catch (error) {
      showError('Erro ao atualizar', mensagemDeErro(error))
    } finally {
      setIsSaving(false)
    }
  }

  const handlePasswordCancel = () => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setIsEditingPassword(false)
    setShowNewPassword(false)
    setShowConfirmPassword(false)
    setMessage(null)
  }


  return (
    <div className="grid gap-8">
      {/* Header */}
      <div className="flex items-center justify-between animate-fade-in">
        <div>
          <h1 className="font-display text-4xl md:text-5xl text-gold mb-2">Minha Conta</h1>
          <p className="text-text-dim">Gerencie suas credenciais de acesso</p>
        </div>
      </div>

      {/* Message Alert */}
      {message && (
        <div 
          className={`animate-fade-in p-4 rounded-2xl border ${
            message.type === 'success' 
              ? 'bg-green-500/10 border-green-500/30 text-green-400' 
              : 'bg-red-500/10 border-red-500/30 text-red-400'
          }`}
        >
          <p className="text-sm font-medium">{message.text}</p>
        </div>
      )}

      <div className="grid gap-6 animate-fade-in-delayed">
        {/* Nome de Usuário (somente leitura: a API não permite trocar) */}
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gold/10 border border-gold/20 flex items-center justify-center text-gold">
                <User className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-semibold text-text">Nome de Usuário</h3>
                <p className="text-xs text-text-dim">Usado para fazer login</p>
              </div>
            </div>
          </div>

          <div className="relative">
            <input
              type="text"
              value={administrador?.usuario ?? ''}
              readOnly
              className="w-full px-4 py-3 bg-surface border border-border rounded-2xl text-text focus:outline-none cursor-default"
            />
          </div>
          {administrador?.nome && (
            <p className="text-xs text-text-dim mt-2">{administrador.nome}</p>
          )}
        </div>

        {/* Senha */}
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-semibold text-text">Senha</h3>
                <p className="text-xs text-text-dim">Mantenha sua conta segura</p>
              </div>
            </div>

            {!isEditingPassword && (
              <div className="flex items-center gap-2">
                <button
                  onClick={handlePasswordEdit}
                  className="flex items-center gap-2 px-4 py-2 rounded-full text-gold hover:bg-gold/10 transition-all hover:-translate-y-px"
                >
                  <Edit3 className="w-4 h-4" />
                  <span className="text-sm font-medium">Editar</span>
                </button>
              </div>
            )}
          </div>

          {isEditingPassword ? (
            <div className="grid gap-4">
              {/* Senha Atual */}
              <div className="relative">
                <label className="block text-sm font-medium text-text mb-2">Senha Atual</label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Digite sua senha atual"
                  className="w-full px-4 py-3 bg-surface border border-border rounded-2xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                  autoFocus
                />
              </div>

              {/* Nova Senha */}
              <div className="relative">
                <label className="block text-sm font-medium text-text mb-2">Nova Senha</label>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo de 10 caracteres"
                  className="w-full px-4 py-3 pr-12 bg-surface border border-border rounded-2xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword(!showNewPassword)}
                  className="absolute right-3 top-[42px] text-text-dim hover:text-text transition-colors"
                >
                  {showNewPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>

              {/* Confirmar Nova Senha */}
              <div className="relative">
                <label className="block text-sm font-medium text-text mb-2">Confirmar Nova Senha</label>
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirme a nova senha"
                  className="w-full px-4 py-3 pr-12 bg-surface border border-border rounded-2xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="absolute right-3 top-[42px] text-text-dim hover:text-text transition-colors"
                >
                  {showConfirmPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>

              <div className="flex gap-3">
                <button
                  onClick={handlePasswordSave}
                  disabled={isSaving}
                  className="btn btn-primary flex-1"
                >
                  {isSaving ? (
                    <>
                      <div className="w-4 h-4 border-2 border-[#1b1408] border-t-transparent rounded-full animate-spin" />
                      <span>Salvando...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>Salvar</span>
                    </>
                  )}
                </button>

                <button
                  onClick={handlePasswordCancel}
                  disabled={isSaving}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-red-500/30 text-red-400 font-semibold hover:border-red-500/50 hover:bg-red-500/5 transition-all hover:-translate-y-px disabled:opacity-50"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <div className="relative">
              <input
                type="text"
                value="••••••••••"
                readOnly
                aria-label="Senha atual (oculta)"
                className="w-full px-4 py-3 bg-surface border border-border rounded-2xl text-text focus:outline-none cursor-default font-mono"
              />
            </div>
          )}
        </div>

        {/* Notificações push */}
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gold/10 border border-gold/20 flex items-center justify-center text-gold">
                {estadoNotificacoes === 'ativado' ? (
                  <Bell className="w-5 h-5" />
                ) : (
                  <BellOff className="w-5 h-5" />
                )}
              </div>
              <div>
                <h3 className="text-lg font-semibold text-text">Notificações no aparelho</h3>
                <p className="text-xs text-text-dim">
                  {estadoNotificacoes === 'ativado'
                    ? 'Ativadas: novos agendamentos e cancelamentos chegam na hora.'
                    : estadoNotificacoes === 'negado'
                      ? 'Bloqueadas no navegador. Libere nas configurações do site.'
                      : estadoNotificacoes === 'nao_configurado'
                        ? 'Servidor sem chaves VAPID configuradas.'
                        : ehIOS() && !appInstalado() && !pushSuportado()
                          ? 'No iPhone, instale o painel na tela inicial para ativar.'
                          : estadoNotificacoes === 'nao_suportado'
                            ? 'Este navegador não suporta notificações push.'
                            : 'Receba aviso na hora quando um cliente agendar ou cancelar.'}
                </p>
              </div>
            </div>
            {(estadoNotificacoes === 'ativado' || estadoNotificacoes === 'desativado') && (
              <button
                onClick={alternarNotificacoes}
                disabled={processandoPush}
                className={
                  estadoNotificacoes === 'ativado'
                    ? 'flex items-center gap-2 px-4 py-2 rounded-full border border-red-500/30 text-red-400 font-semibold hover:bg-red-500/5 transition-all disabled:opacity-50'
                    : 'btn btn-primary'
                }
              >
                {processandoPush
                  ? 'Aguarde...'
                  : estadoNotificacoes === 'ativado'
                    ? 'Desativar'
                    : 'Ativar notificações'}
              </button>
            )}
          </div>
        </div>

        {/* Informação de Segurança */}
        <div className="p-4 rounded-2xl bg-blue-500/5 border border-blue-500/20">
          <div className="flex gap-3">
            <div className="flex-shrink-0 w-5 h-5 text-blue-400">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <div className="text-sm text-blue-400">
              <p className="font-medium mb-1">Dicas de Segurança</p>
              <ul className="space-y-1 text-blue-400/80">
                <li>• Use uma senha forte, com pelo menos 10 caracteres</li>
                <li>• Nunca compartilhe suas credenciais com terceiros</li>
                <li>• Altere sua senha regularmente</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
