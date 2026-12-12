import { FiltroAgendamentos } from '../../types/bookings'

interface FilterTabsProps {
  currentFilter: FiltroAgendamentos
  onFilterChange: (filter: FiltroAgendamentos) => void
}

const filters: { label: string; value: FiltroAgendamentos['status'] }[] = [
  { label: 'Todos', value: 'all' },
  { label: 'Agendados', value: 'confirmado' },
  { label: 'Concluídos', value: 'concluido' },
  { label: 'Cancelados', value: 'cancelado' },
  { label: 'Faltaram', value: 'faltou' }
]

export default function FilterTabs({ currentFilter, onFilterChange }: FilterTabsProps) {
  return (
    <div className="w-full overflow-x-auto">
      <div className="flex gap-2 pb-2 min-w-max">
        {filters.map((filter) => (
          <button
            key={filter.value}
            onClick={() => onFilterChange({ status: filter.value })}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition border flex-shrink-0 ${
              currentFilter.status === filter.value
                ? 'bg-gold/15 text-gold border-gold'
                : 'bg-surface text-text/70 border-border hover:border-gold/30'
            }`}
          >
            {filter.label}
          </button>
        ))}
      </div>
    </div>
  )
}
