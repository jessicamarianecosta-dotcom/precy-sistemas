'use client'

import { useEffect, useRef } from 'react'

const BASE_TITLE = 'Precy+'
const ICON_SRC = '/icons/icon-192x192.png'

let cachedBadgedHref: string | null = null

function getDynamicFaviconLink(): HTMLLinkElement {
  let link = document.querySelector<HTMLLinkElement>('link#precy-dynamic-favicon')
  if (!link) {
    link = document.createElement('link')
    link.id = 'precy-dynamic-favicon'
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  return link
}

function drawBadgedIcon(): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const size = 192
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d')
      if (!ctx) { reject(new Error('sem canvas 2d')); return }
      ctx.drawImage(img, 0, 0, size, size)
      const r = size * 0.2
      const cx = size - r - 2
      const cy = r + 2
      ctx.beginPath()
      ctx.arc(cx, cy, r + 8, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fillStyle = '#e11d48'
      ctx.fill()
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = () => reject(new Error('falha ao carregar ícone'))
    img.src = ICON_SRC
  })
}

/**
 * Faz o ícone do Precy+ "piscar"/avisar quando há respostas de
 * aprovação de arte pendentes, mesmo que ela não esteja olhando pro
 * app no momento:
 * - Badging API (navigator.setAppBadge) — no Windows/Edge/Chrome com o
 *   Precy+ instalado como app, isso mostra um número no ícone da
 *   barra de tarefas/dock, sem precisar abrir a janela.
 * - Ponto vermelho sobreposto no favicon (ícone da aba) como reforço
 *   em navegadores sem suporte à Badging API.
 * - Título da aba piscando enquanto a janela está em segundo plano.
 *
 * Chamado pelo Header com a contagem de notificações de aprovação de
 * arte não lidas.
 */
export function useAppBadge(count: number) {
  const intervalRef = useRef<number | null>(null)

  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>
      clearAppBadge?: () => Promise<void>
    }
    if (count > 0) nav.setAppBadge?.(count).catch(() => {})
    else nav.clearAppBadge?.().catch(() => {})

    const link = getDynamicFaviconLink()
    if (count > 0) {
      if (cachedBadgedHref) {
        link.href = cachedBadgedHref
      } else {
        drawBadgedIcon().then(href => {
          cachedBadgedHref = href
          link.href = href
        }).catch(() => {})
      }
    } else {
      link.href = ICON_SRC
    }
  }, [count])

  useEffect(() => {
    function render() {
      if (count <= 0) { document.title = BASE_TITLE; return }
      if (document.hidden) {
        document.title = document.title.startsWith('🔴') ? `(${count}) ${BASE_TITLE}` : '🔴 Cliente respondeu'
      } else {
        document.title = `(${count}) ${BASE_TITLE}`
      }
    }
    render()
    if (intervalRef.current) window.clearInterval(intervalRef.current)
    intervalRef.current = window.setInterval(render, 1200)
    document.addEventListener('visibilitychange', render)
    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current)
      document.removeEventListener('visibilitychange', render)
      document.title = BASE_TITLE
    }
  }, [count])
}
