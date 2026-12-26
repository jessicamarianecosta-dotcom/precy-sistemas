'use client'

import { Fragment, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { clsx } from 'clsx'
import {
  ChevronDown, ChevronUp, Wallet, AlertTriangle, Clock3,
  MoreVertical, CheckCircle2, History, ExternalLink, ListTree, Banknote, CreditCard,
} from 'lucide-react'
import { formatCurrency } from '@/lib/utils/format'
import { fetchOrderReceivables, type OrderReceivable, type ReceivableStatus } from '@/lib/orders/receivables'
import { daysUntil } from '@/lib/orders/paymentSchedule'
import { ReceberModal } from '@/components/finance/ReceberModal'
import { RecebimentosHistoryModal } from '@/components/finance/RecebimentosHistoryModal'
import { GerarCobrancaModal } from '@/components/finance/GerarCobrancaModal'

type SupabaseClient = any

type PanelFilter = ReceivableStatus | 'todos' | 'cartao'

const STATUS_FILTERS: { value: PanelFilter; label: string }[] = [
  { value: 'todos',     label: 'Todos' },
  { value: 'a_receber', label: 'A Receber' },
  { value: 'parcial',   label: 'Parcial' },
  { value: 'vencido',   label: 'Vencido' },
  { value: 'recebido',  label: 'Recebido' },
  { value: 'cancelado', label: 'Cancelado' },
  { value: 'cartao',    label: 'Cartão de Crédito' },
]

const BADGE_CLASS: Record<ReceivableStatus, string> = {
  a_receber: 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300',
  parcial:   'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  vencido:   'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  recebido:  'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  cancelado: 'bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500',
}

const STATUS_LABELS: Record<ReceivableStatus, string> = {
  a_receber: 'A Receber', parcial: 'Parcial', vencido: 'Vencido', recebido: 'Recebido', cancelado: 'Cancelado',
}

const METHOD_LABELS: Record<string, string> = {
  dinheiro: 'Dinheiro', pix: 'Pix', cartao_credito: 'Cartão Crédito', cartao_debito: 'Cartão Débito',
  boleto: 'Boleto', transferencia: 'Transferência', crediario: 'Crediário', outro: 'Outro',
}

function fmtDue(dueDate: string | null, status: ReceivableStatus): string {
  if (!dueDate) return '—'
  const base = format(new Date(dueDate + 'T00:00:00'), 'dd/MM/yyyy', { locale: ptBR })
  if (status === 'recebido' || status === 'cancelado') return base
  const d = daysUntil(dueDate)
  const rel = d === 0 ? 'hoje' : d > 0 ? `${d}d` : `${Math.abs(d)}d atrás`
  return `${base} (${rel})`
}

export function ContasAReceberPanel({ companyId, supabase }: { companyId: string | null; supabase: SupabaseClient }) {
  const router = useRouter()
  const [expanded, setExpanded] = useState(true)
  const [statusFilter, setStatusFilter] = useState<PanelFilter>('todos')
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [receberFor, setReceberFor] = useState<OrderReceivable | null>(null)
  const [receberInstallmentId, setReceberInstallmentId] = useState<string | null>(null)
  const [installmentsFor, setInstallmentsFor] = useState<string | null>(null)
  const [historyFor, setHistoryFor] = useState<OrderReceivable | null>(null)
  const [cobrancaFor, setCobrancaFor] = useState<OrderReceivable | null>(null)

  const { data: receivables, isLoading } = useQuery<OrderReceivable[]>({
    queryKey: ['contas-a-receber', companyId],
    enabled:  !!companyId,
    queryFn:  () => fetchOrderReceivables(supabase, companyId!),
  })

  const open = (receivables ?? []).filter(r => r.status !== 'cancelado' && r.balance > 0)
  const totalAReceber = open.reduce((s, r) => s + r.balance, 0)
  const parciais       = open.filter(r => r.status === 'parcial')
  const totalParcial   = parciais.reduce((s, r) => s + r.balance, 0)
  const vencidos        = open.filter(r => r.status === 'vencido')
  const totalVencido    = vencidos.reduce((s, r) => s + r.balance, 0)
  /* Parcelas de cartão ainda não vencidas — agendadas pra cair num mês futuro,
     não "atrasadas". Mostrado à parte pra não parecer dinheiro que já devia
     ter entrado (ver pedido da Jessica: cartão parcelado confunde o total). */
  const cartaoAgendado = open.filter(r => r.paymentMethod === 'cartao_credito' && r.status !== 'vencido')
  const totalCartaoAgendado = cartaoAgendado.reduce((s, r) => s + r.balance, 0)

  const visibleRows = (receivables ?? []).filter(r => {
    if (statusFilter === 'todos') return r.status !== 'recebido' && r.status !== 'cancelado'
    if (statusFilter === 'cartao') return r.paymentMethod === 'cartao_credito' && r.status !== 'recebido' && r.status !== 'cancelado'
    return r.status === statusFilter
  })

  function openReceber(row: OrderReceivable, installmentId: string | null = null) {
    setReceberInstallmentId(installmentId)
    setReceberFor(row)
  }

  function goToOrder(orderId: string) {
    router.push(`/pedidos?open=${orderId}`)
  }

  return (
    <div className="card overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(e => !e)}
        className="w-full flex items-center justify-between p-4 text-left"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-900/20 flex items-center justify-center flex-shrink-0">
            <Wallet size={16} className="text-amber-700 dark:text-amber-400" />
          </div>
          <div>
            <p className="text-sm font-semibold text-text-primary dark:text-stone-100">Contas a Receber</p>
            <p className="text-xs text-text-muted dark:text-stone-400">
              {open.length} pedido(s) em aberto · {formatCurrency(totalAReceber)}
            </p>
          </div>
        </div>
        {expanded ? <ChevronUp size={16} className="text-text-muted" /> : <ChevronDown size={16} className="text-text-muted" />}
      </button>

      {expanded && (
        <div className="px-4 pb-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-primary-50 dark:bg-primary/10 border border-primary/20 p-3">
              <div className="flex items-center gap-1.5 text-[10px] text-text-muted uppercase tracking-wide mb-1">
                <Wallet size={11} /> Total a Receber
              </div>
              <p className="text-lg font-bold text-primary">{formatCurrency(totalAReceber)}</p>
            </div>
            <div className="rounded-xl bg-amber-50 dark:bg-amber-900/10 border border-amber-200/50 dark:border-amber-800/20 p-3">
              <div className="flex items-center gap-1.5 text-[10px] text-text-muted uppercase tracking-wide mb-1">
                <Clock3 size={11} /> Recebimento Parcial
              </div>
              <p className="text-lg font-bold text-amber-700 dark:text-amber-400">{formatCurrency(totalParcial)}</p>
              <p className="text-[10px] text-text-muted mt-0.5">{parciais.length} pedido(s)</p>
            </div>
            <div className="rounded-xl bg-red-50 dark:bg-red-900/10 border border-red-200/50 dark:border-red-800/20 p-3">
              <div className="flex items-center gap-1.5 text-[10px] text-text-muted uppercase tracking-wide mb-1">
                <AlertTriangle size={11} /> Recebimentos Vencidos
              </div>
              <p className="text-lg font-bold text-red-700 dark:text-red-400">{formatCurrency(totalVencido)}</p>
              <p className="text-[10px] text-text-muted mt-0.5">{vencidos.length} pedido(s)</p>
            </div>
            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'cartao' ? 'todos' : 'cartao')}
              className={clsx(
                'rounded-xl border p-3 text-left transition-colors',
                statusFilter === 'cartao'
                  ? 'bg-primary/10 border-primary/40'
                  : 'bg-sky-50 dark:bg-sky-900/10 border-sky-200/50 dark:border-sky-800/20 hover:border-sky-300 dark:hover:border-sky-700'
              )}
            >
              <div className="flex items-center gap-1.5 text-[10px] text-text-muted uppercase tracking-wide mb-1">
                <CreditCard size={11} /> Parcelas de Cartão a Cair
              </div>
              <p className="text-lg font-bold text-sky-700 dark:text-sky-400">{formatCurrency(totalCartaoAgendado)}</p>
              <p className="text-[10px] text-text-muted mt-0.5">{cartaoAgendado.length} pedido(s) · ainda não é atraso</p>
            </button>
          </div>

          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {STATUS_FILTERS.map(f => (
              <button
                key={f.value}
                onClick={() => setStatusFilter(f.value)}
                className={clsx(
                  'px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors flex-shrink-0',
                  statusFilter === f.value
                    ? 'bg-primary text-white'
                    : 'bg-stone-100 dark:bg-stone-800 text-text-secondary dark:text-stone-400 hover:bg-stone-200 dark:hover:bg-stone-700'
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          {isLoading ? (
            <div className="py-6 text-center text-xs text-text-muted">Carregando…</div>
          ) : visibleRows.length === 0 ? (
            <div className="py-6 text-center text-xs text-text-muted">Nenhuma conta a receber neste filtro.</div>
          ) : (
            <>
              {/* ── Desktop: tabela ── */}
              <div className="hidden sm:block rounded-xl border border-border dark:border-border-dark overflow-x-auto">
                <table className="w-full text-xs table-fixed min-w-[1060px]">
                  <colgroup>
                    <col />
                    <col className="w-[136px]" />
                    <col className="w-[104px]" />
                    <col className="w-[104px]" />
                    <col className="w-[104px]" />
                    <col className="w-[110px]" />
                    <col className="w-[132px]" />
                    <col className="w-[96px]" />
                    <col className="w-[150px]" />
                  </colgroup>
                  <thead>
                    <tr className="bg-stone-50 dark:bg-stone-800/50 text-[10px] uppercase tracking-wide text-text-muted">
                      <th className="text-left font-semibold px-3 py-2 truncate" title="Cliente">Cliente</th>
                      <th className="text-left font-semibold px-3 py-2 truncate" title="Pedido">Pedido</th>
                      <th className="text-right font-semibold px-3 py-2 truncate" title="Valor Total">Valor Total</th>
                      <th className="text-right font-semibold px-3 py-2 truncate" title="Recebido">Recebido</th>
                      <th className="text-right font-semibold px-3 py-2 truncate" title="Saldo">Saldo</th>
                      <th className="text-left font-semibold px-3 py-2 truncate" title="Forma">Forma</th>
                      <th className="text-left font-semibold px-3 py-2 truncate" title="Vencimento">Vencimento</th>
                      <th className="text-right font-semibold px-3 py-2 truncate" title="Status">Status</th>
                      <th className="text-right font-semibold px-3 py-2 truncate" title="Ações">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row, idx) => {
                      const canReceive = row.balance > 0 && row.status !== 'cancelado'
                      return (
                        <Fragment key={row.orderId}>
                        <tr className={clsx(idx !== 0 && 'border-t border-border dark:border-border-dark')}>
                          <td className="px-3 py-2.5 truncate font-medium text-text-primary dark:text-stone-100" title={row.customerName || 'Sem cliente'}>
                            {row.customerName || 'Sem cliente'}
                          </td>
                          <td className="px-3 py-2.5 truncate font-mono text-text-muted">
                            {row.orderNumber || '—'}
                            <ProgressTag row={row} />
                          </td>
                          <td className="px-3 py-2.5 text-right truncate text-text-muted">{formatCurrency(row.total)}</td>
                          <td className="px-3 py-2.5 text-right truncate text-green-700 dark:text-green-400">{formatCurrency(row.received)}</td>
                          <td className="px-3 py-2.5 text-right truncate font-bold text-text-primary dark:text-stone-100">{formatCurrency(row.balance)}</td>
                          <td className="px-3 py-2.5 truncate text-text-muted">
                            {row.paymentMethod ? (METHOD_LABELS[row.paymentMethod] ?? row.paymentMethod) : '—'}
                          </td>
                          <td className="px-3 py-2.5 truncate text-text-muted">{fmtDue(row.dueDate, row.status)}</td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <span className={clsx('inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold truncate max-w-full align-middle', BADGE_CLASS[row.status])}>
                              {STATUS_LABELS[row.status]}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap overflow-visible">
                            <div className="relative inline-flex items-center gap-1 justify-end">
                              {canReceive && (
                                <button
                                  onClick={() => openReceber(row)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-primary text-white hover:bg-primary/90"
                                >
                                  <CheckCircle2 size={12} /> Receber
                                </button>
                              )}
                              <button
                                onClick={() => setMenuFor(menuFor === row.orderId ? null : row.orderId)}
                                className="p-1.5 rounded-lg text-text-muted hover:bg-stone-100 dark:hover:bg-stone-800"
                              >
                                <MoreVertical size={14} />
                              </button>
                              {menuFor === row.orderId && (
                                <>
                                  <div className="fixed inset-0 z-10" onClick={() => setMenuFor(null)} />
                                  <div className="absolute right-0 top-8 z-20 w-52 rounded-xl border border-border dark:border-border-dark bg-white dark:bg-surface-dark shadow-modal py-1 text-left">
                                    {row.installments.length > 1 && (
                                      <MenuItem icon={<ListTree size={13} />} onClick={() => { setMenuFor(null); setInstallmentsFor(installmentsFor === row.orderId ? null : row.orderId) }}>
                                        Ver parcelas
                                      </MenuItem>
                                    )}
                                    {canReceive && (
                                      <MenuItem icon={<CheckCircle2 size={13} />} onClick={() => { setMenuFor(null); openReceber(row) }}>
                                        Registrar recebimento
                                      </MenuItem>
                                    )}
                                    {canReceive && (
                                      <MenuItem icon={<Banknote size={13} />} onClick={() => { setMenuFor(null); setCobrancaFor(row) }}>
                                        Gerar cobrança
                                      </MenuItem>
                                    )}
                                    <MenuItem icon={<History size={13} />} onClick={() => { setMenuFor(null); setHistoryFor(row) }}>
                                      Ver histórico de recebimentos
                                    </MenuItem>
                                    <MenuItem icon={<ExternalLink size={13} />} onClick={() => { setMenuFor(null); goToOrder(row.orderId) }}>
                                      Ver pedido
                                    </MenuItem>
                                  </div>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                        {installmentsFor === row.orderId && (
                          <tr className="bg-stone-50/60 dark:bg-stone-800/30">
                            <td colSpan={9} className="px-3 py-2">
                              <InstallmentList row={row} onReceive={id => openReceber(row, id)} />
                            </td>
                          </tr>
                        )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* ── Mobile: cards ── */}
              <div className="sm:hidden space-y-2.5">
                {visibleRows.map(row => {
                  const canReceive = row.balance > 0 && row.status !== 'cancelado'
                  return (
                    <div key={row.orderId} className="rounded-xl border border-border dark:border-border-dark p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-text-primary dark:text-stone-100 truncate">
                            {row.customerName || 'Sem cliente'}
                          </p>
                          <p className="text-[11px] font-mono text-text-muted">{row.orderNumber || '—'}<ProgressTag row={row} /></p>
                        </div>
                        <span className={clsx('inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold flex-shrink-0', BADGE_CLASS[row.status])}>
                          {STATUS_LABELS[row.status]}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div>
                          <p className="text-[9px] text-text-muted uppercase tracking-wide">Total</p>
                          <p className="text-xs text-text-secondary dark:text-stone-300">{formatCurrency(row.total)}</p>
                        </div>
                        <div>
                          <p className="text-[9px] text-text-muted uppercase tracking-wide">Recebido</p>
                          <p className="text-xs text-green-700 dark:text-green-400">{formatCurrency(row.received)}</p>
                        </div>
                        <div>
                          <p className="text-[9px] text-text-muted uppercase tracking-wide">Saldo</p>
                          <p className="text-xs font-bold text-text-primary dark:text-stone-100">{formatCurrency(row.balance)}</p>
                        </div>
                      </div>
                      <p className="text-[11px] text-text-muted">Vencimento: {fmtDue(row.dueDate, row.status)}</p>
                      {row.installments.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setInstallmentsFor(installmentsFor === row.orderId ? null : row.orderId)}
                          className="text-[11px] text-primary hover:underline"
                        >
                          {installmentsFor === row.orderId ? 'Ocultar parcelas' : 'Ver parcelas'}
                        </button>
                      )}
                      {installmentsFor === row.orderId && (
                        <InstallmentList row={row} onReceive={id => openReceber(row, id)} />
                      )}
                      <div className="flex gap-2 pt-1">
                        {canReceive && (
                          <button
                            onClick={() => openReceber(row)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold bg-primary text-white hover:bg-primary/90"
                          >
                            <CheckCircle2 size={14} /> Receber
                          </button>
                        )}
                        {canReceive && (
                          <button
                            onClick={() => setCobrancaFor(row)}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-medium border border-border dark:border-border-dark text-text-secondary dark:text-stone-300"
                          >
                            <Banknote size={14} />
                          </button>
                        )}
                        <button
                          onClick={() => setHistoryFor(row)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-medium border border-border dark:border-border-dark text-text-secondary dark:text-stone-300"
                        >
                          <History size={14} />
                        </button>
                        <button
                          onClick={() => goToOrder(row.orderId)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-medium border border-border dark:border-border-dark text-text-secondary dark:text-stone-300"
                        >
                          <ExternalLink size={14} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}

      {receberFor && companyId && (
        <ReceberModal
          receivable={receberFor}
          initialInstallmentId={receberInstallmentId}
          companyId={companyId}
          supabase={supabase}
          onClose={() => setReceberFor(null)}
        />
      )}
      {historyFor && companyId && (
        <RecebimentosHistoryModal
          receivable={historyFor}
          companyId={companyId}
          supabase={supabase}
          onClose={() => setHistoryFor(null)}
        />
      )}
      {cobrancaFor && (
        <GerarCobrancaModal
          receivable={cobrancaFor}
          onClose={() => setCobrancaFor(null)}
        />
      )}
    </div>
  )
}

function ProgressTag({ row }: { row: OrderReceivable }) {
  if (row.installments.length < 2) return null
  return (
    <span className="ml-1.5 font-sans text-[10px] text-text-muted">
      {row.installmentsPaid}/{row.installments.length} parcelas
    </span>
  )
}

function InstallmentList({ row, onReceive }: { row: OrderReceivable; onReceive: (installmentId: string) => void }) {
  return (
    <div className="space-y-1.5">
      {row.installments.map(i => {
        const done = i.status === 'recebido' || i.status === 'cancelado'
        return (
          <div key={i.id} className="flex items-center justify-between gap-2 rounded-lg border border-border dark:border-border-dark bg-white dark:bg-surface-dark px-3 py-1.5 text-xs">
            <span className="min-w-0">
              <span className="font-semibold text-text-primary dark:text-stone-100">{i.number}/{i.count}</span>
              <span className="text-text-muted"> · {format(new Date(i.dueDate + 'T00:00:00'), 'dd/MM/yyyy', { locale: ptBR })}</span>
            </span>
            <span className="flex items-center gap-2 flex-shrink-0">
              <span className="text-right">
                <span className="font-bold text-text-primary dark:text-stone-100">{formatCurrency(i.amount)}</span>
                {i.received > 0 && !done && (
                  <span className="block text-[10px] text-text-muted">saldo {formatCurrency(i.balance)}</span>
                )}
              </span>
              <span className={clsx('inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold', BADGE_CLASS[i.status])}>
                {i.status === 'vencido' ? 'Vencida' : i.status === 'recebido' ? 'Recebida' : STATUS_LABELS[i.status]}
              </span>
              {!done && row.status !== 'cancelado' && (
                <button
                  onClick={() => onReceive(i.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-primary text-white hover:bg-primary/90"
                >
                  <CheckCircle2 size={12} /> Receber
                </button>
              )}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function MenuItem({ icon, onClick, children }: { icon: React.ReactNode; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-text-secondary dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
    >
      {icon} {children}
    </button>
  )
}
