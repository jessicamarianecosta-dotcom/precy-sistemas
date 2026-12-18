'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, Check, X, Loader2 } from 'lucide-react'
import { formatCurrency } from '@/lib/utils/format'
import { useToast } from '@/components/ui/Toaster'

/**
 * Fila "Pagamentos não identificados" (Parte 3, item 3). Só aparece algo
 * aqui quando a baixa automática via Open Finance estiver ligada E um Pix
 * recebido não bater com segurança em nenhum pedido (ou bater em mais de
 * um). Com a integração desligada (padrão), esta lista fica sempre vazia
 * e o card nem é exibido.
 */

interface Candidate { id: string; order_number: string | null; service_name: string | null; customers?: { name: string | null } }
interface UnmatchedItem {
  id: string
  amount: number
  paid_at: string
  payer_name_raw: string | null
  description_raw: string | null
  candidates: Candidate[]
}

export function UnmatchedPaymentsQueue() {
  const { toast } = useToast()
  const [items, setItems] = useState<UnmatchedItem[]>([])
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState<string | null>(null)
  const [chosenOrder, setChosenOrder] = useState<Record<string, string>>({})

  async function load() {
    try {
      const res = await fetch('/api/pagamentos-nao-identificados')
      const json = await res.json()
      setItems(json.items || [])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function act(id: string, action: 'resolver' | 'ignorar', orderId?: string) {
    setActing(id)
    try {
      const res = await fetch('/api/pagamentos-nao-identificados', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, order_id: orderId }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Erro ao processar')
      setItems(prev => prev.filter(i => i.id !== id))
      toast('success', action === 'resolver' ? 'Recebimento registrado ✓' : 'Ignorado.')
    } catch (err: any) {
      toast('error', err.message)
    } finally {
      setActing(null)
    }
  }

  if (loading || items.length === 0) return null

  return (
    <div className="card border-amber-300/50 dark:border-amber-700/40">
      <div className="flex items-center gap-2 mb-3">
        <AlertTriangle size={16} className="text-amber-600 dark:text-amber-400" />
        <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Pagamentos não identificados</h3>
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 font-semibold">{items.length}</span>
      </div>
      <div className="space-y-3">
        {items.map(item => (
          <div key={item.id} className="rounded-xl border border-border dark:border-border-dark p-3">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-bold text-text-primary dark:text-stone-100">{formatCurrency(Number(item.amount))}</span>
              <span className="text-text-muted">{new Date(item.paid_at).toLocaleDateString('pt-BR')}</span>
            </div>
            <p className="text-[11px] text-text-muted mb-2">Pagador no extrato: <strong>{item.payer_name_raw || 'não informado'}</strong></p>
            {item.candidates.length > 0 ? (
              <div className="space-y-2">
                <select
                  className="input text-xs"
                  value={chosenOrder[item.id] || ''}
                  onChange={e => setChosenOrder(prev => ({ ...prev, [item.id]: e.target.value }))}
                >
                  <option value="">Escolher o pedido certo…</option>
                  {item.candidates.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.order_number || c.id.slice(0, 8)} — {c.customers?.name || 'Cliente'} ({c.service_name || 'Serviço'})
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!chosenOrder[item.id] || acting === item.id}
                    onClick={() => act(item.id, 'resolver', chosenOrder[item.id])}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-50"
                  >
                    {acting === item.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Confirmar baixa
                  </button>
                  <button
                    type="button"
                    disabled={acting === item.id}
                    onClick={() => act(item.id, 'ignorar')}
                    className="px-3 py-2 rounded-xl text-xs font-medium border border-border dark:border-border-dark text-text-secondary dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <p className="flex-1 text-[11px] text-text-muted">Nenhum pedido em aberto com esse valor foi encontrado.</p>
                <button
                  type="button"
                  disabled={acting === item.id}
                  onClick={() => act(item.id, 'ignorar')}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium border border-border dark:border-border-dark text-text-secondary dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
                >
                  Ignorar
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
