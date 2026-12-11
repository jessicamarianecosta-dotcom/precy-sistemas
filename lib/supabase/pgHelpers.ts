import { supabaseAdmin } from './admin'

/**
 * Resolve o companyId do usuário autenticado usando o cliente Supabase com
 * service_role — sem conexão direta ao Postgres, então não depende de senha
 * de banco. Mantém o nome do arquivo/função para não quebrar os imports
 * existentes.
 *
 * Ordem de resolução (espelha public.get_user_company_id() no banco):
 *   1. Dono de empresa própria (companies.user_id) — sempre prioridade.
 *   2. Colaborador ativo (company_members.status='active') de uma empresa
 *      que tenha Precy Pro — módulo Equipe é exclusivo do Pro, então um
 *      colaborador de empresa que deixou de ser Pro nunca resolve aqui.
 */
export async function resolveCompanyIdForUser(userId: string): Promise<string | null> {
  const { data, error } = await (supabaseAdmin as any)
    .from('companies')
    .select('id')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle()

  if (error) throw new Error(error.message)
  if (data?.id) return data.id

  const { data: member, error: memberError } = await (supabaseAdmin as any)
    .from('company_members')
    .select('company_id')
    .eq('user_id', userId)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle()

  if (memberError) throw new Error(memberError.message)
  if (!member?.company_id) return null

  const { data: hasPro } = await (supabaseAdmin as any)
    .rpc('company_has_pro_access', { p_company_id: member.company_id })

  return hasPro ? member.company_id : null
}
