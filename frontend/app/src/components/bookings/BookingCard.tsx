import type { Agendamento, StatusAgendamento } from '@/servicos/api'
import { ROTULOS_STATUS } from '../../types/bookings'
import Card from '../ui/Card'
import Button from '../ui/Button'

interface BookingCardProps {
  booking: Agendamento
  onCancel?: (bookingId: string) => void
}

// Cor de cada status da API; o rótulo exibido vem de ROTULOS_STATUS
const statusConfig: Record<StatusAgendamento, { color: string; bg: string }> = {
  confirmado: { color: 'text-blue-400', bg: 'bg-blue-400/15 border-blue-400/30' },
  concluido: { color: 'text-green-400', bg: 'bg-green-400/15 border-green-400/30' },
  cancelado: { color: 'text-red-400', bg: 'bg-red-400/15 border-red-400/30' },
  faltou: { color: 'text-amber-400', bg: 'bg-amber-400/15 border-amber-400/30' }
}

export default function BookingCard({ booking, onCancel }: BookingCardProps) {
  const dateObj = new Date(booking.data + 'T' + booking.hora)
  const formattedDate = dateObj.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  })

  const status = statusConfig[booking.status]
  // Texto sutil de quem cancelou, só em agendamento cancelado com
  // autor registrado; cancelamento antigo sem autor não ganha
  // explicação inventada. O nome vem do registro do servidor e o
  // React exibe como texto, sem interpretar HTML.
  const textoCancelamento = booking.status !== 'cancelado'
    ? null
    : booking.canceladoPor === 'profissional'
      ? 'Cancelado pelo profissional.'
      : booking.canceladoPor === 'cliente'
        ? `Cancelado por ${booking.canceladoPorNome?.trim() || booking.clienteNome}.`
        : null
  // Só dá para cancelar agendamento confirmado que ainda não aconteceu
  const podeCancelar = booking.status === 'confirmado' && new Date(booking.inicio).getTime() > Date.now()

  return (
    <Card className="hover:border-gold/30 transition">
      <div className="grid gap-3 min-w-0">
        <div className="flex items-start justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <div className="text-lg font-semibold text-text">{booking.hora}</div>
            <div className="text-sm text-text/70 capitalize truncate">{formattedDate}</div>
          </div>
          <span className={`px-2.5 py-1 rounded-lg text-xs font-medium border whitespace-nowrap flex-shrink-0 ${status.bg} ${status.color}`}>
            {ROTULOS_STATUS[booking.status]}
          </span>
        </div>

        <div className="grid gap-1.5 text-sm min-w-0">
          <div className="flex justify-between gap-2 min-w-0">
            <span className="text-text/70 flex-shrink-0">Profissional:</span>
            <span className="text-text font-medium text-right truncate">{booking.barbeiroNome}</span>
          </div>
          <div className="flex justify-between gap-2 min-w-0">
            <span className="text-text/70 flex-shrink-0">Serviço:</span>
            <span className="text-text font-medium text-right truncate">{booking.servicoNome}</span>
          </div>
          <div className="flex justify-between gap-2 min-w-0">
            <span className="text-text/70 flex-shrink-0">Valor:</span>
            <span className="text-gold font-semibold text-right">
              {booking.preco.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
            </span>
          </div>
        </div>

        {textoCancelamento && (
          <div className="pt-2 border-t border-border flex items-center gap-2">
            {booking.canceladoPor === 'profissional' && (
              <svg className="w-4 h-4 text-red-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            )}
            <p className="text-xs text-red-400 font-medium">
              {textoCancelamento}
            </p>
          </div>
        )}

        {podeCancelar && onCancel && (
          <div className="pt-2 border-t border-border">
            <Button
              variant="outline"
              className="w-full text-red-400 border-red-400/30 hover:bg-red-400/10 hover:border-red-400"
              onClick={() => onCancel(booking.id)}
            >
              Cancelar agendamento
            </Button>
          </div>
        )}
      </div>
    </Card>
  )
}
