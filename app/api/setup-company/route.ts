import { NextResponse, NextRequest }  from 'next/server'
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { cookies }                  from 'next/headers'
import { supabaseAdmin }            from '@/lib/supabase/admin'
import { PLANS }                    from '@/lib/stripe/plans'
import {
  DEVICE_ID_COOKIE, getOrCreateDeviceId, hashIp, isTrialAbusive, recordTrialFingerprint,
} from '@/lib/trial/antiAbuse'

/**
 * POST /api/setup-company
 * Garante que o usuário autenticado tem uma empresa.
 * Usa supabaseAdmin (service role) para bypassar RLS.
 */
export async function POST(request: NextRequest) {
  try {
    // Pegar usuário pela sessão server-side
    const serverClient = createServerComponentClient({ cookies })
    const { data: { user }, error: userError } = await serverClient.auth.getUser()

    if (userError || !user) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
    }

    // Plano que o usuário escolheu testar no cadastro (seletor "Essencial
    // ou Pro" em app/(auth)/cadastro/page.tsx). Chamadas sem corpo (ex.:
    // fallback em hooks/useCompanyId.ts) ou com valor inválido caem no
    // default 'essencial' — nunca 'basic', que não é mais oferecido no
    // trial. Isso só decide QUAL nível de acesso o trial de 7 dias libera
    // (ver effectivePlan em middleware.ts e isPro/isEssencial em
    // useSubscription.ts); depois que o trial acaba, o usuário escolhe de
    // verdade na tela de assinatura.
    const body = await request.json().catch(() => ({} as any))
    const requestedPlan = body?.plan === 'pro' ? 'pro' : 'essencial'

    // device_id: cookie httpOnly de primeira parte usado para antiabuso de
    // trial (ver lib/trial/antiAbuse.ts) — precisa ser lido/gerado antes de
    // qualquer return, para ser sempre gravado na resposta.
    const cookieStore = await cookies()
    const { deviceId, isNew: isNewDevice } = getOrCreateDeviceId(cookieStore.get(DEVICE_ID_COOKIE)?.value)

    function withDeviceCookie(res: NextResponse) {
      if (isNewDevice) {
        res.cookies.set(DEVICE_ID_COOKIE, deviceId, {
          httpOnly: true, secure: true, sameSite: 'lax', path: '/',
          maxAge: 60 * 60 * 24 * 365,
        })
      }
      return res
    }

    // Verificar se já tem empresa (usando admin para evitar problemas de RLS).
    // Checagem só informativa para decidir o nome/trial abaixo — a garantia
    // real de "nunca duplicar" é a constraint UNIQUE(user_id) + upsert com
    // ignoreDuplicates mais abaixo, não este SELECT (que sozinho é um
    // check-then-insert sujeito a race condition entre requests concorrentes).
    const { data: existing } = await (supabaseAdmin as any).from('companies').select('id, name')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()

    if (existing?.id) {
      return withDeviceCookie(NextResponse.json({ companyId: existing.id, created: false }))
    }

    // Colaborador convidado (módulo Equipe, exclusivo Precy Pro): nunca cria
    // empresa nova para quem já é — ou está prestes a ser — membro de uma
    // empresa existente. Cobre tanto quem já aceitou o convite (status
    // 'active') quanto quem está se cadastrando pela primeira vez usando o
    // e-mail convidado, antes de clicar no link de convite.
    const { data: membership } = await (supabaseAdmin as any).from('company_members')
      .select('company_id, status')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .limit(1)
      .maybeSingle()

    if (membership?.company_id) {
      return withDeviceCookie(NextResponse.json({ companyId: membership.company_id, created: false }))
    }

    const normalizedEmail = (user.email ?? '').toLowerCase()
    if (normalizedEmail) {
      const { data: pendingInvite } = await (supabaseAdmin as any).from('company_members')
        .select('id')
        .eq('status', 'pending')
        .eq('email', normalizedEmail)
        .limit(1)
        .maybeSingle()

      if (pendingInvite?.id) {
        // Tem convite pendente esperando: não cria empresa própria agora —
        // o vínculo se completa quando a pessoa abrir o link do convite
        // (accept_team_invite), nunca automaticamente aqui.
        return withDeviceCookie(NextResponse.json({ companyId: null, created: false, pendingInvite: true }))
      }
    }

    // Buscar profile para pegar nome
    const { data: profile } = await (supabaseAdmin as any).from('profiles').select('name, email')
      .eq('id', user.id)
      .maybeSingle()

    // Criar empresa com admin (bypassa RLS)
    const companyName =
      (user.user_metadata?.company_name as string) ||
      (profile?.name as string) ||
      user.email?.split('@')[0] ||
      'Meu Negócio'

    // Antiabuso: mesmo device_id ou IP já usado para um trial recente ->
    // não ganha o bônus de 7 dias PRO de novo (evita o vetor "trocar só o
    // e-mail" para trial infinito). A conta é criada normalmente de
    // qualquer forma — só o bônus de trial é negado, nunca o acesso ao
    // produto em si.
    const forwardedFor = request.headers.get('x-forwarded-for')
    const ip = forwardedFor?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown'
    const ipHash = hashIp(ip)
    const abusive = await isTrialAbusive(deviceId, ipHash)

    // Duração do trial é fixa em 7 dias pra qualquer plano escolhido —
    // PLANS.essencial/basic.trialDays valem 7, PLANS.pro.trialDays é 0
    // porque esse campo nunca foi pensado pra ser lido por plano aqui
    // (é usado em app/api/stripe/checkout/route.ts pra outra coisa).
    const TRIAL_DAYS = PLANS.essencial.trialDays
    const trialEnd = abusive
      ? new Date().toISOString() // trial já "usado" — sem bônus, acesso cai no plano escolhido sem nível de trial
      : new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString()

    // Upsert com ignoreDuplicates: a garantia de "nunca duplicar" vem da
    // constraint UNIQUE(user_id) no banco, não deste código — se duas
    // requests concorrentes chegarem aqui ao mesmo tempo (dois componentes
    // chamando useCompanyId, duas abas, etc.), o Postgres deixa só uma
    // inserir de fato e a outra vira no-op, nunca duas linhas. Por isso o
    // upsert não retorna a linha quando ignora — sempre buscamos de novo.
    const { error: upsertError } = await (supabaseAdmin as any).from('companies').upsert(
      {
        user_id:              user.id,
        name:                 companyName,
        email:                user.email ?? '',
        work_hours_per_month: 160,
        fixed_costs:          0,
        currency:             'BRL',
        timezone:             'America/Sao_Paulo',
        current_plan:         requestedPlan,
        subscription_status:  'trialing',
        trial_end:            trialEnd,
      },
      { onConflict: 'user_id', ignoreDuplicates: true }
    )

    if (upsertError) {
      console.error('[setup-company] create error:', upsertError)
      return NextResponse.json({ error: upsertError.message }, { status: 500 })
    }

    const { data: company, error: fetchError } = await (supabaseAdmin as any).from('companies')
      .select('id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .limit(1)
      .single()

    if (fetchError || !company) {
      console.error('[setup-company] post-upsert fetch error:', fetchError)
      return NextResponse.json({ error: 'Erro ao localizar empresa após criação' }, { status: 500 })
    }

    await recordTrialFingerprint({
      deviceId, ipHash, companyId: company.id, userId: user.id, granted: !abusive,
    })

    return withDeviceCookie(NextResponse.json({ companyId: company.id, created: true }))
  } catch (err) {
    console.error('[setup-company] unexpected error:', err)
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 })
  }
}
