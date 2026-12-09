'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useCompanyId } from '@/hooks/useCompanyId'

export type ArtApprovalNotificationType = 'aprovada' | 'alteracao_solicitada'

export interface ArtApprovalNotification {
  id:               string
  title:            string
  message:          string
  notificationType: ArtApprovalNotificationType
  readAt:           string | null
  createdAt:        string
  orderId:          string | null
  orderNumber:      string | null
  customerName:     string | null
}

/**
 * Sino global de respostas de aprovação digital de arte (cliente aprovou
 * ou pediu alteração). Ao contrário de useFinancialAlerts (calculado na
 * hora, sem estado de lido), isto é uma caixa de entrada de verdade —
 * fica piscando até ela marcar como lida, mesmo que ela entre em outro
 * módulo do Precy+ sem abrir o pedido.
 *
 * Usado por: sino de notificações (Header).
 */
export function useArtApprovalNotifications() {
  const { companyId } = useCompanyId()
  const queryClient = useQueryClient()
  const queryKey = ['art-approval-notifications', companyId]

  const query = useQuery<ArtApprovalNotification[]>({
    queryKey,
    enabled: !!companyId,
    staleTime: 20_000,
    refetchInterval: 45_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const res = await fetch('/api/pedidos/aprovacao-arte/notificacoes')
      if (!res.ok) return []
      const { notifications } = await res.json()
      return notifications ?? []
    },
  })

  const markAsRead = useMutation({
    mutationFn: async (id: string) => {
      await fetch('/api/pedidos/aprovacao-arte/notificacoes', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [id] }),
      })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  })

  const markAllAsRead = useMutation({
    mutationFn: async () => {
      await fetch('/api/pedidos/aprovacao-arte/notificacoes', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: true }),
      })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  })

  const data = query.data ?? []
  const unread = data.filter(n => !n.readAt)

  return {
    notifications: data,
    unreadNotifications: unread,
    unreadCount: unread.length,
    isLoading: query.isLoading,
    markAsRead: (id: string) => markAsRead.mutate(id),
    markAllAsRead: () => markAllAsRead.mutate(),
  }
}
