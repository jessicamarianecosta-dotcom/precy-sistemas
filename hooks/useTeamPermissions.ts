'use client'

import { useQuery } from '@tanstack/react-query'
import { useCompanyId } from '@/hooks/useCompanyId'
import type { TeamModule, TeamAction } from '@/lib/team/constants'

interface MePermission {
  module: TeamModule
  can_view: boolean
  can_create: boolean
  can_edit: boolean
  can_delete: boolean
  scope: 'own' | 'assigned' | 'all'
}

interface MeResponse {
  isOwner: boolean
  isPro: boolean
  companyId: string
  roleName: string
  permissions: MePermission[]
}

/**
 * Permissões efetivas do usuário logado nesta empresa. Uso puramente de
 * UI (mostrar/esconder botões) — a segurança de verdade está nas políticas
 * RLS (ver migration 122_team_module.sql), nunca só aqui.
 */
export function useTeamPermissions() {
  const { companyId, loading: companyLoading } = useCompanyId()

  const { data, isLoading } = useQuery<MeResponse>({
    queryKey: ['team-me', companyId],
    enabled: !!companyId,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const res = await fetch('/api/equipe/me')
      if (!res.ok) throw new Error('Falha ao carregar permissões')
      return res.json()
    },
  })

  function can(module: TeamModule, action: TeamAction): boolean {
    if (!data) return true // enquanto carrega, não esconde nada de repente
    if (data.isOwner) return true
    const perm = data.permissions.find(p => p.module === module)
    if (!perm) return false
    switch (action) {
      case 'view':   return perm.can_view
      case 'create': return perm.can_create
      case 'edit':   return perm.can_edit
      case 'delete': return perm.can_delete
    }
  }

  return {
    loading: companyLoading || isLoading,
    isOwner: data?.isOwner ?? true,
    isPro: data?.isPro ?? false,
    roleName: data?.roleName ?? 'Proprietário',
    permissions: data?.permissions ?? [],
    can,
  }
}
