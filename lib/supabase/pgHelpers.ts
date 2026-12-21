import { supabaseAdmin } from './admin'

/**
 * Resolve o companyId do usuário autenticado usando o cliente Supabase com
 * service_role — sem conexão direta ao Postgres, então não depende de senha
 * de banco. Mantém o nome do arquivo/função para não quebrar os imports
 * existentes.
 *
 * Espelha a função SQL get_user_company_id() usada nas policies de RLS:
 * primeiro tenta o usuário como dono (companies.user_id), e só então cai
 * para membro de equipe ativo (company_members) com acesso PRO — do
 * contrário um colaborador convidado (não-dono) recebe "Empresa não
 * encontrada" em qualquer rota que use este helper, mesmo com os dados da
 * empresa carregando normalmente nas leituras feitas via RLS no cliente.
 */
export async function resolveCompanyIdForUser(userId: string): Promise<string | null> {
  const { data: owned, error: ownedError } = await (supabaseAdmin as any)
    .from('companies')
    .select('id')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  if (ownedError) throw new Error(ownedError.message)
  if (owned?.id) return owned.id

  console.error('[resolveCompanyIdForUser] sem companies.user_id para', userId)

  const { data: membership, error: membershipError } = await (supabaseAdmin as any)
    .from('company_members')
    .select('company_id')
    .eq('user_id', userId)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle()

  if (membershipError) throw new Error(membershipError.message)
  if (!membership?.company_id) {
    console.error('[resolveCompanyIdForUser] sem company_members ativo para', userId)
    return null
  }

  const { data: hasProAccess, error: proAccessError } = await (supabaseAdmin as any)
    .rpc('company_has_pro_access', { p_company_id: membership.company_id })

  if (proAccessError) throw new Error(proAccessError.message)
  return hasProAccess ? membership.company_id : null
}
