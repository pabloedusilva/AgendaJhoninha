import { lazy, Suspense, useEffect } from 'react'
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom'
import DashboardLayout from './layout/DashboardLayout'
import RequireAuth from './routes/guards/RequireAuth'
import AuthLayout from '@auth/layout/AuthLayout'

// Auth Pages
import Login from '@auth/pages/Login'
import Logout from '@auth/pages/Logout'

// Páginas internas sob demanda: login e estrutura abrem primeiro;
// cada área da dashboard baixa seu pacote só quando é acessada.
const DashboardHome = lazy(() => import('@barber/pages/dashboard/Home'))
const BookingsList = lazy(() => import('@barber/pages/schedule/BookingsList'))
const BookingDetails = lazy(() => import('@barber/pages/schedule/BookingDetails'))
const History = lazy(() => import('@barber/pages/schedule/History'))
const ServicesList = lazy(() => import('@barber/pages/services/ListServices'))
const Avisos = lazy(() => import('@barber/pages/avisos/Avisos'))
const ProfessionalsList = lazy(() => import('@barber/pages/settings/Staff'))
const WorkingHoursSettings = lazy(() => import('@barber/pages/settings/WorkingHours'))
const BarbershopSettings = lazy(() => import('@barber/pages/settings/Profile'))
const AccountSettings = lazy(() => import('@barber/pages/settings/Account'))
const NotFoundPage = lazy(() => import('@barber/pages/NotFoundPage'))
const OfflinePage = lazy(() => import('@barber/pages/offline/OfflinePage'))

export default function App() {
  const navigate = useNavigate()

  useEffect(() => {
    const goOffline = () => navigate('/offline', { replace: true })
    const goOnline = () => {
      if (window.location.hash.includes('/offline')) {
        navigate('/dashboard', { replace: true })
      }
    }

    if (!navigator.onLine) goOffline()

    window.addEventListener('offline', goOffline)
    window.addEventListener('online',  goOnline)
    return () => {
      window.removeEventListener('offline', goOffline)
      window.removeEventListener('online',  goOnline)
    }
  }, [navigate])

  return (
    <Suspense fallback={null}>
      <Routes>
        {/* Auth Routes */}
        <Route path="login" element={<AuthLayout />}>
          <Route index element={<Login />} />
        </Route>
        <Route path="logout" element={<Logout />} />

        {/* Dashboard Routes (Protected) */}
        <Route path="dashboard" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route index element={<DashboardHome />} />
        </Route>

        <Route path="agendamentos" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route index element={<BookingsList />} />
          <Route path=":id" element={<BookingDetails />} />
        </Route>

        <Route path="historico" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route index element={<History />} />
        </Route>

        <Route path="servicos" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route index element={<ServicesList />} />
        </Route>

        <Route path="avisos" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route index element={<Avisos />} />
        </Route>

        <Route path="profissionais" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route index element={<ProfessionalsList />} />
        </Route>

        <Route path="horarios" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route index element={<WorkingHoursSettings />} />
        </Route>

        <Route path="configuracoes" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route index element={<BarbershopSettings />} />
        </Route>

        <Route path="conta" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route index element={<AccountSettings />} />
        </Route>

        {/* Offline page */}
        <Route path="offline" element={<OfflinePage />} />

        {/* Redirect empty path to dashboard */}
        <Route index element={<Navigate to="/dashboard" replace />} />

        {/* 404 - Not Found */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  )
}