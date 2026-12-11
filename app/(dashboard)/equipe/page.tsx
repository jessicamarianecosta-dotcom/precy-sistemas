'use client'

import { useState } from 'react'
import { Header } from '@/components/layout/Header'
import { clsx } from 'clsx'
import { Users, ShieldCheck, History } from 'lucide-react'
import { useTeamPermissions } from '@/hooks/useTeamPermissions'
import { ColaboradoresTab } from '@/components/equipe/ColaboradoresTab'
import { PermissoesTab } from '@/components/equipe/PermissoesTab'
import { HistoricoTab } from '@/components/equipe/HistoricoTab'

type Tab = 'colaboradores' | 'permissoes' | 'historico'

const TABS: { id: Tab; label: string; icon: React.ElementType }[] = [
  { id: 'colaboradores', label: 'Colaboradores',          icon: Users       },
  { id: 'permissoes',    label: 'Permissões',             icon: ShieldCheck },
  { id: 'historico',     label: 'Histórico de atividades', icon: History    },
]

export default function EquipePage() {
  const [tab, setTab] = useState<Tab>('colaboradores')
  const { isPro, isOwner, can, loading } = useTeamPermissions()

  if (loading) {
    return (
      <div className="p-4 lg:p-6 max-w-5xl mx-auto space-y-5">
        <Header title="Equipe" subtitle="Colaboradores, permissões e histórico" />
        <div className="card animate-pulse h-48" />
      </div>
    )
  }

  if (!isPro) {
    return (
      <div className="p-4 lg:p-6 max-w-5xl mx-auto space-y-5">
        <Header title="Equipe" subtitle="Colaboradores, permissões e histórico" />
        <div className="card text-center py-12">
          <ShieldCheck className="w-12 h-12 text-primary mx-auto mb-3" />
          <h2 className="text-lg font-bold text-text-primary dark:text-stone-100 mb-1">Exclusivo do Precy Pro</h2>
          <p className="text-sm text-text-secondary dark:text-stone-400 max-w-sm mx-auto">
            O módulo Equipe — convites, perfis, permissões e histórico de atividades —
            está disponível apenas para empresas no plano Precy Pro.
          </p>
        </div>
      </div>
    )
  }

  const canViewEquipe = isOwner || can('equipe', 'view')
  if (!canViewEquipe) {
    return (
      <div className="p-4 lg:p-6 max-w-5xl mx-auto space-y-5">
        <Header title="Equipe" subtitle="Colaboradores, permissões e histórico" />
        <div className="card text-center py-12">
          <p className="text-sm text-text-secondary dark:text-stone-400">Você não tem permissão para acessar este módulo.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="p-4 lg:p-6 max-w-5xl mx-auto space-y-5">
      <Header title="Equipe" subtitle="Colaboradores, permissões e histórico de atividades" />

      <div className="flex gap-1.5 overflow-x-auto no-scrollbar border-b border-border dark:border-border-dark pb-px">
        {TABS.map(t => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={clsx(
                'flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-medium whitespace-nowrap rounded-t-lg transition-colors border-b-2 -mb-px',
                active ? 'text-primary border-primary' : 'text-text-secondary dark:text-stone-400 border-transparent hover:text-primary'
              )}
            >
              <Icon size={15} />
              {t.label}
            </button>
          )
        })}
      </div>

      {tab === 'colaboradores' && <ColaboradoresTab isOwner={isOwner} />}
      {tab === 'permissoes'    && <PermissoesTab    isOwner={isOwner} />}
      {tab === 'historico'     && <HistoricoTab />}
    </div>
  )
}
