/**
 * Agendamento no formato usado pelas telas do painel.
 * A conversão a partir da API fica em lib/api.ts (paraBookingUi).
 */
export interface Booking {
  id: string
  clientName: string
  clientPhone: string
  professionalId: string
  professionalName: string
  serviceId: string
  serviceName: string
  date: string // AAAA-MM-DD
  time: string // HH:MM
  startsAt?: string // ISO, início do atendimento (inicio da API)
  endsAt?: string // ISO, fim programado do serviço (fim da API)
  price: number // em reais (a API trabalha em centavos)
  status: 'scheduled' | 'completed' | 'cancelled' | 'no_show'
  // Quem cancelou, registrado pelo servidor; null quando o
  // cancelamento é anterior a esse registro.
  cancelledBy: 'profissional' | 'cliente' | null
  cancelledByName: string | null
  notes?: string
}
