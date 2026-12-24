import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface AvisoExibicao {
  titulo: string
  descricao: string
}

interface AvisoModalProps {
  aviso: AvisoExibicao
  /** Posição na fila quando há mais de um aviso vigente. */
  posicao?: number
  total?: number
  onFechar: () => void
}

/**
 * Modal de aviso compartilhado entre app do cliente e prévia da
 * dashboard: um único componente garante que a prévia seja fiel.
 * Sem imagem, só triângulo de atenção, título, descrição e botão.
 * O fechamento libera após 3 segundos de leitura.
 */
export default function AvisoModal({ aviso, posicao = 1, total = 1, onFechar }: AvisoModalProps) {
  const [segundosRestantes, setSegundosRestantes] = useState(3)
  const botaoRef = useRef<HTMLButtonElement>(null)
  const tituloId = useId()
  const descricaoId = useId()
  const podeFechar = segundosRestantes === 0

  useEffect(() => {
    setSegundosRestantes(3)
    const inicio = Date.now()
    const intervalo = window.setInterval(() => {
      const restantes = Math.max(0, 3 - Math.floor((Date.now() - inicio) / 1000))
      setSegundosRestantes(restantes)
      if (restantes === 0) window.clearInterval(intervalo)
    }, 100)
    return () => window.clearInterval(intervalo)
  }, [aviso.titulo, aviso.descricao, posicao])

  useEffect(() => {
    if (podeFechar) botaoRef.current?.focus()
  }, [podeFechar])

  useEffect(() => {
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape' && podeFechar) onFechar()
      // O único controle é o botão: Tab não escapa do modal.
      if (evento.key === 'Tab') {
        evento.preventDefault()
        botaoRef.current?.focus()
      }
    }
    document.addEventListener('keydown', aoTeclar)
    return () => document.removeEventListener('keydown', aoTeclar)
  }, [onFechar, podeFechar])

  return createPortal(
    <div
      className="fixed inset-0 z-[2147483647] grid place-items-center backdrop-blur-sm bg-bg/80 p-4"
      onClick={() => {
        if (podeFechar) onFechar()
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={tituloId}
        aria-describedby={descricaoId}
        className="card w-full max-w-md"
        onClick={(evento) => evento.stopPropagation()}
      >
        <div className="grid gap-5 text-center">
          <div className="mx-auto w-14 h-14 rounded-full bg-gold/15 border border-gold/30 grid place-items-center">
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="text-gold"
              aria-hidden="true"
            >
              <path
                d="M12 3 2.5 20h19L12 3Z"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path d="M12 9v5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <circle cx="12" cy="17" r="1" fill="currentColor" />
            </svg>
          </div>

          <div className="grid gap-2">
            <h3 id={tituloId} className="font-display text-gold text-2xl md:text-3xl leading-tight">
              {aviso.titulo}
            </h3>
            <p id={descricaoId} className="text-text/80 text-sm md:text-base leading-relaxed whitespace-pre-line">
              {aviso.descricao}
            </p>
            {total > 1 && (
              <p className="text-text/50 text-xs" aria-label={`Aviso ${posicao} de ${total}`}>
                {posicao} de {total}
              </p>
            )}
          </div>

          <div className="grid gap-2">
            <button
              ref={botaoRef}
              type="button"
              disabled={!podeFechar}
              onClick={onFechar}
              className="btn btn-primary w-full py-3 disabled:cursor-not-allowed disabled:bg-[#2a2a2a] disabled:text-text/40 disabled:border-border"
              aria-live="polite"
            >
              {podeFechar ? 'Entendi' : `Entendi (${segundosRestantes})`}
            </button>
            <div className="h-1 overflow-hidden rounded-full bg-border" aria-hidden="true">
              <div
                className="h-full rounded-full bg-gold transition-[width] duration-100 ease-linear"
                style={{ width: `${((3 - segundosRestantes) / 3) * 100}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
