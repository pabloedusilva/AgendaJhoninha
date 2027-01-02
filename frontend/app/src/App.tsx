import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import { BookingProvider } from './context/BookingContext'
import { MyBookingsProvider } from './context/MyBookingsContext'
import Layout from './components/Layout'
import HomePage from './pages/HomePage'

// A abertura baixa só a tela inicial. Fluxos abertos depois do toque
// do cliente viram pacotes separados, sem mudar rotas nem comportamento.
const BookingPage = lazy(() => import('./pages/BookingPage'))
const BookingModal = lazy(() => import('./pages/BookingModal'))
const MyBookingsModal = lazy(() => import('./pages/MyBookingsModal'))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'))
const OfflinePage = lazy(() => import('./pages/OfflinePage'))

export default function App() {
  return (
    <BookingProvider>
      <MyBookingsProvider>
        <Routes>
          <Route path="/*" element={
            <Layout>
              <Suspense fallback={null}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/agendar" element={<BookingModal><BookingPage /></BookingModal>} />
                  <Route path="/agendamentos" element={<MyBookingsModal />} />
                  <Route path="/offline" element={<OfflinePage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
            </Layout>
          } />
        </Routes>
      </MyBookingsProvider>
    </BookingProvider>
  )
}
