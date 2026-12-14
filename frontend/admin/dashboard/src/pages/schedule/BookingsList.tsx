import { useEffect, useState, useMemo, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import type { Booking } from '@barber/types/bookings'
import CurrentBookingHighlight from '@/components/bookings/CurrentBookingHighlight'
import { useNotification } from '../../contexts/NotificationContext'
import { formatPhone } from '../../utils/format'
import {
  alterarStatusAgendamento,
  criarAgendamento,
  hojeLocal,
  listarAgendamentos,
  listarBarbeiros,
  listarServicos,
  mensagemDeErro,
  paraBookingUi,
  type BarbeiroApi,
  type ServicoApi,
  type StatusAgendamentoApi,
} from '@barber/lib/api'

type FiltroStatus = Booking['status']

export default function BookingsList() {
  const navigate = useNavigate()
  const { showSuccess, showError, showWarning } = useNotification()
  const [bookings, setBookings] = useState<Booking[]>([])
  const [filter, setFilter] = useState<FiltroStatus>('scheduled')
  const [dataSelecionada, setDataSelecionada] = useState(hojeLocal())
  const [isLoading, setIsLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [bookingToCancel, setBookingToCancel] = useState<string | null>(null)
  const [cancelando, setCancelando] = useState(false)
  // Atualização aguardando o fim da animação de sucesso do destaque
  const atualizacaoPendente = useRef<Booking | null>(null)

  // Novo agendamento manual
  const [modalNovoAberto, setModalNovoAberto] = useState(false)
  const [barbeiros, setBarbeiros] = useState<BarbeiroApi[]>([])
  const [servicos, setServicos] = useState<ServicoApi[]>([])
  const [salvandoNovo, setSalvandoNovo] = useState(false)
  const [formNovo, setFormNovo] = useState({
    clienteNome: '',
    clienteTelefone: '',
    barbeiroId: '',
    servicoId: '',
    data: hojeLocal(),
    hora: '',
  })

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard | Agendamentos'
  }, [])

  const loadBookings = useCallback(async () => {
    setIsLoading(true)
    setErro(null)
    try {
      const agendamentos = await listarAgendamentos({
        data: dataSelecionada,
        limite: 500,
      })
      setBookings(
        agendamentos
          .map(paraBookingUi)
          .sort((a, b) => a.time.localeCompare(b.time)),
      )
    } catch (error) {
      setErro(mensagemDeErro(error, 'Não foi possível carregar os agendamentos.'))
    } finally {
      setIsLoading(false)
    }
  }, [dataSelecionada])

  useEffect(() => {
    loadBookings()
  }, [loadBookings])

  const filteredBookings = useMemo(
    () => bookings.filter((b) => b.status === filter),
    [bookings, filter],
  )

  // Contador de agendamentos por status
  const bookingsStats = useMemo(() => {
    const stats = {
      total: bookings.length,
      scheduled: bookings.filter((b) => b.status === 'scheduled').length,
      completed: bookings.filter((b) => b.status === 'completed').length,
      cancelled: bookings.filter((b) => b.status === 'cancelled').length,
      no_show: bookings.filter((b) => b.status === 'no_show').length,
    }
    return stats
  }, [bookings])

  // Agendamento em andamento (próximo confirmado de hoje)
  const currentBooking = useMemo(() => {
    if (dataSelecionada !== hojeLocal()) return null
    const now = new Date()
    const currentTime = now.getHours() * 60 + now.getMinutes()

    const scheduled = bookings
      .filter((b) => b.status === 'scheduled')
      .map((b) => {
        const [hours, minutes] = b.time.split(':').map(Number)
        return { ...b, minutesFromNow: hours * 60 + minutes - currentTime }
      })
      .filter((b) => b.minutesFromNow >= 0)
      .sort((a, b) => a.minutesFromNow - b.minutesFromNow)

    return scheduled.length > 0 ? scheduled[0] : null
  }, [bookings, dataSelecionada])

  const aplicarAtualizacao = useCallback((atualizado: Booking) => {
    setBookings((prev) => prev.map((b) => (b.id === atualizado.id ? atualizado : b)))
  }, [])

  const mudarStatus = async (bookingId: string, status: StatusAgendamentoApi) => {
    const atualizado = paraBookingUi(await alterarStatusAgendamento(bookingId, status))
    aplicarAtualizacao(atualizado)
    return atualizado
  }

  // Concluir pelo card em destaque: a lista só se atualiza após a animação.
  const handleCompleteBooking = async (bookingId: string) => {
    try {
      atualizacaoPendente.current = paraBookingUi(
        await alterarStatusAgendamento(bookingId, 'concluido'),
      )
    } catch (error) {
      showError('Erro ao concluir', mensagemDeErro(error))
      throw error
    }
  }

  const handleCompleteAnimationEnd = () => {
    if (atualizacaoPendente.current) {
      aplicarAtualizacao(atualizacaoPendente.current)
      atualizacaoPendente.current = null
    }
  }

  const handleMarkNoShow = async (bookingId: string) => {
    try {
      await mudarStatus(bookingId, 'faltou')
      showSuccess('Falta registrada', 'O agendamento foi marcado como falta.')
    } catch (error) {
      showError('Erro ao registrar falta', mensagemDeErro(error))
    }
  }

  const handleCompleteSimples = async (bookingId: string) => {
    try {
      await mudarStatus(bookingId, 'concluido')
      showSuccess('Agendamento concluído!', 'O atendimento foi finalizado.')
    } catch (error) {
      showError('Erro ao concluir', mensagemDeErro(error))
    }
  }

  const confirmCancelBooking = async () => {
    if (!bookingToCancel) return
    setCancelando(true)
    try {
      await mudarStatus(bookingToCancel, 'cancelado')
      setBookingToCancel(null)
      showSuccess('Agendamento cancelado', 'O horário foi liberado na agenda.')
    } catch (error) {
      showError('Erro ao cancelar', mensagemDeErro(error))
    } finally {
      setCancelando(false)
    }
  }

  const abrirModalNovo = async () => {
    setFormNovo((prev) => ({ ...prev, data: dataSelecionada }))
    setModalNovoAberto(true)
    try {
      const [listaBarbeiros, listaServicos] = await Promise.all([
        listarBarbeiros(),
        listarServicos(),
      ])
      const barbeirosAtivos = listaBarbeiros.filter((b) => b.ativo)
      const servicosAtivos = listaServicos.filter((s) => s.ativo)
      setBarbeiros(barbeirosAtivos)
      setServicos(servicosAtivos)
      setFormNovo((prev) => ({
        ...prev,
        barbeiroId: prev.barbeiroId || barbeirosAtivos[0]?.id || '',
        servicoId: prev.servicoId || servicosAtivos[0]?.id || '',
      }))
    } catch (error) {
      showError('Erro ao carregar', mensagemDeErro(error))
    }
  }

  const handleCriarAgendamento = async (e: React.FormEvent) => {
    e.preventDefault()
    setSalvandoNovo(true)
    try {
      const criado = await criarAgendamento({
        barbeiroId: formNovo.barbeiroId,
        servicoId: formNovo.servicoId,
        data: formNovo.data,
        hora: formNovo.hora,
        clienteNome: formNovo.clienteNome.trim(),
        clienteTelefone: formNovo.clienteTelefone.replace(/\D/g, ''),
      })
      setModalNovoAberto(false)
      setFormNovo({
        clienteNome: '',
        clienteTelefone: '',
        barbeiroId: formNovo.barbeiroId,
        servicoId: formNovo.servicoId,
        data: dataSelecionada,
        hora: '',
      })
      showSuccess('Agendamento criado!', 'O horário foi reservado na agenda.')
      if (criado.data === dataSelecionada) {
        await loadBookings()
      } else {
        setDataSelecionada(criado.data)
      }
    } catch (error) {
      // Tratamento específico para conflito de horário
      const mensagem = mensagemDeErro(error)
      if (mensagem.includes('horário') && (mensagem.includes('ocupado') || mensagem.includes('indisponível'))) {
        showWarning(
          'Horário Indisponível',
          `Já existe um agendamento para ${formNovo.data.split('-').reverse().join('/')} às ${formNovo.hora}. Escolha outro horário disponível.`
        )
      } else {
        showError('Erro ao agendar', mensagem)
      }
    } finally {
      setSalvandoNovo(false)
    }
  }

  const formatSelectedDate = () => {
    const [ano, mes, dia] = dataSelecionada.split('-').map(Number)
    return new Date(ano, mes - 1, dia).toLocaleDateString('pt-BR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    })
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-text-dim">Carregando agendamentos...</p>
        </div>
      </div>
    )
  }

  const filtros: { valor: FiltroStatus; rotulo: string }[] = [
    { valor: 'scheduled', rotulo: 'Agendados' },
    { valor: 'completed', rotulo: 'Concluídos' },
    { valor: 'cancelled', rotulo: 'Cancelados' },
    { valor: 'no_show', rotulo: 'Faltaram' },
  ]

  return (
    <div className="grid gap-6">
      {/* Header */}
      <div className="animate-fade-in flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl md:text-5xl text-gold mb-2">
            Agendamentos
          </h1>
          <p className="text-text-dim capitalize">
            {formatSelectedDate()}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="date"
            value={dataSelecionada}
            onChange={(e) => e.target.value && setDataSelecionada(e.target.value)}
            className="px-4 py-2.5 bg-surface border border-border rounded-full text-text focus:outline-none focus:border-gold transition-colors"
            aria-label="Data dos agendamentos"
          />
          <button onClick={abrirModalNovo} className="btn btn-primary whitespace-nowrap">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Novo
          </button>
        </div>
      </div>

      {/* Stats Counter - Contador sutil de agendamentos */}
      {!isLoading && bookingsStats.total > 0 && (
        <div className="animate-fade-in-delayed grid grid-cols-2 sm:grid-cols-4 gap-4 md:gap-6">
          {/* Total */}
          <div className="stat-card card-hover group">
            <div className="flex items-start justify-between min-h-[2.5rem]">
              <p className="text-text-dim text-sm leading-tight">Total</p>
              <div className="text-text-dim group-hover:scale-110 transition-transform flex-shrink-0">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
              </div>
            </div>
            <p className="text-3xl font-bold text-text whitespace-nowrap">{bookingsStats.total}</p>
          </div>
          
          {/* Agendados */}
          <div className="stat-card card-hover group">
            <div className="flex items-start justify-between min-h-[2.5rem]">
              <p className="text-text-dim text-sm leading-tight">Agendados</p>
              <div className="text-blue-400 group-hover:scale-110 transition-transform flex-shrink-0">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
            </div>
            <p className="text-3xl font-bold text-text whitespace-nowrap">{bookingsStats.scheduled}</p>
          </div>
          
          {/* Concluídos */}
          <div className="stat-card card-hover group">
            <div className="flex items-start justify-between min-h-[2.5rem]">
              <p className="text-text-dim text-sm leading-tight">Concluídos</p>
              <div className="text-green-400 group-hover:scale-110 transition-transform flex-shrink-0">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
            </div>
            <p className="text-3xl font-bold text-text whitespace-nowrap">{bookingsStats.completed}</p>
          </div>
          
          {/* Cancelados */}
          <div className="stat-card card-hover group">
            <div className="flex items-start justify-between min-h-[2.5rem]">
              <p className="text-text-dim text-sm leading-tight">Cancelados</p>
              <div className="text-red-400 group-hover:scale-110 transition-transform flex-shrink-0">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </div>
            </div>
            <p className="text-3xl font-bold text-text whitespace-nowrap">{bookingsStats.cancelled + bookingsStats.no_show}</p>
          </div>
        </div>
      )}

      {/* Status Filter - Rounded Buttons */}
      <div className="animate-fade-in-delayed overflow-x-auto scrollbar-hide -mx-4 px-4 md:mx-0 md:px-0">
        <div className="inline-flex gap-2 bg-[#0a0a0a] p-1 rounded-full min-w-max">
          {filtros.map((item) => (
            <button
              key={item.valor}
              onClick={() => setFilter(item.valor)}
              className={`px-4 sm:px-6 py-2 rounded-full text-xs sm:text-sm font-medium transition-all whitespace-nowrap ${
                filter === item.valor
                  ? 'bg-gold text-[#0a0a0a]'
                  : 'bg-transparent text-text-dim hover:text-text'
              }`}
            >
              {item.rotulo}
            </button>
          ))}
        </div>
      </div>

      {/* Bookings List */}
      {erro ? (
        <div className="card text-center py-12 animate-fade-in-delayed">
          <p className="text-text font-semibold mb-2">Erro ao carregar agendamentos</p>
          <p className="text-text-dim mb-6">{erro}</p>
          <button onClick={loadBookings} className="btn btn-primary">
            Tentar novamente
          </button>
        </div>
      ) : filteredBookings.length === 0 ? (
        <div className="card text-center py-12 animate-fade-in-delayed">
          <div className="w-16 h-16 rounded-full bg-surface border border-border flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-text-dim" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
          </div>
          <p className="text-text-dim">Nenhum agendamento para este dia</p>
        </div>
      ) : (
        <div className="grid gap-4 animate-fade-in-delayed">
          {filteredBookings.map((booking, index) => {
            const dateObj = new Date(booking.date + 'T' + booking.time)
            const formattedDate = dateObj.toLocaleDateString('pt-BR', {
              day: '2-digit',
              month: 'short',
              year: 'numeric'
            })

            const statusConfig = {
              scheduled: { label: 'Agendado', color: 'text-blue-400', bg: 'bg-blue-400/15 border-blue-400/30' },
              completed: { label: 'Concluído', color: 'text-green-400', bg: 'bg-green-400/15 border-green-400/30' },
              cancelled: { label: 'Cancelado', color: 'text-red-400', bg: 'bg-red-400/15 border-red-400/30' },
              no_show: { label: 'Faltou', color: 'text-orange-400', bg: 'bg-orange-400/15 border-orange-400/30' }
            }
            const status = statusConfig[booking.status]

            // Verifica se é o agendamento em andamento
            const isCurrentBooking = currentBooking?.id === booking.id && filter === 'scheduled'

            // Usa componente especial para o agendamento em andamento
            if (isCurrentBooking) {
              return (
                <div key={booking.id} style={{ animationDelay: `${index * 0.1}s` }}>
                  <CurrentBookingHighlight
                    booking={booking}
                    onComplete={handleCompleteBooking}
                    onCompleteAnimationEnd={handleCompleteAnimationEnd}
                    onViewDetails={(id) => navigate(`/agendamentos/${id}`)}
                    onCancel={setBookingToCancel}
                  />
                </div>
              )
            }

            // Cards normais
            return (
              <div
                key={booking.id}
                className="bg-[#141414] border border-border rounded-2xl shadow-[var(--shadow)] p-5 transition-all duration-500 hover:border-gold/30"
                style={{ animationDelay: `${index * 0.1}s` }}
              >
                <div className="grid gap-3">
                  {/* Header - Hora e Nome do Cliente juntos */}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-lg font-semibold text-text">{booking.time}</span>
                        <span className="text-lg font-semibold text-text uppercase">{booking.clientName}</span>
                      </div>
                      <div className="text-sm text-text/70 capitalize">{formattedDate}</div>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-medium border ${status.bg} ${status.color}`}>
                      {status.label}
                    </span>
                  </div>

                  {/* Informações */}
                  <div className="grid gap-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="text-text/70">Telefone:</span>
                      <span className="text-text font-medium">{formatPhone(booking.clientPhone)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text/70">Profissional:</span>
                      <span className="text-text font-medium">{booking.professionalName}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text/70">Serviço:</span>
                      <span className="text-text font-medium">{booking.serviceName}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text/70">Valor:</span>
                      <span className="text-gold font-semibold">R$ {booking.price.toFixed(2)}</span>
                    </div>
                  </div>

                  {/* Ações */}
                  <div className="pt-2 border-t border-border grid gap-2">
                    <button
                      onClick={() => navigate(`/agendamentos/${booking.id}`)}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full font-semibold border bg-transparent text-text border-border transition hover:-translate-y-px w-full"
                    >
                      Ver detalhes
                    </button>
                    {booking.status === 'scheduled' && (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            onClick={() => handleCompleteSimples(booking.id)}
                            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full font-semibold border bg-transparent border-green-400/30 text-green-400 hover:bg-green-400/10 hover:border-green-400 transition hover:-translate-y-px w-full"
                          >
                            Concluir
                          </button>
                          <button
                            onClick={() => handleMarkNoShow(booking.id)}
                            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full font-semibold border bg-transparent border-orange-400/30 text-orange-400 hover:bg-orange-400/10 hover:border-orange-400 transition hover:-translate-y-px w-full"
                          >
                            Faltou
                          </button>
                        </div>
                        <button
                          onClick={() => setBookingToCancel(booking.id)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full font-semibold border bg-transparent border-red-400/30 text-red-400 hover:bg-red-400/10 hover:border-red-400 transition hover:-translate-y-px w-full"
                        >
                          Cancelar agendamento
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Cancel Confirmation Modal */}
      {bookingToCancel && (
        createPortal(
          <div className="modal-overlay" onClick={() => setBookingToCancel(null)}>
            <div className="modal-content p-6 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
              <h3 className="text-xl font-semibold text-text mb-4">Cancelar Agendamento</h3>
              <p className="text-text-dim mb-6">
                Tem certeza que deseja cancelar este agendamento? Esta ação não pode ser desfeita.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setBookingToCancel(null)}
                  className="btn btn-outline flex-1"
                  disabled={cancelando}
                >
                  Voltar
                </button>
                <button
                  onClick={confirmCancelBooking}
                  className="btn btn-danger flex-1"
                  disabled={cancelando}
                >
                  {cancelando ? 'Cancelando...' : 'Cancelar Agendamento'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      )}

      {/* Novo Agendamento Modal */}
      {modalNovoAberto && (
        createPortal(
          <div className="modal-fullscreen overflow-y-scroll">
            <div className="max-w-2xl mx-auto px-4 pt-6 pb-4 md:p-8">
              <div className="flex items-center justify-between mb-8">
                <div>
                  <h2 className="font-display text-3xl md:text-4xl text-gold mb-2">
                    Novo Agendamento
                  </h2>
                  <p className="text-text-dim">Agende manualmente para um cliente</p>
                </div>
                <button
                  onClick={() => setModalNovoAberto(false)}
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full hover:bg-surface flex items-center justify-center text-text-dim hover:text-text transition-colors flex-shrink-0"
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <form onSubmit={handleCriarAgendamento} className="grid gap-6">
                <div className="card">
                  <div className="grid gap-6">
                    <div>
                      <label className="block text-sm font-medium text-text mb-2">Nome do Cliente</label>
                      <input
                        type="text"
                        value={formNovo.clienteNome}
                        onChange={(e) => setFormNovo({ ...formNovo, clienteNome: e.target.value })}
                        className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                        placeholder="Ex: João Silva"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-text mb-2">Telefone (WhatsApp)</label>
                      <input
                        type="tel"
                        value={formNovo.clienteTelefone}
                        onChange={(e) =>
                          setFormNovo({ ...formNovo, clienteTelefone: formatPhone(e.target.value) })
                        }
                        className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                        placeholder="(00) 00000-0000"
                        required
                      />
                    </div>
                    <div className="grid md:grid-cols-2 gap-6">
                      <div>
                        <label className="block text-sm font-medium text-text mb-2">Profissional</label>
                        <select
                          value={formNovo.barbeiroId}
                          onChange={(e) => setFormNovo({ ...formNovo, barbeiroId: e.target.value })}
                          className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                          required
                        >
                          {barbeiros.map((barbeiro) => (
                            <option key={barbeiro.id} value={barbeiro.id}>
                              {barbeiro.nome}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-text mb-2">Serviço</label>
                        <select
                          value={formNovo.servicoId}
                          onChange={(e) => setFormNovo({ ...formNovo, servicoId: e.target.value })}
                          className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                          required
                        >
                          {servicos.map((servico) => (
                            <option key={servico.id} value={servico.id}>
                              {servico.nome} — R$ {(servico.precoCentavos / 100).toFixed(2)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-text mb-2">Data</label>
                        <input
                          type="date"
                          value={formNovo.data}
                          onChange={(e) => setFormNovo({ ...formNovo, data: e.target.value })}
                          className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-text mb-2">Horário</label>
                        <input
                          type="time"
                          value={formNovo.hora}
                          onChange={(e) => setFormNovo({ ...formNovo, hora: e.target.value })}
                          className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                          required
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex gap-4">
                  <button
                    type="button"
                    onClick={() => setModalNovoAberto(false)}
                    className="btn btn-outline flex-1"
                    disabled={salvandoNovo}
                  >
                    Cancelar
                  </button>
                  <button type="submit" className="btn btn-primary flex-1" disabled={salvandoNovo}>
                    {salvandoNovo ? 'Agendando...' : 'Agendar'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )
      )}
    </div>
  )
}
