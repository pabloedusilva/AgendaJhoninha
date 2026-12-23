import React from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { TelaCarregamento } from './components/TelaCarregamento'
import './index.css'
import { registrarServiceWorker } from './servicos/notificacoesPush'

// Service worker do cache da estrutura e das notificações push.
// Registrar não pede permissão e funciona mesmo sem PushManager.
if ('serviceWorker' in navigator) {
  registrarServiceWorker().catch(() => {})
}

// Standalone mode only if root element exists
if (typeof document !== 'undefined' && document.getElementById('root')) {
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <HashRouter>
        <TelaCarregamento>
          <App />
        </TelaCarregamento>
      </HashRouter>
    </React.StrictMode>
  )
}
