import { useEffect, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useNotification } from '../../contexts/NotificationContext'
import { getFotoProfissionalSrcSet, getImageSrc } from '../../utils/imageHelpers'
import ImageWithFallback from '../../components/ui/ImageWithFallback'
import {
  atualizarBarbeiro,
  criarBarbeiro,
  desativarBarbeiro,
  enviarFotoBarbeiro,
  listarBarbeiros,
  removerFotoBarbeiro,
  mensagemDeErro,
  type BarbeiroApi,
} from '../../lib/api'
import {
  IMAGEM_PROFISSIONAL_PADRAO,
  IMAGEM_PROFISSIONAL_PADRAO_SRCSET,
} from '@imagens/catalogo'

// Mesmo teto que o backend aplica na leitura do corpo: conferir no
// aparelho evita enviar arquivo grande para só então receber erro.
const LIMITE_FOTO_BYTES = 5 * 1024 * 1024
const TIPOS_FOTO_ACEITOS = ['image/jpeg', 'image/png', 'image/webp']

interface Professional {
  id: string
  name: string
  specialty: string
  image: string
  fotoUrl?: string
  fotoOrigem: 'enviada' | 'externa' | 'sem-imagem'
  active: boolean
}

function paraProfissionalUi(barbeiro: BarbeiroApi): Professional {
  return {
    id: barbeiro.id,
    name: barbeiro.nome,
    specialty: barbeiro.especialidade ?? '',
    image: getImageSrc(barbeiro.fotoUrl),
    fotoUrl: barbeiro.fotoUrl,
    fotoOrigem: barbeiro.fotoOrigem ?? (barbeiro.fotoUrl ? 'externa' : 'sem-imagem'),
    active: barbeiro.ativo,
  }
}

export default function Staff() {
  const { showSuccess, showError } = useNotification()
  const [professionals, setProfessionals] = useState<Professional[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [editingProfessional, setEditingProfessional] = useState<Professional | null>(null)
  const [deleteProfessionalId, setDeleteProfessionalId] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const [formData, setFormData] = useState({
    name: '',
    specialty: '',
    active: true
  })
  // Foto do modal: manter a atual, enviar uma nova do aparelho ou
  // ficar sem imagem (imagem padrão do profissional na tela).
  const [fotoModo, setFotoModo] = useState<'atual' | 'nova' | 'sem-imagem'>('sem-imagem')
  const [arquivoFoto, setArquivoFoto] = useState<File | null>(null)
  const [previewFoto, setPreviewFoto] = useState<string | null>(null)
  const [erroFoto, setErroFoto] = useState<string | null>(null)

  // A prévia local usa URL temporária do navegador; revogar ao
  // trocar/fechar evita segurar o arquivo na memória da aba.
  useEffect(() => {
    return () => {
      if (previewFoto) URL.revokeObjectURL(previewFoto)
    }
  }, [previewFoto])

  const limparArquivoFoto = () => {
    setArquivoFoto(null)
    setPreviewFoto(null)
    setErroFoto(null)
  }

  const escolherFoto = (arquivo: File | undefined) => {
    if (!arquivo) return
    if (!TIPOS_FOTO_ACEITOS.includes(arquivo.type)) {
      setErroFoto('Formato não aceito. Escolha uma foto JPG, PNG ou WebP.')
      return
    }
    if (arquivo.size > LIMITE_FOTO_BYTES) {
      setErroFoto('A foto passa de 5 MB. Escolha uma imagem menor.')
      return
    }
    setErroFoto(null)
    setArquivoFoto(arquivo)
    setPreviewFoto(URL.createObjectURL(arquivo))
    setFotoModo('nova')
  }

  const loadProfessionals = useCallback(async () => {
    setIsLoading(true)
    setErro(null)
    try {
      setProfessionals((await listarBarbeiros()).map(paraProfissionalUi))
    } catch (error) {
      setErro(mensagemDeErro(error, 'Não foi possível carregar os profissionais.'))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard'
    loadProfessionals()
  }, [loadProfessionals])

  const openAddModal = () => {
    setEditingProfessional(null)
    setFormData({ name: '', specialty: '', active: true })
    limparArquivoFoto()
    setFotoModo('sem-imagem')
    setModalOpen(true)
  }

  const openEditModal = (professional: Professional) => {
    setEditingProfessional(professional)
    setFormData({
      name: professional.name,
      specialty: professional.specialty,
      active: professional.active
    })
    limparArquivoFoto()
    setFotoModo(professional.fotoOrigem === 'sem-imagem' ? 'sem-imagem' : 'atual')
    setModalOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (erroFoto) return
    const dados = {
      nome: formData.name.trim(),
      especialidade: formData.specialty.trim() || undefined,
      ativo: formData.active
    }
    setIsSaving(true)
    try {
      // Primeiro os dados do profissional; a foto vai em seguida,
      // porque o upload precisa do id dele. Se a foto falhar, o
      // cadastro já salvo vira o item em edição para tentar de novo
      // sem duplicar o profissional.
      let salvo = editingProfessional
        ? paraProfissionalUi(await atualizarBarbeiro(editingProfessional.id, dados))
        : paraProfissionalUi(await criarBarbeiro(dados))
      setProfessionals((prev) =>
        editingProfessional
          ? prev.map((prof) => (prof.id === salvo.id ? salvo : prof))
          : [...prev, salvo],
      )
      setEditingProfessional(salvo)
      try {
        if (fotoModo === 'nova' && arquivoFoto) {
          await enviarFotoBarbeiro(salvo.id, arquivoFoto)
        } else if (fotoModo === 'sem-imagem' && salvo.fotoOrigem !== 'sem-imagem') {
          await removerFotoBarbeiro(salvo.id)
        }
      } catch (error) {
        await loadProfessionals()
        showError(
          'Profissional salvo, mas a foto não',
          `${mensagemDeErro(error)} Tente enviar a foto novamente.`,
        )
        return
      }
      await loadProfessionals()
      showSuccess(
        editingProfessional ? 'Profissional atualizado!' : 'Profissional adicionado!',
        'As alterações foram salvas com sucesso.',
      )
      setModalOpen(false)
    } catch (error) {
      showError('Erro ao salvar', mensagemDeErro(error))
    } finally {
      setIsSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    setIsDeleting(true)
    try {
      const desativado = paraProfissionalUi(await desativarBarbeiro(id))
      setProfessionals((prev) =>
        prev.map((prof) => (prof.id === id ? desativado : prof)),
      )
      setDeleteProfessionalId(null)
      showSuccess('Profissional desativado!', 'Ele não aparece mais para agendamento.')
    } catch (error) {
      showError('Erro ao desativar', mensagemDeErro(error))
    } finally {
      setIsDeleting(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-text-dim">Carregando profissionais...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-8">
      {/* Header */}
      <div className="flex items-center justify-between animate-fade-in">
        <div>
          <h1 className="font-display text-4xl md:text-5xl text-gold mb-2">Profissionais</h1>
          <p className="text-text-dim">Gerencie sua equipe de profissionais</p>
        </div>
        <button onClick={openAddModal} className="btn btn-primary">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Novo Profissional
        </button>
      </div>

      {/* Professionals Grid */}
      {erro ? (
        <div className="card text-center py-12">
          <p className="text-text font-semibold mb-2">Erro ao carregar profissionais</p>
          <p className="text-text-dim mb-6">{erro}</p>
          <button onClick={loadProfessionals} className="btn btn-primary">
            Tentar novamente
          </button>
        </div>
      ) : professionals.length === 0 ? (
        <div className="card text-center py-12">
          <div className="w-16 h-16 rounded-full bg-surface border border-border flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-text-dim" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
            </svg>
          </div>
          <p className="text-text-dim">Nenhum profissional cadastrado</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-fade-in-delayed">
          {professionals.map((professional) => (
            <div key={professional.id} className={`card card-hover text-center relative ${professional.active ? '' : 'opacity-60 grayscale'}`}>
              {!professional.active && (
                <span className="absolute top-4 left-4 px-2.5 py-1 rounded-full text-xs font-medium border bg-red-400/15 border-red-400/30 text-red-400">
                  Inativo
                </span>
              )}
              <ImageWithFallback
                src={professional.image}
                srcSet={getFotoProfissionalSrcSet(professional.fotoUrl)}
                alt={professional.name}
                containerClassName="w-32 h-32 mx-auto mb-4 rounded-full bg-surface border-4 border-gold/20"
                className="w-full h-full object-cover"
                width={256}
                height={256}
                sizes="128px"
              />
              <h3 className="text-xl font-semibold text-text mb-1">{professional.name}</h3>
              {professional.specialty && (
                <p className="text-sm text-text-dim mb-2">{professional.specialty}</p>
              )}
              <div className="flex gap-2 pt-4 border-t border-border">
                <button
                  onClick={() => openEditModal(professional)}
                  className="btn btn-outline flex-1"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                  Editar
                </button>
                <button
                  onClick={() => setDeleteProfessionalId(professional.id)}
                  className="btn btn-outline text-red-400 border-red-500/20 hover:bg-red-500/10"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add/Edit Modal - Fullscreen */}
      {modalOpen && (
        createPortal(
          <div className="modal-fullscreen">
            <div className="max-w-2xl mx-auto px-4 pt-6 pb-4 md:p-8">
            {/* Header */}
            <div className="flex items-center justify-between mb-8">
              <div>
                <h2 className="font-display text-3xl md:text-4xl text-gold mb-2">
                  {editingProfessional ? 'Editar Profissional' : 'Novo Profissional'}
                </h2>
                <p className="text-text-dim">Preencha os dados do profissional</p>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full hover:bg-surface flex items-center justify-center text-text-dim hover:text-text transition-colors flex-shrink-0"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="grid gap-6">
              <div className="card">
                {/* Foto do profissional: arquivo do aparelho ou sem imagem */}
                <div className="flex flex-col items-center mb-6">
                  <ImageWithFallback
                    src={
                      fotoModo === 'nova' && previewFoto
                        ? previewFoto
                        : fotoModo === 'sem-imagem'
                          ? IMAGEM_PROFISSIONAL_PADRAO
                          : (editingProfessional?.image ?? IMAGEM_PROFISSIONAL_PADRAO)
                    }
                    srcSet={
                      fotoModo === 'sem-imagem'
                        ? IMAGEM_PROFISSIONAL_PADRAO_SRCSET
                        : fotoModo === 'atual'
                          ? getFotoProfissionalSrcSet(editingProfessional?.fotoUrl)
                          : undefined
                    }
                    alt="Foto do profissional"
                    containerClassName="w-40 h-40 mb-4 rounded-full bg-surface border-4 border-gold/20"
                    className="w-full h-full object-cover"
                    width={320}
                    height={320}
                    sizes="160px"
                  />
                  <div className="flex flex-wrap justify-center gap-2">
                    <label
                      className={`btn cursor-pointer ${fotoModo === 'nova' ? 'btn-primary' : 'btn-outline'}`}
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                      </svg>
                      {fotoModo === 'nova' ? 'Trocar foto' : 'Escolher foto'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        aria-label="Escolher foto do profissional no aparelho"
                        disabled={isSaving}
                        onChange={(e) => {
                          escolherFoto(e.target.files?.[0])
                          e.target.value = ''
                        }}
                      />
                    </label>
                    {editingProfessional && editingProfessional.fotoOrigem !== 'sem-imagem' && fotoModo !== 'atual' && (
                      <button
                        type="button"
                        className="btn btn-outline"
                        disabled={isSaving}
                        onClick={() => {
                          limparArquivoFoto()
                          setFotoModo('atual')
                        }}
                      >
                        Manter foto atual
                      </button>
                    )}
                    <button
                      type="button"
                      className={`btn ${fotoModo === 'sem-imagem' ? 'btn-primary' : 'btn-outline'}`}
                      disabled={isSaving}
                      aria-pressed={fotoModo === 'sem-imagem'}
                      onClick={() => {
                        limparArquivoFoto()
                        setFotoModo('sem-imagem')
                      }}
                    >
                      Sem imagem
                    </button>
                  </div>
                  <p className="text-xs text-text-dim mt-3 text-center max-w-sm">
                    {fotoModo === 'sem-imagem'
                      ? 'Sem foto própria: aparece a imagem padrão do profissional.'
                      : 'Foto JPG, PNG ou WebP de até 5 MB. Ela é otimizada antes de ser guardada.'}
                  </p>
                  {erroFoto && (
                    <p role="alert" className="text-sm text-red-400 mt-2 text-center">
                      {erroFoto}
                    </p>
                  )}
                </div>

                {/* Form Fields */}
                <div className="grid gap-6">
                  <div>
                    <label className="block text-sm font-medium text-text mb-2">Nome Completo</label>
                    <input
                      type="text"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                      placeholder="Ex: João Silva"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-text mb-2">Especialidade (opcional)</label>
                    <input
                      type="text"
                      value={formData.specialty}
                      onChange={(e) => setFormData({ ...formData, specialty: e.target.value })}
                      className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                      placeholder="Ex: Degradê e barba"
                    />
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      className="w-5 h-5 rounded border-border bg-surface text-gold focus:ring-2 focus:ring-gold/60"
                      checked={formData.active}
                      onChange={(e) => setFormData({ ...formData, active: e.target.checked })}
                    />
                    <span className="text-sm text-text">Profissional ativo</span>
                  </label>
                </div>
              </div>

              {/* Actions */}
              <div className="flex gap-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="btn btn-outline flex-1"
                  disabled={isSaving}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary flex-1" disabled={isSaving}>
                  {isSaving
                    ? 'Salvando...'
                    : editingProfessional
                      ? 'Salvar Alterações'
                      : 'Adicionar Profissional'}
                </button>
              </div>
            </form>
            </div>
          </div>,
          document.body
        )
      )}

      {/* Delete Confirmation Modal */}
      {deleteProfessionalId && (
        createPortal(
          <div className="modal-overlay" onClick={() => setDeleteProfessionalId(null)}>
            <div className="modal-content p-6 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-xl font-semibold text-text mb-4">Desativar Profissional</h3>
            <p className="text-text-dim mb-6">
              Tem certeza que deseja desativar este profissional? Ele deixará de aparecer para agendamento, mas pode ser reativado depois.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteProfessionalId(null)}
                className="btn btn-outline flex-1"
                disabled={isDeleting}
              >
                Cancelar
              </button>
              <button
                onClick={() => handleDelete(deleteProfessionalId)}
                className="btn btn-danger flex-1"
                disabled={isDeleting}
              >
                {isDeleting ? 'Desativando...' : 'Desativar'}
              </button>
            </div>
            </div>
          </div>,
          document.body
        )
      )}
    </div>
  )
}
