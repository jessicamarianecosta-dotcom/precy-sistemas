'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search, ChevronDown, ChevronUp } from 'lucide-react'
import { TEAM_MODULES, TEAM_MODULE_LABELS } from '@/lib/team/constants'
import { diffFields } from '@/lib/team/diff'
import { formatCurrency } from '@/lib/utils/format'

interface ActivityEvent {
  id: string
  user_id: string | null
  user_name: string | null
  module: string
  action: string
  record_id: string | null
  record_label: string | null
  old_value: Record<string, any> | null
  new_value: Record<string, any> | null
  created_at: string
}

const ACTION_LABELS: Record<string, string> = {
  insert: 'Cadastrou', update: 'Editou', delete: 'Excluiu',
  login: 'Login', logout: 'Logout',
}

const DIFF_FIELD_LABELS: Record<string, string> = {
  final_price: 'Preço', price: 'Preço', status: 'Status', quantity: 'Quantidade',
  minimum_quantity: 'Estoque mínimo', name: 'Nome', total: 'Total', role_id: 'Perfil',
}

function fmtValue(v: any): string {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : formatCurrency(v)
  return String(v)
}

export function HistoricoTab() {
  const [moduleFilter, setModuleFilter] = useState('')
  const [actionFilter, setActionFilter] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [expanded, setExpanded] = useState<string | null>(null)

  const params = new URLSearchParams()
  if (moduleFilter) params.set('module', moduleFilter)
  if (actionFilter) params.set('action', actionFilter)
  if (from) params.set('from', new Date(from).toISOString())
  if (to)   params.set('to', new Date(to).toISOString())
  if (q)    params.set('q', q)
  params.set('page', String(page))

  const { data, isLoading } = useQuery({
    queryKey: ['equipe-atividades', params.toString()],
    queryFn: async () => {
      const res = await fetch(`/api/equipe/atividades?${params.toString()}`)
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Erro')
      return res.json()
    },
  })

  const events: ActivityEvent[] = data?.events ?? []
  const total = data?.total ?? 0

  return (
    <div className="space-y-4">
      <div className="card grid grid-cols-2 sm:grid-cols-5 gap-2">
        <select className="input text-xs" value={moduleFilter} onChange={e => { setModuleFilter(e.target.value); setPage(1) }}>
          <option value="">Todos os módulos</option>
          {TEAM_MODULES.map(m => <option key={m} value={m}>{TEAM_MODULE_LABELS[m]}</option>)}
        </select>
        <select className="input text-xs" value={actionFilter} onChange={e => { setActionFilter(e.target.value); setPage(1) }}>
          <option value="">Toda ação</option>
          <option value="insert">Cadastros</option>
          <option value="update">Edições</option>
          <option value="delete">Exclusões</option>
        </select>
        <input type="date" className="input text-xs" value={from} onChange={e => { setFrom(e.target.value); setPage(1) }} />
        <input type="date" className="input text-xs" value={to} onChange={e => { setTo(e.target.value); setPage(1) }} />
        <div className="relative col-span-2 sm:col-span-1">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <input className="input text-xs pl-7" placeholder="Buscar..." value={q} onChange={e => { setQ(e.target.value); setPage(1) }} />
        </div>
      </div>

      {isLoading ? (
        <div className="card animate-pulse h-56" />
      ) : events.length === 0 ? (
        <div className="card text-center py-10 text-sm text-text-secondary dark:text-stone-400">Nenhuma atividade encontrada.</div>
      ) : (
        <div className="card p-0 divide-y divide-border dark:divide-border-dark">
          {events.map(ev => {
            const diffs = diffFields(ev.old_value, ev.new_value)
            const isOpen = expanded === ev.id
            return (
              <div key={ev.id} className="px-4 py-3">
                <button className="w-full flex items-center justify-between text-left" onClick={() => setExpanded(isOpen ? null : ev.id)}>
                  <div className="text-sm">
                    <span className="font-medium text-text-primary dark:text-stone-100">{ev.user_name || 'Alguém'}</span>{' '}
                    <span className="text-text-secondary dark:text-stone-400">
                      {(ACTION_LABELS[ev.action] ?? ev.action).toLowerCase()} {(TEAM_MODULE_LABELS as Record<string, string>)[ev.module] ?? ev.module}
                      {ev.record_label ? ` — ${ev.record_label}` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-text-muted flex-shrink-0 ml-2">
                    {new Date(ev.created_at).toLocaleString('pt-BR')}
                    {diffs.length > 0 && (isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />)}
                  </div>
                </button>
                {isOpen && diffs.length > 0 && (
                  <div className="mt-2 ml-1 space-y-1 text-xs text-text-secondary dark:text-stone-400">
                    {diffs.map(d => (
                      <div key={d.field}>
                        <span className="font-medium">{DIFF_FIELD_LABELS[d.field] ?? d.field}:</span>{' '}
                        <span className="line-through opacity-60">{fmtValue(d.before)}</span>{' → '}
                        <span className="text-text-primary dark:text-stone-100">{fmtValue(d.after)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {total > 50 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <button className="btn-secondary text-xs" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</button>
          <span className="text-text-muted text-xs">Página {page} de {Math.ceil(total / 50)}</span>
          <button className="btn-secondary text-xs" disabled={page >= Math.ceil(total / 50)} onClick={() => setPage(p => p + 1)}>Próxima</button>
        </div>
      )}
    </div>
  )
}
