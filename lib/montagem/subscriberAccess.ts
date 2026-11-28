import { createClient } from '@/lib/supabase/server'

/**
 * Só quem tem o plano PRO ativo (pago ou ainda em trial) usa o /montagem
 * de graça — Basic e Essencial continuam precisando comprar o acesso
 * avulso (ver app/montagem/comprar). Mesma fórmula de "é PRO de verdade
 * ou PRO só por estar em trial" do hook useSubscription
 * (hooks/useSubscription.ts: isPro), só que resolvida no servidor (aqui
 * não há React Query/sessão de cliente).
 */
export async function hasFreeMontagemAccess(): Promise<boolean> {
  const supabase = createClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return false

  const { data } = await (supabase.from('companies') as any)
    .select('current_plan, subscription_status, trial_end, role')
    .eq('user_id', session.user.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  if (!data) return false
  if (data.role === 'developer') return true

  const plan   = data.current_plan ?? 'basic'
  const status = data.subscription_status ?? 'trialing'
  const trialActive = status === 'trialing' && !!data.trial_end && new Date() < new Date(data.trial_end)

  // Empresas antigas (criadas antes do seletor de plano no cadastro)
  // ficaram com current_plan='basic' e, nessas, o trial continua
  // liberando PRO completo — mesmo critério de useSubscription.ts.
  return (plan === 'pro' && status === 'active') || (trialActive && (plan === 'pro' || plan === 'basic'))
}
