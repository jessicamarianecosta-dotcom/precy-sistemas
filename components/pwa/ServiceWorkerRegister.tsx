'use client'

import { useEffect } from 'react'

function showUpdateBanner(worker: ServiceWorker) {
  if (document.getElementById('precy-update-banner')) return

  const banner = document.createElement('div')
  banner.id = 'precy-update-banner'
  banner.style.cssText =
    'position:fixed;bottom:16px;left:50%;transform:translateX(-50%);' +
    'display:flex;align-items:center;gap:12px;background:#111827;color:#fff;' +
    'padding:12px 16px;border-radius:10px;font:14px/1.4 system-ui,sans-serif;' +
    'z-index:2147483647;box-shadow:0 2px 10px rgba(0,0,0,.3);max-width:calc(100vw - 32px)'

  const text = document.createElement('span')
  text.textContent = 'Nova versão disponível'
  banner.appendChild(text)

  const button = document.createElement('button')
  button.textContent = 'Atualizar'
  button.style.cssText =
    'background:#8B6C4F;color:#fff;border:none;border-radius:6px;' +
    'padding:6px 12px;font-weight:600;cursor:pointer;white-space:nowrap'
  button.onclick = () => {
    button.disabled = true
    button.textContent = 'Atualizando…'
    worker.postMessage({ type: 'SKIP_WAITING' })
  }
  banner.appendChild(button)

  document.body.appendChild(banner)
}

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return
    if (!('serviceWorker' in navigator)) return

    let reloading = false
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return
      reloading = true
      window.location.reload()
    })

    navigator.serviceWorker.register('/sw.js').then((registration) => {
      // Já tinha uma versão nova esperando de uma sessão anterior.
      if (registration.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(registration.waiting)
      }

      registration.addEventListener('updatefound', () => {
        const newWorker = registration.installing
        newWorker?.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBanner(newWorker)
          }
        })
      })

      // Ask the browser to re-check for a new SW whenever the app regains focus,
      // since installed PWAs can stay open for days without a natural navigation.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          registration.update().catch(() => {})
        }
      })
    }).catch(() => {})
  }, [])

  return null
}
