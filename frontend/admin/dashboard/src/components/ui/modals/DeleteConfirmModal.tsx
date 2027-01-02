import { createPortal } from 'react-dom'
import { useEffect } from 'react'

interface DeleteConfirmModalProps {
  /** Controla a visibilidade do modal */
  isOpen: boolean
  /** Título do modal */
  title: string
  /** Mensagem de confirmação exibida ao usuário */
  message: string
  /** Texto do botão de confirmação (padrão: "Excluir") */
  confirmLabel?: string
  /** Callback executado quando o usuário confirma a exclusão */
  onConfirm: () => void
  /** Callback executado quando o usuário cancela */
  onCancel: () => void
  /** Indica se a exclusão está em andamento */
  isDeleting?: boolean
  /** Texto durante a confirmação (padrão: "Excluindo...") */
  loadingLabel?: string
}

/**
 * Modal de confirmação de exclusão reutilizável.
 * 
 * Componente usado para confirmar ações destrutivas como
 * exclusão de avisos, barbeiros, serviços, bloqueios, etc.
 * 
 * @example
 * ```tsx
 * <DeleteConfirmModal
 *   isOpen={showModal}
 *   title="Excluir aviso"
 *   message="Tem certeza que deseja excluir este aviso?"
 *   onConfirm={handleDelete}
 *   onCancel={() => setShowModal(false)}
 *   isDeleting={isLoading}
 * />
 * ```
 */
export default function DeleteConfirmModal({
  isOpen,
  title,
  message,
  confirmLabel = 'Excluir',
  onConfirm,
  onCancel,
  isDeleting = false,
  loadingLabel = 'Excluindo...',
}: DeleteConfirmModalProps) {
  // Fecha o modal ao pressionar ESC (exceto durante exclusão)
  useEffect(() => {
    if (!isOpen) return

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) {
        onCancel()
      }
    }

    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [isOpen, isDeleting, onCancel])

  if (!isOpen) return null

  return createPortal(
    <div 
      className="modal-overlay" 
      onClick={!isDeleting ? onCancel : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-modal-title"
      aria-describedby="delete-modal-description"
    >
      <div 
        className="modal-content p-6 w-full max-w-md" 
        onClick={(e) => e.stopPropagation()}
      >
        <h3 
          id="delete-modal-title"
          className="text-xl font-semibold text-text mb-4"
        >
          {title}
        </h3>
        <p 
          id="delete-modal-description"
          className="text-text-dim mb-6 leading-relaxed"
        >
          {message}
        </p>
        <div className="flex gap-3">
          <button 
            onClick={onCancel} 
            className="btn btn-outline flex-1" 
            disabled={isDeleting}
            type="button"
          >
            Cancelar
          </button>
          <button 
            onClick={onConfirm} 
            className="btn btn-danger flex-1" 
            disabled={isDeleting}
            type="button"
          >
            {isDeleting ? loadingLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
