'use client'

import { useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { X, Loader2, CheckCircle2 } from 'lucide-react'
import { useToast } from '@/components/ui/Toaster'
import { formatCurrency } from '@/lib/utils/format'
import { registerCustomerReceipt } from '@/lib/finance/customerReceipt'

type SupabaseClient = any

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Aplica crédito já disponível do cliente nos pedidos em aberto (FIFO) — não gera novo lançamento de caixa, o dinheiro já havia entrado quando o crédito foi gerado. */
export function UsarCreditoModal({
  customerId,
  customerName,
  companyId,
  creditBalance,
  totalAberto,
  supabase,
  onClose,
}: {
  customerId: string
  customerName: string
  companyId: string
  creditBalance: number
  totalAberto: number
  supabase: SupabaseClient
  onClose: () => void
}) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const submitting = useRef(false)

  const cap = round2(Math.min(creditBalance, totalAberto))
  const [amountText, setAmountText] = useState(cap.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  const amount = useMemo(() => {
    const cleaned = amountText.trim().replace(/\s/g, '').replace(/R\$/i, '')
    return Number(cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned)
  }, [amountText])

  const validationError = useMemo(() => {
    if (!amountText.trim() || Number.isNaN(amount) || amount <= 0) return 'Informe um valor válido.'
    if (round2(amount) > round2(creditBalance)) return 'Valor maior que o crédito disponível.'
    return null
  }, [amountText, amount, creditBalance])

  const mutation = useMutation({
    mutationFn: async () => {
      if (submitting.current) return
      if (validationError) throw new Error(validationError)
      submitting.current = true
      try {
        const userId = (await supabase.auth.getUser()).data.user?.id ?? null
        return await registerCustomerReceipt(supabase, {
          companyId, customerId, amount: round2(amount),
          paymentDate: format(new Date(), 'yyyy-MM-dd'), paymentMethod: 'outro',
          observation: 'Aplicação de crédito disponível', createdBy: userId, source: 'credito',
        })
      } finally {
        submitting.current = false
      }
    },
    onSuccess: () => {
      ;[
        'contas-a-receber', 'financial-transactions', 'transactions', 'dashboard',
        'fluxo-caixa', 'dre-transactions', 'orders', 'payment_history', 'payment_schedule',
        'customer-receivables', 'customer-receipts', 'customer-credit',
        'customer-orders', 'customer-payment-history', 'customer-detail',
      ].forEach(key => qc.invalidateQueries({ queryKey: [key] }))
      toast('success', 'Crédito aplicado com sucesso.')
      onClose()
    },
    onError: (err: Error) => toast('error', err.message),
  })

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" onClick={() => !mutation.isPending && onClose()}>
      <div className="w-full sm:max-w-sm bg-white dark:bg-surface-dark rounded-t-2xl sm:rounded-2xl shadow-modal" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-border dark:border-border-dark">
          <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Usar crédito disponível</h3>
          <button onClick={() => !mutation.isPending && onClose()} className="p-1 rounded-lg text-text-muted hover:bg-stone-100 dark:hover:bg-stone-800">
            <X size={16} />
          </button>
        </div>
        <div className="p-4 space-y-4">
          <div className="rounded-xl bg-stone-50 dark:bg-stone-800/50 p-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between"><span className="text-text-muted">Cliente</span><span className="font-medium text-text-primary dark:text-stone-100">{customerName}</span></div>
            <div className="flex items-center justify-between"><span className="text-text-muted">Crédito disponível</span><span className="font-bold text-success-dark">{formatCurrency(creditBalance)}</span></div>
            <div className="flex items-center justify-between"><span className="text-text-muted">Total em aberto</span><span className="font-medium text-text-primary dark:text-stone-100">{formatCurrency(totalAberto)}</span></div>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-text-secondary dark:text-stone-400">Valor a aplicar</span>
            <div className="mt-1 flex items-center rounded-xl border border-border dark:border-border-dark focus-within:border-primary bg-surface dark:bg-white/5">
              <span className="pl-3 text-sm text-text-muted">R$</span>
              <input inputMode="decimal" value={amountText} onChange={e => setAmountText(e.target.value)} className="w-full bg-transparent px-2 py-2.5 text-sm outline-none text-text-primary dark:text-stone-100" autoFocus />
            </div>
          </label>
          {validationError && amountText.trim() !== '' && <p className="text-xs text-red-600 dark:text-red-400">{validationError}</p>}
        </div>
        <div className="flex gap-2 p-4 border-t border-border dark:border-border-dark">
          <button onClick={() => !mutation.isPending && onClose()} className="flex-1 py-2.5 rounded-xl text-sm font-medium border border-border dark:border-border-dark text-text-secondary dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800">
            Cancelar
          </button>
          <button onClick={() => mutation.mutate()} disabled={!!validationError || mutation.isPending} className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-50 flex items-center justify-center gap-1.5">
            {mutation.isPending ? <><Loader2 size={15} className="animate-spin" /> Aplicando…</> : <><CheckCircle2 size={15} /> Aplicar crédito</>}
          </button>
        </div>
      </div>
    </div>
  )
}
