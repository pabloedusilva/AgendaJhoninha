/**
 * Tela de carregamento universal (modal fullscreen).
 *
 * Mesma tela no app do cliente e na dashboard: fundo preto
 * carvão do aplicativo, logo centralizada sem animação, texto
 * "Carregando..." animado, rodapé "Desenvolvido por Pablo
 * Silva" e, após 50s sem conectar, falha com botão de tentar
 * novamente nos estilos existentes (.btn .btn-primary).
 * Ao conectar, desaparece com transição suave.
 */
import type { ReactNode } from 'react'
import { useSaudeBackend } from './useSaudeBackend'
import './TelaCarregamento.css'

export function TelaCarregamento({ children }: { children: ReactNode }) {
  const { estado, jaConectou, tentarNovamente } = useSaudeBackend()

  return (
    <>
      {jaConectou && children}
      {estado !== 'conectado' && (
        <div
          className={
            estado === 'saindo'
              ? 'tela-carregamento tela-carregamento--saindo'
              : 'tela-carregamento'
          }
          role={estado === 'falha' ? 'alertdialog' : 'status'}
          aria-live="polite"
          aria-label={
            estado === 'falha' ? 'Falha ao conectar ao servidor' : 'Carregando'
          }
        >
          <img
            className="tela-carregamento__logo"
            src="/assets/images/logos/jhoninhadocorte.png"
            alt="AgendaJhoninha"
            draggable={false}
          />
          {estado === 'falha' ? (
            <div className="tela-carregamento__falha" role="alert">
              <p className="tela-carregamento__falha-titulo">Falha ao conectar</p>
              <p className="tela-carregamento__falha-mensagem">
                Não conseguimos conectar ao servidor. Ele pode estar
                acordando ou temporariamente fora do ar. Verifique sua
                conexão e tente novamente em instantes.
              </p>
              <button type="button" className="btn btn-primary" onClick={tentarNovamente}>
                Tentar novamente
              </button>
            </div>
          ) : (
            <p className="tela-carregamento__texto">
              Carregando<span className="tela-carregamento__pontos" aria-hidden="true" />
            </p>
          )}
          <p className="tela-carregamento__rodape">
            Desenvolvido por <strong>Pablo Silva</strong>
          </p>
        </div>
      )}
    </>
  )
}
