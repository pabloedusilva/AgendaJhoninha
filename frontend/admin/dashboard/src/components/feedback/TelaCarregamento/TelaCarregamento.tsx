/**
 * Tela de carregamento universal (modal fullscreen).
 *
 * Mesma tela no app do cliente e na dashboard: fundo preto
 * carvão do aplicativo, logo centralizada sem animação, texto
 * "Carregando..." animado, rodapé "Desenvolvido por Pablo
 * Silva" e, após 50s sem conectar, falha com botão de tentar
 * novamente nos estilos existentes (.btn .btn-primary).
 * Anti-flash: primeiro só a tela preta lisa; logo e texto só
 * aparecem se o backend demorar além do limiar. Ao conectar,
 * desaparece com transição suave.
 */
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useSaudeBackend } from './useSaudeBackend'
import './TelaCarregamento.css'
import TelaSemInternet from '@compartilhado/TelaSemInternet'
import { LOGO, LOGO_SRCSET } from '@imagens/catalogo'
import ImageWithFallback from '../../ui/ImageWithFallback'

export function TelaCarregamento({ children }: { children: ReactNode }) {
  const { estado, jaConectou, mostrarConteudo, tentarNovamente } =
    useSaudeBackend()
  const { pathname } = useLocation()

  return (
    <>
      {jaConectou && children}
      {estado === 'sem-internet' && (!jaConectou || pathname !== '/offline') ? (
        <TelaSemInternet aoTentarNovamente={() => { tentarNovamente() }} />
      ) : estado !== 'conectado' && (!jaConectou || pathname !== '/offline') && (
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
          {mostrarConteudo && (
            <>
          <ImageWithFallback
            containerClassName="tela-carregamento__revelar rounded-3xl"
            transparente
            className="tela-carregamento__logo"
            src={LOGO}
            srcSet={LOGO_SRCSET}
            sizes="(max-width: 442px) 52vw, 230px"
            alt="AgendaJhoninha"
            width={800}
            height={800}
            prioridade
          />
          {estado === 'falha' ? (
            <div className="tela-carregamento__falha tela-carregamento__revelar" role="alert">
              <p className="tela-carregamento__falha-titulo">Falha ao conectar</p>
              <button type="button" className="btn btn-primary" onClick={tentarNovamente}>
                Tentar novamente
              </button>
            </div>
          ) : (
            <p className="tela-carregamento__texto tela-carregamento__revelar">
              Carregando<span className="tela-carregamento__pontos" aria-hidden="true" />
            </p>
          )}
          <p className="tela-carregamento__rodape tela-carregamento__revelar">
            Desenvolvido por <strong>Pablo Silva</strong>
          </p>
            </>
          )}
        </div>
      )}
    </>
  )
}
