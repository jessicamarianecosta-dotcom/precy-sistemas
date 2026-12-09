'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, Copy, Check, Trash2, Link2, Power } from 'lucide-react'
import { useToast } from '@/components/ui/Toaster'

interface CheckoutLink {
  id: string
  token: string
  name: string | null
  items: Array<{ productId: string; variantId?: string | null; quantity: number }>
  is_reusable: boolean
  is_active: boolean
  use_count: number
  last_used_at: string | null
  created_at: string
}

function linkUrl(token: string) {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')
  return `${base}/loja/l/${token}`
}

export function CheckoutLinkManager({ productId, productName }: { productId: string; productName: string }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [quantity, setQuantity] = useState(1)

  const { data: links, isLoading } = useQuery({
    queryKey: ['checkout-links', productId],
    queryFn: async () => {
      const res = await fetch(`/api/catalogo/checkout-links?productId=${productId}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Erro ao carregar links')
      return json.links as CheckoutLink[]
    },
  })

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/catalogo/checkout-links', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, quantity, name: productName }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Erro ao gerar link')
      return json.link as CheckoutLink
    },
    onSuccess: (link) => {
      qc.invalidateQueries({ queryKey: ['checkout-links', productId] })
      copyToClipboard(link.token)
      toast('success', 'Link gerado e copiado!')
    },
    onError: (err: Error) => toast('error', err.message),
  })

  const toggleMutation = useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      const res = await fetch(`/api/catalogo/checkout-links/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_active }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Erro ao atualizar link')
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['checkout-links', productId] }),
    onError: (err: Error) => toast('error', err.message),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/catalogo/checkout-links/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Erro ao remover link')
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['checkout-links', productId] }); toast('success', 'Link removido.') },
    onError: (err: Error) => toast('error', err.message),
  })

  function copyToClipboard(token: string) {
    navigator.clipboard?.writeText(linkUrl(token)).then(() => {
      setCopiedId(token)
      setTimeout(() => setCopiedId(null), 2000)
    })
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <label className="text-xs text-text-muted">Quantidade padrão:</label>
        <input
          type="number" min={1} value={quantity}
          onChange={e => setQuantity(Math.max(1, Number(e.target.value) || 1))}
          className="input py-1 text-xs h-8 w-16"
        />
        <button
          type="button"
          disabled={createMutation.isPending}
          onClick={() => createMutation.mutate()}
          className="btn-primary text-xs h-8 px-3 flex items-center gap-1.5 disabled:opacity-50"
        >
          {createMutation.isPending ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />}
          Gerar link de checkout
        </button>
      </div>
      <p className="text-[11px] text-text-muted dark:text-stone-500">
        O cliente abre o link e vai direto para a finalização deste produto — sem navegar pela loja. O preço é sempre
        conferido no servidor no momento da compra.
      </p>

      {isLoading ? (
        <p className="text-xs text-text-muted">Carregando…</p>
      ) : !links || links.length === 0 ? (
        <p className="text-xs text-text-muted">Nenhum link gerado ainda para este produto.</p>
      ) : (
        <ul className="space-y-1.5">
          {links.map(link => (
            <li key={link.id} className="flex items-center justify-between gap-2 rounded-lg bg-primary-50/50 dark:bg-primary/5 px-2.5 py-2">
              <div className="min-w-0">
                <p className="text-xs font-mono text-text-primary dark:text-stone-200 truncate">{linkUrl(link.token)}</p>
                <p className="text-[10px] text-text-muted">
                  {link.use_count} pedido(s) · {link.is_active ? 'ativo' : 'desativado'}
                </p>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button type="button" onClick={() => copyToClipboard(link.token)} className="p-1.5 rounded-lg hover:bg-primary-50 dark:hover:bg-white/5 text-text-muted">
                  {copiedId === link.token ? <Check size={13} className="text-success" /> : <Copy size={13} />}
                </button>
                <button
                  type="button"
                  title={link.is_active ? 'Desativar' : 'Reativar'}
                  onClick={() => toggleMutation.mutate({ id: link.id, is_active: !link.is_active })}
                  className="p-1.5 rounded-lg hover:bg-primary-50 dark:hover:bg-white/5 text-text-muted"
                >
                  <Power size={13} className={link.is_active ? 'text-success' : 'text-text-muted'} />
                </button>
                <button
                  type="button"
                  onClick={() => { if (confirm('Remover este link de checkout?')) deleteMutation.mutate(link.id) }}
                  className="p-1.5 rounded-lg hover:bg-error-light text-text-muted hover:text-error"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
