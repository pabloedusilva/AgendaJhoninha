import { useEffect, useState, useMemo, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Booking } from '@barber/types/bookings'
import { formatPhone } from '../../utils/format'
import {
  listarTodosAgendamentos,
  mensagemDeErro,
  paraBookingUi,
} from '@barber/lib/api'

const ITEMS_PER_PAGE = 10

export default function History() {
  const navigate = useNavigate()
  const [allBookings, setAllBookings] = useState<Booking[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  // Filtros
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear())
  const [selectedMonth, setSelectedMonth] = useState<number | 'all'>('all')
  const [selectedStatus, setSelectedStatus] = useState<'all' | Booking['status']>('all')

  // Paginação
  const [currentPage, setCurrentPage] = useState(1)

  // A API filtra por dia/status; o histórico busca tudo (paginado de 500
  // em 500) e aplica os filtros de ano/mês/status na tela.
  const loadHistory = useCallback(async () => {
    setIsLoading(true)
    setErro(null)
    try {
      const agendamentos = await listarTodosAgendamentos()
      setAllBookings(agendamentos.map(paraBookingUi))
    } catch (error) {
      setErro(mensagemDeErro(error, 'Não foi possível carregar o histórico.'))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard'
    loadHistory()
  }, [loadHistory])

  // Filtragem dos dados
  const filteredBookings = useMemo(() => {
    let filtered = [...allBookings]

    // Filtro por ano
    filtered = filtered.filter(booking => {
      const bookingYear = Number(booking.date.slice(0, 4))
      return bookingYear === selectedYear
    })

    // Filtro por mês
    if (selectedMonth !== 'all') {
      filtered = filtered.filter(booking => {
        const bookingMonth = Number(booking.date.slice(5, 7))
        return bookingMonth === selectedMonth
      })
    }

    // Filtro por status
    if (selectedStatus !== 'all') {
      filtered = filtered.filter(booking => booking.status === selectedStatus)
    }

    // Ordenar por data (mais recente primeiro)
    filtered.sort((a, b) => {
      const dateA = new Date(a.date + 'T' + a.time).getTime()
      const dateB = new Date(b.date + 'T' + b.time).getTime()
      return dateB - dateA
    })

    return filtered
  }, [allBookings, selectedYear, selectedMonth, selectedStatus])

  // Paginação
  const totalPages = Math.ceil(filteredBookings.length / ITEMS_PER_PAGE)
  const paginatedBookings = useMemo(() => {
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE
    const endIndex = startIndex + ITEMS_PER_PAGE
    return filteredBookings.slice(startIndex, endIndex)
  }, [filteredBookings, currentPage])

  // Reset página quando filtros mudam
  useEffect(() => {
    setCurrentPage(1)
  }, [selectedYear, selectedMonth, selectedStatus])

  // Anos disponíveis (para o filtro)
  const availableYears = useMemo(() => {
    const years = new Set(allBookings.map(b => Number(b.date.slice(0, 4))))
    years.add(new Date().getFullYear())
    return Array.from(years).sort((a, b) => b - a)
  }, [allBookings])

  // Meses do ano
  const months = [
    { value: 'all', label: 'Todos os meses' },
    { value: 1, label: 'Janeiro' },
    { value: 2, label: 'Fevereiro' },
    { value: 3, label: 'Março' },
    { value: 4, label: 'Abril' },
    { value: 5, label: 'Maio' },
    { value: 6, label: 'Junho' },
    { value: 7, label: 'Julho' },
    { value: 8, label: 'Agosto' },
    { value: 9, label: 'Setembro' },
    { value: 10, label: 'Outubro' },
    { value: 11, label: 'Novembro' },
    { value: 12, label: 'Dezembro' }
  ]

  // Estatísticas
  const stats = useMemo(() => {
    const total = filteredBookings.length
    const completed = filteredBookings.filter(b => b.status === 'completed').length
    const cancelled = filteredBookings.filter(b => b.status === 'cancelled').length
    const noShow = filteredBookings.filter(b => b.status === 'no_show').length
    const totalRevenue = filteredBookings
      .filter(b => b.status === 'completed')
      .reduce((sum, b) => sum + b.price, 0)

    return { total, completed, cancelled, noShow, totalRevenue }
  }, [filteredBookings])

  const handlePageChange = (page: number) => {
    setCurrentPage(page)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const renderPagination = () => {
    if (totalPages <= 1) return null

    const pages: (number | string)[] = []
    const showEllipsis = totalPages > 7

    if (!showEllipsis) {
      // Mostrar todas as páginas
      for (let i = 1; i <= totalPages; i++) {
        pages.push(i)
      }
    } else {
      // Mostrar com reticências
      pages.push(1)
      
      if (currentPage > 3) {
        pages.push('...')
      }
      
      for (let i = Math.max(2, currentPage - 1); i <= Math.min(totalPages - 1, currentPage + 1); i++) {
        pages.push(i)
      }
      
      if (currentPage < totalPages - 2) {
        pages.push('...')
      }
      
      pages.push(totalPages)
    }

    return (
      <div className="flex items-center justify-center gap-2 mt-8">
        {/* Botão Anterior */}
        <button
          onClick={() => handlePageChange(currentPage - 1)}
          disabled={currentPage === 1}
          className="px-4 py-2 rounded-lg border border-border bg-surface text-text disabled:opacity-30 disabled:cursor-not-allowed hover:border-gold hover:text-gold transition-all"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        {/* Números das páginas */}
        {pages.map((page, index) => {
          if (page === '...') {
            return (
              <span key={`ellipsis-${index}`} className="px-2 text-text-dim">
                ...
              </span>
            )
          }

          const pageNumber = page as number
          const isActive = pageNumber === currentPage

          return (
            <button
              key={pageNumber}
              onClick={() => handlePageChange(pageNumber)}
              className={`min-w-[40px] h-10 px-3 rounded-lg border font-medium transition-all ${
                isActive
                  ? 'border-gold bg-gold text-[#0a0a0a]'
                  : 'border-border bg-surface text-text hover:border-gold hover:text-gold'
              }`}
            >
              {pageNumber}
            </button>
          )
        })}

        {/* Botão Próximo */}
        <button
          onClick={() => handlePageChange(currentPage + 1)}
          disabled={currentPage === totalPages}
          className="px-4 py-2 rounded-lg border border-border bg-surface text-text disabled:opacity-30 disabled:cursor-not-allowed hover:border-gold hover:text-gold transition-all"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-text-dim">Carregando histórico...</p>
        </div>
      </div>
    )
  }

  if (erro) {
    return (
      <div className="card text-center py-12">
        <p className="text-text font-semibold mb-2">Erro ao carregar o histórico</p>
        <p className="text-text-dim mb-6">{erro}</p>
        <button onClick={loadHistory} className="btn btn-primary">
          Tentar novamente
        </button>
      </div>
    )
  }

  return (
    <div className="grid gap-8">
      {/* Header */}
      <div className="animate-fade-in">
        <h1 className="font-display text-4xl md:text-5xl text-gold mb-2">
          Histórico de Agendamentos
        </h1>
        <p className="text-text-dim">
          Visualize e gerencie todos os agendamentos passados
        </p>
      </div>

      {/* Estatísticas */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 md:gap-6 animate-fade-in-delayed">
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
          <p className="text-2xl lg:text-3xl font-bold text-text whitespace-nowrap">{stats.total}</p>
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
          <p className="text-2xl lg:text-3xl font-bold text-text whitespace-nowrap">{stats.completed}</p>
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
          <p className="text-2xl lg:text-3xl font-bold text-text whitespace-nowrap">{stats.cancelled}</p>
        </div>

        {/* Faltaram */}
        <div className="stat-card card-hover group">
          <div className="flex items-start justify-between min-h-[2.5rem]">
            <p className="text-text-dim text-sm leading-tight">Faltaram</p>
            <div className="text-orange-400 group-hover:scale-110 transition-transform flex-shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
          </div>
          <p className="text-2xl lg:text-3xl font-bold text-text whitespace-nowrap">{stats.noShow}</p>
        </div>

        {/* Receita - DESTACADO */}
        <div className="stat-card card-hover group relative overflow-hidden bg-gradient-to-br from-gold/5 via-bg-soft to-bg-soft border-gold/30 shadow-lg shadow-gold/5 hover:shadow-gold/10 transition-all duration-300 hover:border-gold/50 col-span-2 lg:col-span-1">
          <div className="absolute inset-0 bg-gradient-to-br from-gold/10 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500"></div>
          <div className="relative z-10 flex items-start justify-between min-h-[2.5rem]">
            <p className="text-text-dim text-sm leading-tight">Receita</p>
            <div className="text-gold group-hover:scale-110 transition-transform flex-shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
          </div>
          <p className="relative z-10 text-2xl lg:text-3xl font-bold text-gold whitespace-nowrap">
            <span className="text-sm">R$</span> {stats.totalRevenue.toFixed(2)}
          </p>
        </div>
      </div>

      {/* Filtros */}
      <div className="card animate-fade-in-delayed">
        <h3 className="text-lg font-semibold text-text mb-4">Filtros</h3>
        
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Filtro de Ano */}
          <div>
            <label className="block text-sm font-medium text-text mb-2">Ano</label>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
            >
              {availableYears.map(year => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </div>

          {/* Filtro de Mês */}
          <div>
            <label className="block text-sm font-medium text-text mb-2">Mês</label>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
            >
              {months.map(month => (
                <option key={month.value} value={month.value}>{month.label}</option>
              ))}
            </select>
          </div>

          {/* Filtro de Status */}
          <div>
            <label className="block text-sm font-medium text-text mb-2">Status</label>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value as 'all' | Booking['status'])}
              className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
            >
              <option value="all">Todos os status</option>
              <option value="scheduled">Agendados</option>
              <option value="completed">Concluídos</option>
              <option value="cancelled">Cancelados</option>
              <option value="no_show">Faltaram</option>
            </select>
          </div>
        </div>
      </div>

      {/* Resultados */}
      <div className="animate-fade-in-delayed">
        <div className="flex items-center justify-between mb-4">
          <p className="text-text-dim text-sm">
            Mostrando {paginatedBookings.length} de {filteredBookings.length} agendamentos
          </p>
          {filteredBookings.length > 0 && (
            <p className="text-text-dim text-sm">
              Página {currentPage} de {totalPages}
            </p>
          )}
        </div>

        {/* Lista de Agendamentos */}
        {paginatedBookings.length === 0 ? (
          <div className="card text-center py-12">
            <div className="w-16 h-16 rounded-full bg-surface border border-border flex items-center justify-center mx-auto mb-4">
              <svg className="w-8 h-8 text-text-dim" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <p className="text-text-dim">Nenhum agendamento encontrado com os filtros selecionados</p>
          </div>
        ) : (
          <div className="grid gap-4">
            {paginatedBookings.map((booking) => {
              const dateObj = new Date(booking.date + 'T' + booking.time)
              const formattedDate = dateObj.toLocaleDateString('pt-BR', { 
                day: '2-digit', 
                month: 'short',
                year: 'numeric',
                weekday: 'short'
              })
              
              const statusConfig = {
                completed: { 
                  label: 'Concluído', 
                  color: 'text-green-400', 
                  bg: 'bg-green-400/15 border-green-400/30',
                  icon: (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  )
                },
                cancelled: { 
                  label: 'Cancelado', 
                  color: 'text-red-400', 
                  bg: 'bg-red-400/15 border-red-400/30',
                  icon: (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  )
                },
                no_show: {
                  label: 'Faltou',
                  color: 'text-orange-400',
                  bg: 'bg-orange-400/15 border-orange-400/30',
                  icon: (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  )
                },
                scheduled: {
                  label: 'Agendado',
                  color: 'text-blue-400', 
                  bg: 'bg-blue-400/15 border-blue-400/30',
                  icon: (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  )
                }
              }
              const status = statusConfig[booking.status]

              return (
                <div
                  key={booking.id}
                  className="card card-hover cursor-pointer"
                  onClick={() => navigate(`/agendamentos/${booking.id}`)}
                >
                  <div className="grid gap-4">
                    {/* Header */}
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1">
                        <div className="flex items-center gap-3 mb-1">
                          <span className="text-xl font-bold text-text">{booking.time}</span>
                          <span className="text-lg font-semibold text-text uppercase">{booking.clientName}</span>
                        </div>
                        <p className="text-sm text-text-dim capitalize">{formattedDate}</p>
                      </div>
                      <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium border ${status.bg} ${status.color}`}>
                        {status.icon}
                        {status.label}
                      </div>
                    </div>

                    {/* Informações em grid */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-border">
                      <div>
                        <p className="text-xs text-text-dim mb-1">Telefone</p>
                        <p className="text-sm text-text font-medium">{formatPhone(booking.clientPhone)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-text-dim mb-1">Profissional</p>
                        <p className="text-sm text-text font-medium">{booking.professionalName}</p>
                      </div>
                      <div>
                        <p className="text-xs text-text-dim mb-1">Serviço</p>
                        <p className="text-sm text-text font-medium">{booking.serviceName}</p>
                      </div>
                      <div>
                        <p className="text-xs text-text-dim mb-1">Valor</p>
                        <p className="text-sm text-gold font-bold">R$ {booking.price.toFixed(2)}</p>
                      </div>
                    </div>

                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Paginação */}
        {renderPagination()}
      </div>
    </div>
  )
}
