import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveCompanyIdForUser } from '@/lib/supabase/pgHelpers'

export type TeamContextError = 'not_authenticated' | 'no_company' | 'not_pro' | 'not_owner' | 'not_member'

export interface TeamContext {
  userId:    string
  email:     string
  companyId: string
  isOwner:   boolean
  isPro:     boolean
}

/** Usuário autenticado pela sessão (cookies) desta request. */
export async function getAuthedUser() {
  const serverClient = createServerComponentClient({ cookies })
  const { data: { user } } = await serverClient.auth.getUser()
  return user
}

/**
 * Contexto completo do chamador para as rotas de Equipe: quem é, de qual
 * empresa, se é o proprietário e se a empresa tem Precy Pro — nunca confia
 * só no frontend, tudo reconferido aqui com supabaseAdmin (service role).
 */
export async function requireTeamContext(): Promise<TeamContext | { error: TeamContextError }> {
  const user = await getAuthedUser()
  if (!user) return { error: 'not_authenticated' }

  const companyId = await resolveCompanyIdForUser(user.id)
  if (!companyId) return { error: 'no_company' }

  const { data: company } = await (supabaseAdmin as any).from('companies')
    .select('user_id, role')
    .eq('id', companyId)
    .maybeSingle()

  const isOwner = company?.user_id === user.id || company?.role === 'developer'

  const { data: isPro } = await (supabaseAdmin as any)
    .rpc('company_has_pro_access', { p_company_id: companyId })

  return { userId: user.id, email: user.email ?? '', companyId, isOwner, isPro: !!isPro }
}

/** Para as rotas de gestão de Equipe (convites, membros, perfis): exige
 *  Precy Pro ativo E que o chamador seja o proprietário da empresa. */
export async function requireOwnerPro(): Promise<TeamContext | { error: TeamContextError }> {
  const ctx = await requireTeamContext()
  if ('error' in ctx) return ctx
  if (!ctx.isPro) return { error: 'not_pro' }
  if (!ctx.isOwner) return { error: 'not_owner' }
  return ctx
}

export function errorStatus(error: TeamContextError): number {
  switch (error) {
    case 'not_authenticated': return 401
    case 'no_company':        return 404
    case 'not_pro':           return 403
    case 'not_owner':         return 403
    case 'not_member':        return 403
    default:                  return 400
  }
}

export const errorMessages: Record<TeamContextError, string> = {
  not_authenticated: 'Não autenticado',
  no_company:        'Empresa não encontrada para este usuário',
  not_pro:           'O módulo Equipe é exclusivo do plano Precy Pro',
  not_owner:         'Apenas o proprietário da empresa pode fazer isso',
  not_member:        'Você não é membro desta empresa',
}
