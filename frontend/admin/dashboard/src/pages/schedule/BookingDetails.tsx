import { useEffect, useState, useCallback } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { createPortal } from 'react-dom'
import type { Booking } from '@barber/types/bookings'
import { useNotification } from '../../contexts/NotificationContext'
import { formatPhone } from '../../utils/format'
import {
  alterarStatusAgendamento,
  mensagemDeErro,
  obterAgendamento,
  paraBookingUi,
  type StatusAgendamentoApi,
} from '@barber/lib/api'

export default function BookingDetails() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { showSuccess, showError } = useNotification()
  const [booking, setBooking] = useState<Booking | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [atualizando, setAtualizando] = useState(false)

  const loadBooking = useCallback(async () => {
    if (!id) return
    setIsLoading(true)
    setErro(null)
    try {
      setBooking(paraBookingUi(await obterAgendamento(id)))
    } catch (error) {
      setErro(mensagemDeErro(error, 'Não foi possível carregar o agendamento.'))
      setBooking(null)
    } finally {
      setIsLoading(false)
    }
  }, [id])

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard'
    loadBooking()
  }, [loadBooking])

  const mudarStatus = async (status: StatusAgendamentoApi, sucesso: string) => {
    if (!booking) return
    setAtualizando(true)
    try {
      setBooking(paraBookingUi(await alterarStatusAgendamento(booking.id, status)))
      setShowCancelModal(false)
      showSuccess(sucesso)
    } catch (error) {
      showError('Erro ao atualizar', mensagemDeErro(error))
    } finally {
      setAtualizando(false)
    }
  }

  const formatDate = (dateStr: string) => {
    const [ano, mes, dia] = dateStr.split('-').map(Number)
    const date = new Date(ano, mes - 1, dia)
    return date.toLocaleDateString('pt-BR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    })
  }

  const formatCurrency = (value: number) => {
    return value.toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL'
    })
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-text-dim">Carregando...</p>
        </div>
      </div>
    )
  }

  if (!booking) {
    return (
      <div className="grid gap-8">
        <button
          onClick={() => navigate(-1)}
          className="flex items-center gap-2 text-text-dim hover:text-text transition-colors w-fit"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Voltar
        </button>
        <div className="card text-center py-12">
          <div className="w-16 h-16 rounded-full bg-surface border border-border flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-text-dim" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <p className="text-text-dim">{erro ?? 'Agendamento não encontrado'}</p>
          {erro && (
            <button onClick={loadBooking} className="btn btn-primary mt-6">
              Tentar novamente
            </button>
          )}
        </div>
      </div>
    )
  }

  // agendamento cancelado com autor registrado pelo servidor.
  const textoCancelamento = booking.status !== 'cancelled'
    ? null
    : booking.cancelledBy === 'profissional'
      ? 'Cancelado pelo profissional.'
      : booking.cancelledBy === 'cliente'
        ? `Cancelado por ${booking.cancelledByName?.trim() || booking.clientName}.`
        : null

  const getStatusInfo = (status: string) => {
    const info = {
      scheduled: { label: 'Agendado', class: 'badge badge-scheduled' },
      completed: { label: 'Concluído', class: 'badge badge-completed' },
      cancelled: { label: 'Cancelado', class: 'badge badge-cancelled' },
      no_show: { label: 'Faltou', class: 'badge badge-cancelled' }
    }
    return info[status as keyof typeof info]
  }

  return (
    <div className="grid gap-8">
      {/* Header */}
      <div className="flex items-center justify-between animate-fade-in">
        <div>
          <button
            onClick={() => navigate(-1)}
            className="flex items-center gap-2 text-text-dim hover:text-text transition-colors mb-4"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Voltar
          </button>
          <h1 className="font-display text-4xl md:text-5xl text-gold mb-2">
            Detalhes do Agendamento
          </h1>
          <p className="text-text-dim">ID: {booking.id}</p>
        </div>
        <span className={getStatusInfo(booking.status).class}>
          {getStatusInfo(booking.status).label}
        </span>
      </div>

      {/* Informação de quem cancelou - Destacada */}
      {textoCancelamento && (
        <div className="card bg-red-500/5 border-red-500/20 animate-fade-in">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-red-500/10 flex items-center justify-center flex-shrink-0">
              <svg className="w-5 h-5 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-semibold text-red-400 mb-1">Agendamento Cancelado</h3>
              <p className="text-sm text-text-dim">{textoCancelamento}</p>
            </div>
          </div>
        </div>
      )}

      {/* Booking Details */}
      <div className="grid md:grid-cols-2 gap-6 animate-fade-in-delayed">
        {/* Client Info Card */}
        <div className="card">
          <h2 className="text-xl font-semibold text-text mb-4 flex items-center gap-2">
            <svg className="w-5 h-5 text-gold" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
            </svg>
            Informações do Cliente
          </h2>
          <div className="space-y-3">
            <div>
              <p className="text-sm text-text-dim mb-1">Nome</p>
              <p className="text-text font-medium">{booking.clientName}</p>
            </div>
            <div>
              <p className="text-sm text-text-dim mb-1">Telefone</p>
              <div className="flex items-center gap-2">
                <p className="text-text font-medium">{formatPhone(booking.clientPhone)}</p>
                <a
                  href={`https://wa.me/55${booking.clientPhone.replace(/\D/g, '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center group"
                  title="Abrir conversa no WhatsApp"
                  aria-label="Enviar mensagem via WhatsApp"
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="text-[#25D366] group-hover:scale-125 transition-transform duration-200"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>
                  </svg>
                </a>
              </div>
            </div>
          </div>
        </div>

        {/* Service Info Card */}
        <div className="card">
          <h2 className="text-xl font-semibold text-text mb-4 flex items-center gap-2">
            <svg className="w-5 h-5 text-gold" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.121 14.121L19 19m-7-7l7-7m-7 7l-2.879 2.879M12 12L9.121 9.121m0 5.758a3 3 0 10-4.243 4.243 3 3 0 004.243-4.243zm0-5.758a3 3 0 10-4.243-4.243 3 3 0 004.243 4.243z" />
            </svg>
            Detalhes do Serviço
          </h2>
          <div className="space-y-3">
            <div>
              <p className="text-sm text-text-dim mb-1">Serviço</p>
              <p className="text-text font-medium">{booking.serviceName}</p>
            </div>
            <div>
              <p className="text-sm text-text-dim mb-1">Profissional</p>
              <p className="text-text font-medium">{booking.professionalName}</p>
            </div>
            <div>
              <p className="text-sm text-text-dim mb-1">Valor</p>
              <p className="text-2xl font-bold text-gold">{formatCurrency(booking.price)}</p>
            </div>
          </div>
        </div>

        {/* Date & Time Card */}
        <div className="card md:col-span-2">
          <h2 className="text-xl font-semibold text-text mb-4 flex items-center gap-2">
            <svg className="w-5 h-5 text-gold" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            Data e Horário
          </h2>
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-text-dim mb-1">Data</p>
              <p className="text-text font-medium">{formatDate(booking.date)}</p>
            </div>
            <div>
              <p className="text-sm text-text-dim mb-1">Horário</p>
              <p className="text-text font-medium">{booking.time}</p>
            </div>
          </div>
        </div>

        {/* Observações do agendamento */}
        {booking.notes && (
          <div className="card md:col-span-2">
            <h2 className="text-xl font-semibold text-text mb-4">Observações</h2>
            <p className="text-text font-medium">{booking.notes}</p>
          </div>
        )}
      </div>

      {/* Actions */}
      {booking.status === 'scheduled' && (
        <div className="grid gap-4 animate-fade-in-delayed">
          <div className="card">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-text mb-1">Finalizar Atendimento</h3>
                <p className="text-sm text-text-dim">
                  Marque como concluído ao terminar, ou registre a falta do cliente.
                </p>
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => mudarStatus('faltou', 'Falta registrada')}
                  disabled={atualizando}
                  className="btn btn-outline border-orange-400/30 text-orange-400 hover:bg-orange-400/10 whitespace-nowrap"
                >
                  Faltou
                </button>
                <button
                  onClick={() => mudarStatus('concluido', 'Agendamento concluído!')}
                  disabled={atualizando}
                  className="btn btn-primary whitespace-nowrap"
                >
                  Concluir
                </button>
              </div>
            </div>
          </div>

          <div className="card bg-red-500/5 border-red-500/20">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-text mb-1">Cancelar Agendamento</h3>
                <p className="text-sm text-text-dim">
                  Esta ação não pode ser desfeita. O cliente será notificado sobre o cancelamento.
                </p>
              </div>
              <button
                onClick={() => setShowCancelModal(true)}
                disabled={atualizando}
                className="btn btn-danger whitespace-nowrap"
              >
                Cancelar Agendamento
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Modal */}
      {showCancelModal && (
        createPortal(
          <div className="modal-overlay" onClick={() => setShowCancelModal(false)}>
            <div className="modal-content p-6 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-xl font-semibold text-text mb-4">Confirmar Cancelamento</h3>
            <p className="text-text-dim mb-6">
              Tem certeza que deseja cancelar este agendamento? O cliente {booking.clientName} será notificado.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowCancelModal(false)}
                className="btn btn-outline flex-1"
                disabled={atualizando}
              >
                Voltar
              </button>
              <button
                onClick={() => mudarStatus('cancelado', 'Agendamento cancelado')}
                className="btn btn-danger flex-1"
                disabled={atualizando}
              >
                {atualizando ? 'Cancelando...' : 'Confirmar Cancelamento'}
              </button>
            </div>
            </div>
          </div>,
          document.body
        )
      )}
    </div>
  )
}
