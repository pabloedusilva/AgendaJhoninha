/**
 * Tela sem internet compartilhada entre o app do cliente e a
 * dashboard: um único componente garante a mesma experiência,
 * os mesmos textos e o mesmo visual nos dois aplicativos.
 *
 * Ela apenas informa e tenta reconectar. Não navega sozinha no
 * uso normal: quem chama mantém a página atual montada atrás
 * desta tela, preservando rota, formulário e estado. Na rota
 * direta /offline, o chamador pode informar para onde voltar
 * quando a conexão retornar.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LOGO, LOGO_SRCSET } from '@imagens/catalogo'
import './TelaSemInternet.css'

interface TelaSemInternetProps {
  /** Dispara uma nova verificação imediata de conexão/backend. */
  aoTentarNovamente?: () => void | Promise<void>
  /** Usado somente na rota direta /offline ao reconectar. */
  aoReconectar?: () => void
  /** Mostra a ação de voltar quando a tela é uma página direta. */
  aoVoltar?: () => void
}

type EstadoTela = 'sem-internet' | 'verificando' | 'voltou' | 'ainda-sem-internet'

/**
 * Símbolo de conexão desenhado em SVG: somente os arcos, o ponto
 * e, quando offline, o corte diagonal. Sem fundo, sem borda e
 * sem círculo ao redor. O traço de corte usa a cor do fundo para
 * abrir um respiro limpo entre a diagonal e os arcos.
 */
function IconeConexao({ online }: { online: boolean }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3.2" aria-hidden="true">
      <path d="M4 22a27 27 0 0 1 40 0" strokeLinecap="round" />
      <path d="M9.5 28a19 19 0 0 1 29 0" strokeLinecap="round" />
      <path d="M15 34a11 11 0 0 1 18 0" strokeLinecap="round" />
      <circle cx="24" cy="39" r="2.2" fill="currentColor" stroke="none" />
      {!online && (
        <>
          <path className="tela-sem-internet__icone-corte" d="M8 8l32 32" strokeLinecap="round" />
          <path d="M8 8l32 32" strokeLinecap="round" />
        </>
      )}
    </svg>
  )
}

export default function TelaSemInternet({
  aoTentarNovamente,
  aoReconectar,
  aoVoltar,
}: TelaSemInternetProps) {
  const [estado, setEstado] = useState<EstadoTela>(() =>
    typeof navigator !== 'undefined' && navigator.onLine ? 'voltou' : 'sem-internet',
  )
  const [logoVisivel, setLogoVisivel] = useState(true)
  const tituloRef = useRef<HTMLHeadingElement>(null)
  const conteudoRef = useRef<HTMLElement>(null)
  const reconectouRef = useRef(false)

  const avisarReconexao = useCallback(() => {
    if (reconectouRef.current) return
    reconectouRef.current = true
    setEstado('voltou')
    aoReconectar?.()
  }, [aoReconectar])

  useEffect(() => {
    const aoFicarOnline = () => avisarReconexao()
    const aoFicarOffline = () => {
      reconectouRef.current = false
      setEstado('sem-internet')
    }

    window.addEventListener('online', aoFicarOnline)
    window.addEventListener('offline', aoFicarOffline)
    if (navigator.onLine) avisarReconexao()

    return () => {
      window.removeEventListener('online', aoFicarOnline)
      window.removeEventListener('offline', aoFicarOffline)
    }
  }, [avisarReconexao])

  useEffect(() => {
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== 'Tab' || !conteudoRef.current) return
      const focaveis = Array.from(
        conteudoRef.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (!focaveis.length) return
      const primeiro = focaveis[0]
      const ultimo = focaveis[focaveis.length - 1]
      if (evento.shiftKey && document.activeElement === primeiro) {
        evento.preventDefault()
        ultimo.focus()
      } else if (!evento.shiftKey && document.activeElement === ultimo) {
        evento.preventDefault()
        primeiro.focus()
      }
    }
    document.addEventListener('keydown', aoTeclar)
    return () => document.removeEventListener('keydown', aoTeclar)
  }, [])

  const tentarNovamente = useCallback(async () => {
    if (estado === 'verificando') return
    setEstado('verificando')

    // Mesmo sem rede, a ação precisa responder ao toque. A
    // verificação real continua automática no chamador; aqui só
    // confirmamos o estado do aparelho e pedimos nova tentativa.
    await Promise.allSettled([
      Promise.resolve().then(() => aoTentarNovamente?.()),
      new Promise((resolver) => window.setTimeout(resolver, 650)),
    ])

    if (navigator.onLine) {
      avisarReconexao()
    } else {
      setEstado('ainda-sem-internet')
    }
  }, [aoTentarNovamente, avisarReconexao, estado])

  const verificando = estado === 'verificando'
  const voltou = estado === 'voltou'

  return createPortal(
    <main
      className="tela-sem-internet"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="tela-sem-internet-titulo"
      aria-describedby={voltou ? 'tela-sem-internet-descricao' : undefined}
    >
      <section ref={conteudoRef} className="tela-sem-internet__conteudo">
        {logoVisivel && (
          <img
            className="tela-sem-internet__logo"
            src={LOGO}
            srcSet={LOGO_SRCSET}
            sizes="(max-width: 480px) 150px, 180px"
            alt="AgendaJhoninha"
            width={800}
            height={800}
            onError={() => setLogoVisivel(false)}
          />
        )}

        <div
          className={`tela-sem-internet__icone${voltou ? ' tela-sem-internet__icone--voltou' : ''}`}
          aria-hidden="true"
        >
          <IconeConexao online={voltou} />
        </div>

        <div className="tela-sem-internet__textos">
          <h1
            id="tela-sem-internet-titulo"
            ref={tituloRef}
            tabIndex={-1}
            className="tela-sem-internet__titulo"
          >
            {voltou ? 'Você voltou a ficar online' : 'Você está offline'}
          </h1>
          {voltou && (
            <p id="tela-sem-internet-descricao" className="tela-sem-internet__descricao">
              Estamos retomando de onde você parou.
            </p>
          )}
          {estado === 'ainda-sem-internet' && (
            <p className="tela-sem-internet__aviso" role="status">
              Ainda não foi possível conectar. Confira a rede e tente outra vez.
            </p>
          )}
        </div>

        {!voltou && (
          <ul className="tela-sem-internet__dicas" aria-label="O que conferir">
            <li>Confira o Wi-Fi ou os dados móveis</li>
            <li>Desative o modo avião</li>
          </ul>
        )}

        <div className="tela-sem-internet__acoes">
          {!voltou && (
            <button
              type="button"
              className="btn btn-primary tela-sem-internet__botao"
              onClick={tentarNovamente}
              disabled={verificando}
              aria-busy={verificando}
            >
              <svg
                className={verificando ? 'tela-sem-internet__girando' : undefined}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path
                  d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {verificando ? 'Verificando...' : 'Tentar novamente'}
            </button>
          )}
          {aoVoltar && (
            <button
              type="button"
              className="btn btn-outline tela-sem-internet__botao"
              onClick={aoVoltar}
            >
              Voltar
            </button>
          )}
        </div>
      </section>

      <p className="tela-sem-internet__rodape">
        Desenvolvido por <strong>Pablo Silva</strong>
      </p>
    </main>,
    document.body,
  )
}
