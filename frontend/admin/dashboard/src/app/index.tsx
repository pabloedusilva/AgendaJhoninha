import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './providers/AuthProvider'
import { NotificationsProvider } from '@barber/features/notifications/providers/NotificationsProvider'
import { NotificationProvider } from '@barber/contexts/NotificationContext'
import { NavbarPreferenceProvider } from './providers/NavbarPreferenceProvider'
import { initPWA } from '@barber/utils/pwa'
import { TelaCarregamento } from '@barber/components/feedback/TelaCarregamento'
import '@barber/styles/index.css'

// Inicializa PWA
initPWA()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <TelaCarregamento>
      <AuthProvider>
        <NavbarPreferenceProvider>
          <NotificationProvider>
            <NotificationsProvider>
              <App />
            </NotificationsProvider>
          </NotificationProvider>
        </NavbarPreferenceProvider>
      </AuthProvider>
      </TelaCarregamento>
    </HashRouter>
  </StrictMode>
)
