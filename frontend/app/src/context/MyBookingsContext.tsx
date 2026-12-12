import { createContext, useContext, useState, ReactNode } from 'react'
import { FiltroAgendamentos } from '../types/bookings'
import type { Agendamento } from '@/servicos/api'

interface MyBookingsContextValue {
  userPhone: string | null
  setUserPhone: (phone: string) => void
  filter: FiltroAgendamentos
  setFilter: (filter: FiltroAgendamentos) => void
  bookings: Agendamento[]
  setBookings: (bookings: Agendamento[]) => void
  isLoading: boolean
  setIsLoading: (loading: boolean) => void
}

const MyBookingsContext = createContext<MyBookingsContextValue | undefined>(undefined)

export function MyBookingsProvider({ children }: { children: ReactNode }) {
  const [userPhone, setUserPhone] = useState<string | null>(null)
  const [filter, setFilter] = useState<FiltroAgendamentos>({ status: 'all' })
  const [bookings, setBookings] = useState<Agendamento[]>([])
  const [isLoading, setIsLoading] = useState(false)

  return (
    <MyBookingsContext.Provider
      value={{
        userPhone,
        setUserPhone,
        filter,
        setFilter,
        bookings,
        setBookings,
        isLoading,
        setIsLoading
      }}
    >
      {children}
    </MyBookingsContext.Provider>
  )
}

export function useMyBookings() {
  const ctx = useContext(MyBookingsContext)
  if (!ctx) throw new Error('useMyBookings must be used within MyBookingsProvider')
  return ctx
}
