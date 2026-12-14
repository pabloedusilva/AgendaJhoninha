import { useState, useEffect } from 'react'
import { Eye, EyeOff, Lock, User, Edit3, Save } from 'lucide-react'
import { useNotification } from '../../contexts/NotificationContext'
import { useAuth } from '../../app/providers/AuthProvider'
import { mensagemDeErro, trocarSenha, trocarUsuario } from '../../lib/api'

export default function Account() {
  const { showSuccess, showError } = useNotification()
  const { administrador, atualizarAdministrador } = useAuth()

  const [isEditingPassword, setIsEditingPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const [isEditingUsername, setIsEditingUsername] = useState(false)
  const [newUsername, setNewUsername] = useState('')
  const [usernamePassword, setUsernamePassword] = useState('')
  const [isSavingUsername, setIsSavingUsername] = useState(false)

  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null)

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard | Minha Conta'
  }, [])

  const handleUsernameEdit = () => {
    setNewUsername(administrador?.usuario ?? '')
    setUsernamePassword('')
    setIsEditingUsername(true)
    setMessage(null)
  }

  const handleUsernameSave = async () => {
    const usuario = newUsername.trim()
    if (!usuario || !usernamePassword) {
      showError('Campos incompletos', 'Informe o novo usuário e sua senha atual')
      return
    }
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(usuario)) {
      showError(
        'Usuário inválido',
        'Use de 3 a 30 caracteres: letras, números, ponto, hífen ou sublinhado'
      )
      return
    }
    setIsSavingUsername(true)
    try {
      const sessao = await trocarUsuario(usuario, usernamePassword)
      atualizarAdministrador(sessao.administrador)
      setIsEditingUsername(false)
      setUsernamePassword('')
      showSuccess(
        'Usuário atualizado!',
        'Você continua conectado neste aparelho. As outras sessões foram encerradas.'
      )
    } catch (error) {
      // Senha errada ou usuário em uso: só mostra o erro, sem deslogar.
      showError('Erro ao atualizar', mensagemDeErro(error))
    } finally {
      setIsSavingUsername(false)
    }
  }

  const handleUsernameCancel = () => {
    setNewUsername('')
    setUsernamePassword('')
    setIsEditingUsername(false)
    setMessage(null)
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

    if (newPassword.length < 10 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      showError(
        'Senha fraca',
        'A nova senha deve ter pelo menos 10 caracteres, com letra e número'
      )
      return
    }

    if (newPassword === currentPassword) {
      showError('Senha igual', 'A nova senha deve ser diferente da senha atual')
      return
    }

    setIsSaving(true)

    try {
      const sessao = await trocarSenha(currentPassword, newPassword)
      atualizarAdministrador(sessao.administrador)
      setIsEditingPassword(false)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      showSuccess(
        'Senha atualizada!',
        'Você continua conectado neste aparelho. As outras sessões foram encerradas.'
      )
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
        {/* Nome de Usuário */}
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

            {!isEditingUsername && (
              <div className="flex items-center gap-2">
                <button
                  onClick={handleUsernameEdit}
                  className="flex items-center gap-2 px-4 py-2 rounded-full text-gold hover:bg-gold/10 transition-all hover:-translate-y-px"
                >
                  <Edit3 className="w-4 h-4" />
                  <span className="text-sm font-medium">Editar</span>
                </button>
              </div>
            )}
          </div>

          {isEditingUsername ? (
            <div className="grid gap-4">
              <div className="relative">
                <label className="block text-sm font-medium text-text mb-2">Novo Nome de Usuário</label>
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="Letras, números, ponto, hífen ou sublinhado"
                  autoComplete="username"
                  className="w-full px-4 py-3 bg-surface border border-border rounded-2xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                  autoFocus
                />
              </div>

              <div className="relative">
                <label className="block text-sm font-medium text-text mb-2">Senha Atual</label>
                <input
                  type="password"
                  value={usernamePassword}
                  onChange={(e) => setUsernamePassword(e.target.value)}
                  placeholder="Digite sua senha atual para confirmar"
                  autoComplete="current-password"
                  className="w-full px-4 py-3 bg-surface border border-border rounded-2xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                />
              </div>

              <div className="flex gap-3">
                <button
                  onClick={handleUsernameSave}
                  disabled={isSavingUsername}
                  className="btn btn-primary flex-1"
                >
                  {isSavingUsername ? (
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
                  onClick={handleUsernameCancel}
                  disabled={isSavingUsername}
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
                value={administrador?.usuario ?? ''}
                readOnly
                className="w-full px-4 py-3 bg-surface border border-border rounded-2xl text-text focus:outline-none cursor-default"
              />
            </div>
          )}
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
                  placeholder="Mínimo de 10 caracteres, com letra e número"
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
                <li>• Use uma senha forte, com pelo menos 10 caracteres, letra e número</li>
                <li>• Ao trocar a senha ou o usuário, você continua conectado aqui e as outras sessões são encerradas</li>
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
