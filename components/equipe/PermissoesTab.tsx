'use client'

import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/Toaster'
import { Plus, Trash2, Save, Loader2 } from 'lucide-react'
import { clsx } from 'clsx'
import {
  TEAM_MODULES, TEAM_MODULE_LABELS, TEAM_SCOPES, TEAM_SCOPE_LABELS,
  type TeamModule, type TeamScope, type RolePermission,
} from '@/lib/team/constants'

interface Role {
  id: string
  name: string
  is_owner: boolean
  is_system: boolean
  permissions: RolePermission[]
}

async function fetchJson(url: string) {
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? 'Erro')
  return body
}

export function PermissoesTab({ isOwner }: { isOwner: boolean }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Record<TeamModule, RolePermission> | null>(null)
  const [newRoleName, setNewRoleName] = useState('')
  const [showNewRole, setShowNewRole] = useState(false)

  const { data, isLoading } = useQuery({ queryKey: ['equipe-roles'], queryFn: () => fetchJson('/api/equipe/roles') })
  const roles: Role[] = data?.roles ?? []
  const selected = roles.find(r => r.id === selectedId) ?? roles.find(r => !r.is_owner) ?? roles[0]

  useEffect(() => {
    if (!selected) return
    setSelectedId(selected.id)
    const map = {} as Record<TeamModule, RolePermission>
    for (const m of TEAM_MODULES) {
      const found = selected.permissions.find(p => p.module === m)
      map[m] = found ?? { module: m, can_view: false, can_create: false, can_edit: false, can_delete: false, scope: 'all' }
    }
    setDraft(map)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id])

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!selected || !draft) return
      const res = await fetch(`/api/equipe/roles/${selected.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissions: Object.values(draft) }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Erro')
    },
    onSuccess: () => { toast('success', 'Permissões salvas'); qc.invalidateQueries({ queryKey: ['equipe-roles'] }) },
    onError: (err: Error) => toast('error', err.message),
  })

  const createRoleMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/equipe/roles', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: newRoleName }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error ?? 'Erro')
      return body
    },
    onSuccess: (body) => {
      toast('success', 'Perfil criado'); setNewRoleName(''); setShowNewRole(false)
      qc.invalidateQueries({ queryKey: ['equipe-roles'] })
      setSelectedId(body.roleId)
    },
    onError: (err: Error) => toast('error', err.message),
  })

  const deleteRoleMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/equipe/roles/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Erro')
    },
    onSuccess: () => { toast('success', 'Perfil removido'); setSelectedId(null); qc.invalidateQueries({ queryKey: ['equipe-roles'] }) },
    onError: (err: Error) => toast('error', err.message),
  })

  if (isLoading || !draft) return <div className="card animate-pulse h-56" />

  const readOnly = !isOwner || !!selected?.is_owner

  function setField(m: TeamModule, field: keyof RolePermission, value: any) {
    setDraft(prev => prev ? { ...prev, [m]: { ...prev[m], [field]: value } } : prev)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
        {roles.map(r => (
          <button
            key={r.id}
            onClick={() => setSelectedId(r.id)}
            className={clsx(
              'px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap border',
              selectedId === r.id || (!selectedId && r.id === selected?.id)
                ? 'bg-primary text-white border-primary'
                : 'text-text-secondary dark:text-stone-400 border-border dark:border-border-dark hover:border-primary'
            )}
          >
            {r.name}
          </button>
        ))}
        {isOwner && (
          <button onClick={() => setShowNewRole(true)} className="px-3 py-1.5 rounded-full text-xs font-medium border border-dashed border-border dark:border-border-dark text-text-muted flex items-center gap-1">
            <Plus size={12} /> Novo perfil
          </button>
        )}
      </div>

      {showNewRole && (
        <div className="card flex items-center gap-2">
          <input className="input flex-1" placeholder="Nome do novo perfil" value={newRoleName} onChange={e => setNewRoleName(e.target.value)} />
          <button className="btn-primary text-sm" disabled={!newRoleName.trim() || createRoleMutation.isPending} onClick={() => createRoleMutation.mutate()}>Criar</button>
          <button className="btn-secondary text-sm" onClick={() => setShowNewRole(false)}>Cancelar</button>
        </div>
      )}

      {selected?.is_owner && (
        <p className="text-xs text-text-muted dark:text-stone-500">
          O perfil Proprietário sempre tem acesso administrativo integral e não pode ser editado.
        </p>
      )}

      <div className="card p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead className="bg-primary-50/50 dark:bg-white/5 text-left text-xs uppercase tracking-wide text-text-muted dark:text-stone-500">
            <tr>
              <th className="px-3 py-3">Módulo</th>
              <th className="px-3 py-3 text-center">Visualizar</th>
              <th className="px-3 py-3 text-center">Cadastrar</th>
              <th className="px-3 py-3 text-center">Editar</th>
              <th className="px-3 py-3 text-center">Excluir</th>
              <th className="px-3 py-3">Escopo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border dark:divide-border-dark">
            {TEAM_MODULES.map(m => (
              <tr key={m}>
                <td className="px-3 py-2 font-medium text-text-primary dark:text-stone-100">{TEAM_MODULE_LABELS[m]}</td>
                {(['can_view', 'can_create', 'can_edit', 'can_delete'] as const).map(field => (
                  <td key={field} className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      disabled={readOnly}
                      checked={draft[m][field]}
                      onChange={e => setField(m, field, e.target.checked)}
                      className="w-4 h-4 accent-primary"
                    />
                  </td>
                ))}
                <td className="px-3 py-2">
                  <select
                    className="input text-xs py-1 px-2 w-auto"
                    disabled={readOnly}
                    value={draft[m].scope}
                    onChange={e => setField(m, 'scope', e.target.value as TeamScope)}
                  >
                    {TEAM_SCOPES.map(s => <option key={s} value={s}>{TEAM_SCOPE_LABELS[s]}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!readOnly && (
        <div className="flex items-center justify-between">
          <button
            className="btn-primary flex items-center gap-1.5 text-sm"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            Salvar permissões
          </button>
          {selected && !selected.is_system && (
            <button
              className="text-xs text-error hover:underline flex items-center gap-1"
              onClick={() => { if (confirm(`Remover o perfil "${selected.name}"?`)) deleteRoleMutation.mutate(selected.id) }}
            >
              <Trash2 size={13} /> Remover perfil
            </button>
          )}
        </div>
      )}
    </div>
  )
}
