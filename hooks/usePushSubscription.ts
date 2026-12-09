'use client'

import { useCallback, useEffect, useState } from 'react'

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const output = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i)
  return output
}

export type PushState = 'unsupported' | 'checking' | 'denied' | 'subscribed' | 'available'

/**
 * Inscrição de Web Push do dispositivo atual (celular ou desktop). Cada
 * aparelho se inscreve separadamente — ativar no celular é o que faz o
 * aviso aparecer lá quando o cliente responde uma aprovação de arte.
 */
export function usePushSubscription() {
  const [state, setState] = useState<PushState>('checking')
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setState('unsupported'); return
    }
    if (typeof Notification === 'undefined') { setState('unsupported'); return }
    if (Notification.permission === 'denied') { setState('denied'); return }
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      setState(sub ? 'subscribed' : 'available')
    } catch {
      setState('available')
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  const subscribe = useCallback(async () => {
    const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
    if (!vapidKey) { setState('unsupported'); return false }
    setLoading(true)
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        setState(permission === 'denied' ? 'denied' : 'available')
        return false
      }
      const reg = await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey) as BufferSource,
        })
      }
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub.toJSON()),
      })
      setState('subscribed')
      return true
    } catch (e) {
      console.error('[push] inscrição falhou', e)
      setState('available')
      return false
    } finally {
      setLoading(false)
    }
  }, [])

  return { state, loading, subscribe }
}
