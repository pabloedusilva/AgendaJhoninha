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
  const cartaoRef = useRef<HTMLElement>(null)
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
      if (evento.key !== 'Tab' || !cartaoRef.current) return
      const focaveis = Array.from(
        cartaoRef.current.querySelectorAll<HTMLElement>(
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
      aria-describedby="tela-sem-internet-descricao"
    >
      <section ref={cartaoRef} className="tela-sem-internet__cartao card">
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
          {voltou ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0" strokeLinecap="round" />
              <circle cx="12" cy="19.2" r="1" fill="currentColor" stroke="none" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="m3 3 18 18" strokeLinecap="round" />
              <path
                d="M8.5 16a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 3.2-2.3M12 8c2.8 0 5.4 1 7.5 2.8M1.8 9a15 15 0 0 1 5.2-3.1"
                strokeLinecap="round"
              />
              <circle cx="12" cy="19.2" r="1" fill="currentColor" stroke="none" />
            </svg>
          )}
        </div>

        <div className="tela-sem-internet__textos">
          <p className="tela-sem-internet__selo" aria-live="polite">
            <span className="tela-sem-internet__ponto" aria-hidden="true" />
            {voltou
              ? 'Conexão restabelecida'
              : verificando
                ? 'Verificando conexão'
                : 'Sem conexão com a internet'}
          </p>
          <h1
            id="tela-sem-internet-titulo"
            ref={tituloRef}
            tabIndex={-1}
            className="tela-sem-internet__titulo"
          >
            {voltou ? 'Você voltou a ficar online' : 'Você está sem internet'}
          </h1>
          <p id="tela-sem-internet-descricao" className="tela-sem-internet__descricao">
            {voltou
              ? 'Estamos retomando de onde você parou.'
              : 'Não se preocupe: a página continua aberta e nada do que você estava fazendo será perdido. Assim que a conexão voltar, retomamos automaticamente.'}
          </p>
          {estado === 'ainda-sem-internet' && (
            <p className="tela-sem-internet__aviso" role="status">
              Ainda não foi possível conectar. Confira a rede e tente outra vez.
            </p>
          )}
        </div>

        {!voltou && (
          <ul className="tela-sem-internet__dicas" aria-label="O que conferir">
            <li>Confira se o Wi-Fi ou os dados móveis estão ligados.</li>
            <li>Veja se o modo avião está desativado.</li>
            <li>Aguarde alguns instantes: a reconexão é automática.</li>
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
