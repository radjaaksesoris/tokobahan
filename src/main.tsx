import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { clearStaleBuildRecoveryParam, recoverFromStaleBuild } from '@/lib/recoverFromStaleBuild'
import { applyReceiptPaperSize } from '@/lib/receiptPaperSize'

applyReceiptPaperSize()
clearStaleBuildRecoveryParam()

// Muat logo struk lebih awal agar selalu siap saat mencetak, termasuk
// logo versi cetak yang disembunyikan di layar.
for (const logoFile of ['logo-radja-print.png', 'logo-radja.png']) {
  const logo = new Image()
  logo.src = `${import.meta.env.BASE_URL}${logoFile}`
}

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  void recoverFromStaleBuild()
})

window.addEventListener('error', (event) => {
  if (event.error instanceof TypeError && /dynamically imported module|importing a module script/i.test(event.error.message)) {
    void recoverFromStaleBuild()
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const alreadyControlled = Boolean(navigator.serviceWorker.controller)
  if (alreadyControlled) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      window.location.reload()
    }, { once: true })
  }

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
      .then((registration) => registration.update())
      .catch((error) => {
        console.error('KonveksiPOS service worker registration failed:', error)
      })
  })
}
