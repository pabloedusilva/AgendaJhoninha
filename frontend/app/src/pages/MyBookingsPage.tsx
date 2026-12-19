import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMyBookings } from '@context/MyBookingsContext'
import { buscarAgendamentos, cancelarAgendamento, type Agendamento } from '@/servicos/api'
import FilterTabs from '@components/bookings/FilterTabs'
import BookingCard from '@components/bookings/BookingCard'
import CancelConfirmModal from '@components/bookings/CancelConfirmModal'
import NotificationPermissionModal from '@components/bookings/NotificationPermissionModal'
import Button from '@components/ui/Button'
import { useNotificationPermission } from '@/hooks/useNotificationPermission'
import { ROTULOS_STATUS } from '@/types/bookings'

export default function MyBookingsPage() {
  const navigate = useNavigate()
  const { userPhone, filter, setFilter, bookings, setBookings, isLoading, setIsLoading } = useMyBookings()
  const [bookingToCancel, setBookingToCancel] = useState<Agendamento | null>(null)
  const [erroCarregamento, setErroCarregamento] = useState<string | null>(null)
  const [tentativaCarregamento, setTentativaCarregamento] = useState(0)
  const [cancelando, setCancelando] = useState(false)
  const [erroCancelamento, setErroCancelamento] = useState<string | null>(null)
  const [showNotificationModal, setShowNotificationModal] = useState(false)
  const [hasCheckedNotifications, setHasCheckedNotifications] = useState(false)
  
  const {
    estado: estadoPush,
    processando: processandoPush,
    carregandoEstado: carregandoEstadoPush,
    precisaInstalarNoIOS,
    shouldShowModal,
    requestPermission,
    desativar: desativarPush,
    denyPermission,
  } = useNotificationPermission(userPhone)

  // Verifica se deve mostrar modal de notificações
  useEffect(() => {
    if (!userPhone || hasCheckedNotifications || carregandoEstadoPush) return

    if (shouldShowModal()) {
      const timer = setTimeout(() => {
        setShowNotificationModal(true)
        setHasCheckedNotifications(true)
      }, 500)
      return () => clearTimeout(timer)
    } else {
      setHasCheckedNotifications(true)
    }
  }, [userPhone, shouldShowModal, hasCheckedNotifications, carregandoEstadoPush])

  // Carrega agendamentos após estado push estar pronto
  useEffect(() => {
    if (!userPhone || !hasCheckedNotifications || carregandoEstadoPush) return

    // Busca os agendamentos do cliente pelo telefone
    let ativo = true
    const loadBookings = async () => {
      setIsLoading(true)
      setErroCarregamento(null)
      try {
        const agendamentos = await buscarAgendamentos(userPhone)
        if (ativo) setBookings(agendamentos)
      } catch (error) {
        if (ativo) setErroCarregamento(error instanceof Error ? error.message : 'Não foi possível carregar seus agendamentos.')
      } finally {
        if (ativo) setIsLoading(false)
      }
    }

    loadBookings()
    return () => {
      ativo = false
    }
  }, [userPhone, hasCheckedNotifications, carregandoEstadoPush, tentativaCarregamento, setBookings, setIsLoading])

  const handleAllowNotifications = async () => {
    await requestPermission()
    setShowNotificationModal(false)
  }

  const handleDenyNotifications = () => {
    denyPermission()
    setShowNotificationModal(false)
  }

  const handleCancelBooking = (bookingId: string) => {
    const booking = bookings.find(b => b.id === bookingId)
    if (booking) {
      setErroCancelamento(null)
      setBookingToCancel(booking)
    }
  }

  const confirmCancelBooking = async () => {
    if (!bookingToCancel || !userPhone || cancelando) return

    setCancelando(true)
    setErroCancelamento(null)
    try {
      const atualizado = await cancelarAgendamento(bookingToCancel.id, userPhone)
      setBookings(bookings.map(b => (b.id === atualizado.id ? atualizado : b)))
      setBookingToCancel(null)
    } catch (error) {
      // Mantém o modal aberto mostrando a mensagem do servidor
      setErroCancelamento(error instanceof Error ? error.message : 'Não foi possível cancelar o agendamento.')
    } finally {
      setCancelando(false)
    }
  }

  const filteredBookings = useMemo(() => {
    if (filter.status === 'all') return bookings
    return bookings.filter(b => b.status === filter.status)
  }, [bookings, filter])

  if (isLoading) {
    return (
      <div className="grid gap-8 md:gap-10">
        <div className="text-center">
          <h1 className="font-display text-gold text-4xl md:text-5xl">Meus Agendamentos</h1>
          <p className="text-text/70 mt-2">Carregando...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-8 md:gap-10 w-full min-w-0">
      <div className="text-center">
        <h1 className="font-display text-gold text-4xl md:text-5xl">Meus Agendamentos</h1>
        <p className="text-text/70 mt-2">Visualize e gerencie todos os seus agendamentos</p>
      </div>

      <div className="grid gap-6 md:gap-7 w-full min-w-0">
        {!carregandoEstadoPush && estadoPush && (
          <div className="card grid gap-3 animate-fade-in-up" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-text/90 font-semibold text-lg">Notificações do agendamento</h2>
                <p className="text-text/60 text-sm">
                  {estadoPush === 'ativado'
                    ? 'Ativadas neste aparelho. Avisamos se o barbeiro cancelar ou remarcar seu horário.'
                    : estadoPush === 'negado'
                      ? 'Bloqueadas no navegador. Libere as notificações nas configurações do site para ativar.'
                      : estadoPush === 'nao_configurado'
                        ? 'Indisponíveis no momento. Tente novamente mais tarde.'
                        : precisaInstalarNoIOS
                          ? 'No iPhone, instale o app na tela inicial para receber os avisos.'
                          : estadoPush === 'nao_suportado'
                            ? 'Este navegador não suporta notificações push.'
                            : 'Receba a confirmação e avisos se o barbeiro cancelar seu horário.'}
                </p>
              </div>
              {estadoPush === 'ativado' ? (
                <Button variant="outline" onClick={desativarPush} disabled={processandoPush}>
                  {processandoPush ? 'Desativando...' : 'Desativar'}
                </Button>
              ) : estadoPush === 'desativado' ? (
                <Button variant="primary" onClick={requestPermission} disabled={processandoPush}>
                  {processandoPush ? 'Ativando...' : 'Ativar notificações'}
                </Button>
              ) : null}
            </div>
          </div>
        )}
        
        {carregandoEstadoPush && (
          <div className="card grid gap-3" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-text/90 font-semibold text-lg">Notificações do agendamento</h2>
                <p className="text-text/60 text-sm">Verificando estado das notificações...</p>
              </div>
              <Button variant="outline" disabled>
                <span className="invisible">Carregando</span>
              </Button>
            </div>
          </div>
        )}

        <div className="grid gap-4">
          <div className="grid gap-3">
            <h2 className="text-text/90 font-semibold text-lg">Histórico</h2>
            <FilterTabs currentFilter={filter} onFilterChange={setFilter} />
          </div>

          {erroCarregamento ? (
            <div className="text-center py-12 grid gap-4 justify-items-center">
              <div className="text-red-400 text-lg" role="alert">{erroCarregamento}</div>
              <Button variant="primary" onClick={() => setTentativaCarregamento((n) => n + 1)}>
                Tentar novamente
              </Button>
            </div>
          ) : filteredBookings.length === 0 ? (
            <div className="text-center py-12">
              <div className="text-text/50 text-lg mb-4">
                {filter.status === 'all'
                  ? 'Nenhum agendamento encontrado'
                  : `Nenhum agendamento ${ROTULOS_STATUS[filter.status].toLowerCase()}`
                }
              </div>
              <Button variant="primary" onClick={() => navigate('/agendar')}>
                Fazer novo agendamento
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 w-full">
              {filteredBookings.map((booking) => (
                <BookingCard key={booking.id} booking={booking} onCancel={handleCancelBooking} />
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-center pt-4">
          <Button variant="outline" onClick={() => navigate('/')}>
            Voltar ao início
          </Button>
        </div>
      </div>

      {bookingToCancel && (
        <CancelConfirmModal
          onConfirm={confirmCancelBooking}
          onCancel={() => setBookingToCancel(null)}
          bookingTime={bookingToCancel.hora}
          bookingDate={bookingToCancel.data}
          carregando={cancelando}
          erro={erroCancelamento}
        />
      )}

      {showNotificationModal && (
        <NotificationPermissionModal
          onAllow={handleAllowNotifications}
          onDeny={handleDenyNotifications}
        />
      )}
    </div>
  )
}
