/**
 * Imagem otimizada da dashboard (mesmo padrão do app do cliente).
 *
 * - Placeholder borrado nos estilos existentes, sem layout shift:
 *   o espaço já nasce com o tamanho final (container/dimensões).
 * - A imagem só aparece depois do carregamento real (fade + desfoque).
 * - Lazy loading por padrão; `prioridade` só para imagem crítica
 *   acima da dobra (logo), com fetchpriority alto.
 * - srcset/sizes para o navegador baixar só a variante adequada.
 * - Falha cai uma única vez na imagem padrão da pasta global,
 *   sem loop; se até ela falhar, fica o placeholder.
 * - `transparente` (logo): container e placeholder sem fundo,
 *   para a transparência da imagem aparecer sobre a tela.
 */
import { useEffect, useRef, useState } from 'react'
import { IMAGEM_PADRAO, IMAGEM_PADRAO_SRCSET } from '@imagens/catalogo'
import './ImageWithFallback.css'

interface Props {
  src: string
  alt: string
  className?: string
  containerClassName?: string
  rounded?: boolean
  srcSet?: string
  sizes?: string
  width?: number
  height?: number
  prioridade?: boolean
  transparente?: boolean
  draggable?: boolean
}

export default function ImageWithFallback({
  src,
  alt,
  className = 'w-full h-full object-cover',
  containerClassName = '',
  rounded = false,
  srcSet,
  sizes,
  width,
  height,
  prioridade = false,
  transparente = false,
  draggable = false,
}: Props) {
  const [carregada, setCarregada] = useState(false)
  const [falhou, setFalhou] = useState(false)
  const imgRef = useRef<HTMLImageElement>(null)

  const srcEfetivo = falhou ? IMAGEM_PADRAO : src || IMAGEM_PADRAO
  const srcSetEfetivo = falhou ? IMAGEM_PADRAO_SRCSET : srcSet

  useEffect(() => {
    setFalhou(false)
    setCarregada(false)
  }, [src])

  // Imagem vinda do cache pode já estar pronta antes do onLoad.
  useEffect(() => {
    const img = imgRef.current
    if (img?.complete && img.naturalWidth > 0) setCarregada(true)
  }, [srcEfetivo])

  // React 18 não reconhece a prop fetchPriority (só o React 19);
  // o atributo HTML em minúsculas mantém a prioridade sem warning.
  const atributoPrioridade = {
    fetchpriority: prioridade ? 'high' : 'low',
  } as React.ImgHTMLAttributes<HTMLImageElement>

  return (
    <span
      className={`imagem-otimizada${transparente ? ' imagem-otimizada--transparente' : ''} ${rounded ? 'rounded-full' : containerClassName.includes('rounded-') ? '' : 'rounded-xl'} ${containerClassName}`}
    >
      {!carregada && <span className="imagem-otimizada__placeholder" aria-hidden="true" />}
      <img
        ref={imgRef}
        src={srcEfetivo}
        srcSet={srcSetEfetivo}
        sizes={srcSetEfetivo ? sizes : undefined}
        alt={alt}
        width={width}
        height={height}
        className={`${className} imagem-otimizada__img${carregada ? ' imagem-otimizada__img--carregada' : ''}`}
        loading={prioridade ? 'eager' : 'lazy'}
        {...atributoPrioridade}
        decoding="async"
        draggable={draggable}
        referrerPolicy="no-referrer"
        onLoad={() => setCarregada(true)}
        onError={() => {
          if (!falhou && srcEfetivo !== IMAGEM_PADRAO) {
            setFalhou(true)
            setCarregada(false)
          }
        }}
      />
    </span>
  )
}
