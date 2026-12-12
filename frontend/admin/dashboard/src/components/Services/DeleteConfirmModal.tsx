import { createPortal } from 'react-dom'

interface DeleteConfirmModalProps {
  isOpen: boolean
  onConfirm: () => void
  onCancel: () => void
  isDeleting?: boolean
}

export default function DeleteConfirmModal({ isOpen, onConfirm, onCancel, isDeleting = false }: DeleteConfirmModalProps) {
  if (!isOpen) return null

  return createPortal(
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-content p-6 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-xl font-semibold text-text mb-4">Desativar Serviço</h3>
        <p className="text-text-dim mb-6">
          Tem certeza que deseja desativar este serviço? Ele deixará de aparecer para agendamento, mas pode ser reativado depois.
        </p>
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="btn btn-outline flex-1"
            disabled={isDeleting}
          >
            Cancelar
          </button>
          <button
            onClick={onConfirm}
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
}
