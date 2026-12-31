import type { Barbeiro } from '@/servicos/api'
import { getFotoProfissionalSrcSet, getImageSrc } from '../utils/imageHelpers'
import ImagemOtimizada from './ui/ImagemOtimizada'

export default function ProfessionalsCarousel({ items, activeId, onSelect }: { items: Barbeiro[]; activeId?: string; onSelect: (p: Barbeiro) => void }) {
  const isSingleProfessional = items.length === 1
  
  return (
    <div className={`${isSingleProfessional ? 'flex justify-center' : 'overflow-x-auto no-scrollbar'}`}>
      <div className={`${isSingleProfessional ? 'flex justify-center' : 'flex gap-3 snap-x snap-mandatory pb-2'}`}>
        {items.map((pro) => (
          <button
            key={pro.id}
            className={`${isSingleProfessional ? '' : 'snap-center flex-shrink-0'} w-64 card p-4 text-left transition border hover:-translate-y-0.5 hover:shadow-brand ${
              activeId === pro.id ? 'border-gold ring-2 ring-gold/30' : 'border-border'
            }`}
            onClick={() => onSelect(pro)}
          >
            <ImagemOtimizada
              src={getImageSrc(pro.fotoUrl)}
              srcSet={getFotoProfissionalSrcSet(pro.fotoUrl)}
              alt={pro.nome}
              containerClassName="h-44 md:h-48 rounded-xl bg-surface border border-border mb-3"
              className="w-full h-full object-cover"
              width={512}
              height={384}
              sizes="256px"
            />
            <div className="font-semibold">{pro.nome}</div>
            {pro.especialidade && <div className="text-xs text-text/70">{pro.especialidade}</div>}
          </button>
        ))}
      </div>
    </div>
  )
}
