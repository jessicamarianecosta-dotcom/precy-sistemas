'use client'

import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { X, Loader2, CheckCircle2, Search, UserCircle2 } from 'lucide-react'
import { useToast } from '@/components/ui/Toaster'
import { formatCurrency } from '@/lib/utils/format'
import { ORDER_PAYMENT_METHODS } from '@/lib/orders/paymentSchedule'
import { fetchOrderReceivables, type OrderReceivable } from '@/lib/orders/receivables'
import { previewDistribution, registerCustomerReceipt } from '@/lib/finance/customerReceipt'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'

type SupabaseClient = any

function parseBRL(input: string): number {
  const cleaned = input.trim().replace(/\s/g, '').replace(/R\$/i, '')
  if (cleaned.includes(',')) return Number(cleaned.replace(/\./g, '').replace(',', '.'))
  return Number(cleaned)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

interface CustomerLite { id: string; name: string; phone?: string | null }

/**
 * Registra um recebimento e distribui automaticamente (FIFO) entre os
 * pedidos em aberto do cliente. Usado tanto no cadastro do cliente
 * (customer já conhecido) quanto no Financeiro (customer omitido — a
 * própria modal pede para buscar/selecionar o cliente primeiro).
 */
export function ReceberClienteModal({
  customer,
  companyId,
  supabase,
  onClose,
}: {
  customer?: CustomerLite
  companyId: string
  supabase: SupabaseClient
  onClose: () => void
}) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const submitting = useRef(false)

  const [selected, setSelected] = useState<CustomerLite | null>(customer ?? null)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)

  const { data: searchResults, isLoading: searching } = useQuery<CustomerLite[]>({
    queryKey: ['customer-search-recebimento', companyId, debouncedSearch],
    enabled: !selected && !!companyId && debouncedSearch.trim().length >= 2,
    queryFn: async () => {
      const { data } = await supabase.from('customers')
        .select('id, name, phone')
        .eq('company_id', companyId)
        .ilike('name', `%${debouncedSearch.trim()}%`)
        .order('name', { ascending: true })
        .limit(10)
      return (data as CustomerLite[]) ?? []
    },
  })

  const { data: receivables, isLoading: loadingReceivables } = useQuery<OrderReceivable[]>({
    queryKey: ['customer-receivables', selected?.id, companyId],
    enabled: !!selected?.id && !!companyId,
    queryFn: async () => fetchOrderReceivables(supabase, companyId, selected!.id),
  })

  const openOrders = useMemo(
    () => (receivables ?? []).filter(r => r.status !== 'recebido' && r.status !== 'cancelado' && r.balance > 0),
    [receivables],
  )
  const totalAberto = useMemo(() => round2(openOrders.reduce((s, r) => s + r.balance, 0)), [openOrders])

  const [amountText, setAmountText] = useState('')
  const [method, setMethod] = useState('pix')
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'))
  const [observation, setObservation] = useState('')
  const [result, setResult] = useState<{ applied: number; creditGenerated: number; orders: number } | null>(null)

  const amount = useMemo(() => parseBRL(amountText), [amountText])

  const preview = useMemo(() => {
    if (!amountText.trim() || Number.isNaN(amount) || amount <= 0) return null
    return previewDistribution(receivables ?? [], amount)
  }, [receivables, amountText, amount])

  const validationError = useMemo(() => {
    if (!selected) return 'Selecione o cliente.'
    if (!amountText.trim() || Number.isNaN(amount) || amount <= 0) return 'Informe um valor válido para o recebimento.'
    return null
  }, [selected, amountText, amount])

  const mutation = useMutation({
    mutationFn: async () => {
      if (submitting.current) return
      if (validationError) throw new Error(validationError)
      submitting.current = true
      try {
        const userId = (await supabase.auth.getUser()).data.user?.id ?? null
        return await registerCustomerReceipt(supabase, {
          companyId, customerId: selected!.id, amount: round2(amount),
          paymentDate: date, paymentMethod: method, observation: observation || null,
          createdBy: userId, source: 'recebimento',
        })
      } finally {
        submitting.current = false
      }
    },
    onSuccess: (data) => {
      if (!data) return
      ;[
        'contas-a-receber', 'financial-transactions', 'transactions', 'dashboard',
        'fluxo-caixa', 'dre-transactions', 'financial-goals', 'goals-realized',
        'projecao-receivables', 'projecao-payables', 'projecao-recurring',
        'projecao-saldo-atual', 'orders', 'payment_history', 'payment_schedule',
        'customer-receivables', 'customer-receipts', 'customer-credit',
        'customer-orders', 'customer-payment-history', 'customer-detail',
      ].forEach(key => qc.invalidateQueries({ queryKey: [key] }))
      toast('success', 'Recebimento registrado e distribuído com sucesso.')
      setResult({ applied: data.applied, creditGenerated: data.creditGenerated, orders: data.orders.length })
    },
    onError: (err: Error) => toast('error', err.message),
  })

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      onClick={() => !mutation.isPending && onClose()}
    >
      <div
        className="w-full sm:max-w-md bg-white dark:bg-surface-dark rounded-t-2xl sm:rounded-2xl shadow-modal max-h-[92vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 border-b border-border dark:border-border-dark">
          <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Registrar recebimento</h3>
          <button onClick={() => !mutation.isPending && onClose()} className="p-1 rounded-lg text-text-muted hover:bg-stone-100 dark:hover:bg-stone-800">
            <X size={16} />
          </button>
        </div>

        {result ? (
          <>
            <div className="p-4 space-y-3">
              <div className="rounded-xl bg-green-50 dark:bg-green-900/10 border border-green-200/50 dark:border-green-800/20 p-3 text-xs text-green-700 dark:text-green-400 font-medium text-center space-y-1">
                <p>Recebimento registrado com sucesso!</p>
                <p className="font-normal">
                  {formatCurrency(result.applied)} distribuído em {result.orders} pedido(s).
                  {result.creditGenerated > 0 && <> Crédito gerado: {formatCurrency(result.creditGenerated)}.</>}
                </p>
              </div>
            </div>
            <div className="flex gap-2 p-4 border-t border-border dark:border-border-dark">
              <button onClick={onClose} className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary/90">
                Fechar
              </button>
            </div>
          </>
        ) : (
        <>
        <div className="p-4 space-y-4">
          {/* ── Seleção de cliente (só quando não veio pré-selecionado, ex.: Financeiro) ── */}
          {!customer && (
            selected ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border dark:border-border-dark p-3">
                <span className="flex items-center gap-2 text-sm font-semibold text-text-primary dark:text-stone-100 min-w-0">
                  <UserCircle2 size={16} className="text-primary flex-shrink-0" /> <span className="truncate">{selected.name}</span>
                </span>
                <button type="button" onClick={() => { setSelected(null); setSearch('') }} className="text-xs text-primary hover:underline flex-shrink-0">
                  Trocar
                </button>
              </div>
            ) : (
              <label className="block relative">
                <span className="text-xs font-medium text-text-secondary dark:text-stone-400">Cliente</span>
                <div className="mt-1 flex items-center rounded-xl border border-border dark:border-border-dark focus-within:border-primary bg-surface dark:bg-white/5">
                  <Search size={14} className="ml-3 text-text-muted flex-shrink-0" />
                  <input
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Buscar cliente pelo nome…"
                    className="w-full bg-transparent px-2 py-2.5 text-sm outline-none text-text-primary dark:text-stone-100"
                    autoFocus
                  />
                </div>
                {debouncedSearch.trim().length >= 2 && (
                  <div className="mt-1 rounded-xl border border-border dark:border-border-dark bg-white dark:bg-surface-dark max-h-40 overflow-y-auto">
                    {searching ? (
                      <p className="p-3 text-xs text-text-muted">Buscando…</p>
                    ) : (searchResults ?? []).length === 0 ? (
                      <p className="p-3 text-xs text-text-muted">Nenhum cliente encontrado.</p>
                    ) : (
                      (searchResults ?? []).map(c => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => { setSelected(c); setSearch('') }}
                          className="w-full text-left px-3 py-2 text-sm text-text-primary dark:text-stone-100 hover:bg-primary-50 dark:hover:bg-white/5"
                        >
                          {c.name}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </label>
            )
          )}

          {selected && (
            <div className="rounded-xl bg-stone-50 dark:bg-stone-800/50 p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-text-muted">Pedidos em aberto</span>
                <span className="text-text-secondary dark:text-stone-300">{loadingReceivables ? '…' : openOrders.length}</span>
              </div>
              <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-border dark:border-border-dark">
                <span className="text-text-muted">Total em aberto</span>
                <span className="font-bold text-text-primary dark:text-stone-100 text-sm">{loadingReceivables ? '…' : formatCurrency(totalAberto)}</span>
              </div>
            </div>
          )}

          <label className="block">
            <span className="text-xs font-medium text-text-secondary dark:text-stone-400">Valor recebido</span>
            <div className="mt-1 flex items-center rounded-xl border border-border dark:border-border-dark focus-within:border-primary bg-surface dark:bg-white/5">
              <span className="pl-3 text-sm text-text-muted">R$</span>
              <input
                inputMode="decimal"
                value={amountText}
                onChange={e => setAmountText(e.target.value)}
                placeholder="0,00"
                className="w-full bg-transparent px-2 py-2.5 text-sm outline-none text-text-primary dark:text-stone-100"
              />
            </div>
            {totalAberto > 0 && (
              <button type="button" onClick={() => setAmountText(totalAberto.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))} className="mt-1 text-[11px] text-primary hover:underline">
                Preencher com o total em aberto ({formatCurrency(totalAberto)})
              </button>
            )}
          </label>

          <label className="block">
            <span className="text-xs font-medium text-text-secondary dark:text-stone-400">Forma de pagamento</span>
            <select
              value={method}
              onChange={e => setMethod(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border dark:border-border-dark bg-surface dark:bg-white/5 px-3 py-2.5 text-sm outline-none focus:border-primary text-text-primary dark:text-stone-100"
            >
              {ORDER_PAYMENT_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>

          <label className="block">
            <span className="text-xs font-medium text-text-secondary dark:text-stone-400">Data do recebimento</span>
            <input
              type="date"
              value={date}
              onChange={e => setDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border dark:border-border-dark bg-surface dark:bg-white/5 px-3 py-2.5 text-sm outline-none focus:border-primary text-text-primary dark:text-stone-100"
            />
          </label>

          <label className="block">
            <span className="text-xs font-medium text-text-secondary dark:text-stone-400">Observações (opcional)</span>
            <textarea
              value={observation}
              onChange={e => setObservation(e.target.value)}
              rows={2}
              className="mt-1 w-full rounded-xl border border-border dark:border-border-dark bg-surface dark:bg-white/5 px-3 py-2.5 text-sm outline-none focus:border-primary text-text-primary dark:text-stone-100 resize-none"
            />
          </label>

          {/* ── Prévia da distribuição ── */}
          {preview && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-text-secondary dark:text-stone-400">Prévia da distribuição (mais antigos primeiro)</p>
              {preview.allocations.length === 0 ? (
                <p className="text-xs text-text-muted rounded-xl bg-stone-50 dark:bg-stone-800/50 p-3">
                  Este cliente não tem pedidos em aberto — o valor inteiro vira crédito disponível.
                </p>
              ) : (
                <div className="rounded-xl border border-border dark:border-border-dark divide-y divide-border dark:divide-border-dark overflow-hidden">
                  {preview.allocations.map(a => (
                    <div key={a.orderId} className="flex items-center justify-between px-3 py-2 text-xs">
                      <span className="text-text-secondary dark:text-stone-300">Pedido {a.orderNumber ?? '—'}</span>
                      <span className="font-semibold text-text-primary dark:text-stone-100">{formatCurrency(a.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
              {preview.leftover > 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Excedente de {formatCurrency(preview.leftover)} vira crédito disponível para este cliente.
                </p>
              )}
            </div>
          )}

          {validationError && amountText.trim() !== '' && (
            <p className="text-xs text-red-600 dark:text-red-400">{validationError}</p>
          )}
        </div>

        <div className="flex gap-2 p-4 border-t border-border dark:border-border-dark">
          <button
            onClick={() => !mutation.isPending && onClose()}
            className="flex-1 py-2.5 rounded-xl text-sm font-medium border border-border dark:border-border-dark text-text-secondary dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
          >
            Cancelar
          </button>
          <button
            onClick={() => mutation.mutate()}
            disabled={!!validationError || mutation.isPending}
            className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            {mutation.isPending
              ? <><Loader2 size={15} className="animate-spin" /> Salvando…</>
              : <><CheckCircle2 size={15} /> Confirmar recebimento</>}
          </button>
        </div>
        </>
        )}
      </div>
    </div>
  )
}
