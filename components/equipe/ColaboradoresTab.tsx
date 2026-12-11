'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/Toaster'
import { Plus, X, Loader2, Mail, Crown, Power, Trash2, Copy } from 'lucide-react'
import { clsx } from 'clsx'
import { MEMBER_STATUS_LABELS } from '@/lib/team/constants'

interface Member {
  id: string
  isOwner: boolean
  status: string
  email: string
  name: string | null
  role: { id: string | null; name: string | null }
  invited_at?: string | null
  accepted_at?: string | null
}

interface RoleOption { id: string; name: string; is_owner: boolean }

async function fetchJson(url: string) {
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? 'Erro')
  return body
}

export function ColaboradoresTab({ isOwner }: { isOwner: boolean }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [showInvite, setShowInvite] = useState(false)
  const [email, setEmail] = useState('')
  const [name, setName]   = useState('')
  const [roleId, setRoleId] = useState('')
  const [lastInviteLink, setLastInviteLink] = useState<string | null>(null)

  const { data: membersData, isLoading } = useQuery({
    queryKey: ['equipe-membros'],
    queryFn: () => fetchJson('/api/equipe/membros'),
  })
  const { data: rolesData } = useQuery({
    queryKey: ['equipe-roles'],
    queryFn: () => fetchJson('/api/equipe/roles'),
    enabled: isOwner,
  })
  const { data: invitesData } = useQuery({
    queryKey: ['equipe-convites'],
    queryFn: () => fetchJson('/api/equipe/convites'),
    enabled: isOwner,
  })

  const members: Member[] = membersData?.members ?? []
  const roles: RoleOption[] = (rolesData?.roles ?? []).filter((r: RoleOption) => !r.is_owner)
  const pendingInvites = (invitesData?.invites ?? []).filter((i: any) => i.status === 'pending')

  const inviteMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/equipe/convites', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, name, role_id: roleId }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error ?? 'Erro ao convidar')
      return body
    },
    onSuccess: (body) => {
      toast('success', body.emailSent ? 'Convite enviado por e-mail!' : 'Convite criado — copie o link abaixo para enviar manualmente.')
      setLastInviteLink(body.inviteLink)
      setEmail(''); setName(''); setRoleId('')
      qc.invalidateQueries({ queryKey: ['equipe-convites'] })
      qc.invalidateQueries({ queryKey: ['equipe-membros'] })
    },
    onError: (err: Error) => toast('error', err.message),
  })

  const revokeMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/equipe/convites/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Erro')
    },
    onSuccess: () => {
      toast('success', 'Convite revogado')
      qc.invalidateQueries({ queryKey: ['equipe-convites'] })
      qc.invalidateQueries({ queryKey: ['equipe-membros'] })
    },
    onError: (err: Error) => toast('error', err.message),
  })

  const statusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const res = await fetch(`/api/equipe/membros/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Erro')
    },
    onSuccess: () => { toast('success', 'Atualizado'); qc.invalidateQueries({ queryKey: ['equipe-membros'] }) },
    onError: (err: Error) => toast('error', err.message),
  })

  const roleMutation = useMutation({
    mutationFn: async ({ id, role_id }: { id: string; role_id: string }) => {
      const res = await fetch(`/api/equipe/membros/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role_id }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Erro')
    },
    onSuccess: () => { toast('success', 'Perfil atualizado'); qc.invalidateQueries({ queryKey: ['equipe-membros'] }) },
    onError: (err: Error) => toast('error', err.message),
  })

  const removeMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/equipe/membros/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Erro')
    },
    onSuccess: () => { toast('success', 'Colaborador removido'); qc.invalidateQueries({ queryKey: ['equipe-membros'] }) },
    onError: (err: Error) => toast('error', err.message),
  })

  if (isLoading) return <div className="card animate-pulse h-40" />

  return (
    <div className="space-y-5">
      {isOwner && (
        <div className="flex justify-end">
          <button className="btn-primary flex items-center gap-1.5 text-sm" onClick={() => setShowInvite(true)}>
            <Plus size={16} /> Convidar colaborador
          </button>
        </div>
      )}

      <div className="card p-0 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-primary-50/50 dark:bg-white/5 text-left text-xs uppercase tracking-wide text-text-muted dark:text-stone-500">
            <tr>
              <th className="px-4 py-3">Nome</th>
              <th className="px-4 py-3">E-mail</th>
              <th className="px-4 py-3">Perfil</th>
              <th className="px-4 py-3">Status</th>
              {isOwner && <th className="px-4 py-3 text-right">Ações</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border dark:divide-border-dark">
            {members.map(m => (
              <tr key={m.id}>
                <td className="px-4 py-3 font-medium text-text-primary dark:text-stone-100 flex items-center gap-1.5">
                  {m.isOwner && <Crown size={13} className="text-primary" />}
                  {m.name || '—'}
                </td>
                <td className="px-4 py-3 text-text-secondary dark:text-stone-400">{m.email}</td>
                <td className="px-4 py-3">
                  {isOwner && !m.isOwner ? (
                    <select
                      className="input text-xs py-1 px-2 w-auto"
                      value={m.role.id ?? ''}
                      onChange={e => roleMutation.mutate({ id: m.id, role_id: e.target.value })}
                    >
                      {roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  ) : (m.role.name ?? '—')}
                </td>
                <td className="px-4 py-3">
                  <span className={clsx('badge text-[11px]',
                    m.status === 'active' ? 'badge-success' : m.status === 'disabled' ? 'badge-error' : 'badge-primary')}>
                    {MEMBER_STATUS_LABELS[m.status] ?? m.status}
                  </span>
                </td>
                {isOwner && (
                  <td className="px-4 py-3 text-right">
                    {!m.isOwner && (
                      <div className="flex items-center gap-2 justify-end">
                        <button
                          title={m.status === 'active' ? 'Desativar' : 'Ativar'}
                          className="text-text-muted hover:text-primary"
                          onClick={() => statusMutation.mutate({ id: m.id, status: m.status === 'active' ? 'disabled' : 'active' })}
                        >
                          <Power size={15} />
                        </button>
                        <button
                          title="Remover"
                          className="text-text-muted hover:text-error"
                          onClick={() => { if (confirm(`Remover ${m.name || m.email} da equipe?`)) removeMutation.mutate(m.id) }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {isOwner && pendingInvites.length > 0 && (
        <div className="card">
          <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100 mb-3">Convites pendentes</h3>
          <div className="space-y-2">
            {pendingInvites.map((inv: any) => (
              <div key={inv.id} className="flex items-center justify-between text-sm py-2 border-b border-border dark:border-border-dark last:border-0">
                <div className="flex items-center gap-2 text-text-secondary dark:text-stone-400">
                  <Mail size={14} />
                  {inv.email} <span className="text-text-muted">· {inv.company_roles?.name}</span>
                </div>
                <button className="text-xs text-error hover:underline" onClick={() => revokeMutation.mutate(inv.id)}>Revogar</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {showInvite && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setShowInvite(false)}>
          <div className="card w-full max-w-sm" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-text-primary dark:text-stone-100">Convidar colaborador</h3>
              <button onClick={() => setShowInvite(false)}><X size={18} /></button>
            </div>
            <div className="space-y-3">
              <input className="input" placeholder="Nome (opcional)" value={name} onChange={e => setName(e.target.value)} />
              <input className="input" placeholder="E-mail" type="email" value={email} onChange={e => setEmail(e.target.value)} />
              <select className="input" value={roleId} onChange={e => setRoleId(e.target.value)}>
                <option value="">Selecione o perfil</option>
                {roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <button
                className="btn-primary w-full flex items-center justify-center gap-2"
                disabled={inviteMutation.isPending || !email || !roleId}
                onClick={() => inviteMutation.mutate()}
              >
                {inviteMutation.isPending ? <Loader2 size={16} className="animate-spin" /> : <Mail size={16} />}
                Enviar convite
              </button>
              {lastInviteLink && (
                <div className="text-xs bg-primary-50 dark:bg-white/5 rounded-lg p-2 flex items-center justify-between gap-2">
                  <span className="truncate">{lastInviteLink}</span>
                  <button onClick={() => { navigator.clipboard.writeText(lastInviteLink); toast('success', 'Link copiado') }}>
                    <Copy size={14} />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
