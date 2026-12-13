'use client'

import { useEffect, useState, useCallback } from 'react'

export interface CartItem {
  productId: string
  variantId?: string | null
  variantLabel?: string | null
  variantSku?: string | null
  name: string
  price: number
  quantity: number
  photo?: string | null
  /** Observação do cliente sobre este produto (ex.: "Estampa somente na frente"). */
  notes?: string | null
}

function storageKey(slug: string) {
  return `precy-catalogo-cart-${slug}`
}

function sameLine(item: CartItem, productId: string, variantId?: string | null) {
  return item.productId === productId && (item.variantId ?? null) === (variantId ?? null)
}

/**
 * Lê e valida o carrinho salvo — descarta linhas corrompidas/inválidas
 * (sem productId, quantidade <= 0 etc.) em vez de deixar passar um
 * carrinho "fantasma" que mostra contador > 0 mas nenhum produto real.
 */
function readCart(slug: string): CartItem[] {
  try {
    const raw = localStorage.getItem(storageKey(slug))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((i): i is CartItem =>
      i && typeof i.productId === 'string' && i.productId.length > 0
      && typeof i.quantity === 'number' && i.quantity > 0
      && typeof i.price === 'number' && typeof i.name === 'string'
    )
  } catch {
    return []
  }
}

export function useCart(slug: string) {
  // Estado inicial já lê o localStorage de forma síncrona (lazy initializer)
  // — antes a leitura só acontecia num useEffect, então por um instante
  // (durante a primeira renderização) `items` ficava [] mesmo com produtos
  // salvos. Isso causava o carrinho aparecer vazio no primeiro render de
  // qualquer página nova (ex.: foi direto pro Checkout depois de adicionar
  // um item) até o efeito rodar — fonte da divergência entre o contador e
  // o carrinho "vazio" reportada pelos lojistas.
  const [items, setItems] = useState<CartItem[]>(() => (typeof window === 'undefined' ? [] : readCart(slug)))

  // Se o slug mudar (navegação entre lojas) ou outra aba/janela alterar o
  // carrinho (evento nativo `storage`), ressincroniza a partir do
  // localStorage — única fonte confiável de estado do carrinho.
  useEffect(() => {
    setItems(readCart(slug))
    function onStorage(e: StorageEvent) {
      if (e.key === storageKey(slug)) setItems(readCart(slug))
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [slug])

  const persist = useCallback((next: CartItem[]) => {
    setItems(next)
    try { localStorage.setItem(storageKey(slug), JSON.stringify(next)) } catch { /* ignore */ }
  }, [slug])

  const addItem = useCallback((item: CartItem) => {
    setItems(prev => {
      const existing = prev.find(i => sameLine(i, item.productId, item.variantId))
      const next = existing
        ? prev.map(i => sameLine(i, item.productId, item.variantId)
            ? { ...i, quantity: i.quantity + item.quantity, notes: item.notes ?? i.notes ?? null }
            : i)
        : [...prev, item]
      try { localStorage.setItem(storageKey(slug), JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }, [slug])

  const updateQty = useCallback((productId: string, variantId: string | null | undefined, quantity: number) => {
    setItems(prev => {
      const next = quantity <= 0
        ? prev.filter(i => !sameLine(i, productId, variantId))
        : prev.map(i => sameLine(i, productId, variantId) ? { ...i, quantity } : i)
      try { localStorage.setItem(storageKey(slug), JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }, [slug])

  const updateNotes = useCallback((productId: string, variantId: string | null | undefined, notes: string | null) => {
    setItems(prev => {
      const next = prev.map(i => sameLine(i, productId, variantId) ? { ...i, notes } : i)
      try { localStorage.setItem(storageKey(slug), JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }, [slug])

  const removeItem = useCallback((productId: string, variantId?: string | null) => updateQty(productId, variantId, 0), [updateQty])
  const clear = useCallback(() => persist([]), [persist])

  const total = items.reduce((s, i) => s + i.price * i.quantity, 0)

  return { items, addItem, updateQty, updateNotes, removeItem, clear, total }
}
