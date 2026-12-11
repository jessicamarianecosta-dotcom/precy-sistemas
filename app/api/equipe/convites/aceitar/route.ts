import { NextResponse, NextRequest } from 'next/server'
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'

const ERROR_MESSAGES: Record<string, string> = {
  not_authenticated:        'Você precisa estar logado para aceitar o convite.',
  invalid_token:            'Convite inválido.',
  already_accepted:         'Este convite já foi aceito.',
  revoked:                  'Este convite foi revogado.',
  expired:                  'Este convite expirou. Peça para a empresa enviar um novo.',
  email_mismatch:           'Este convite foi enviado para outro e-mail. Entre com a conta correta.',
  company_not_pro:          'A empresa que te convidou não tem mais o Precy Pro ativo.',
  already_has_company:      'Sua conta já tem uma empresa própria no Precy+.',
  already_member_elsewhere: 'Sua conta já é colaboradora de outra empresa no Precy+.',
}

/**
 * POST /api/equipe/convites/aceitar — vincula o usuário autenticado à
 * empresa do convite. Usa o cliente ligado à SESSÃO (não supabaseAdmin):
 * a RPC public.accept_team_invite() resolve tudo por auth.uid(), então
 * precisa rodar com o JWT de quem está aceitando, nunca com service_role.
 */
export async function POST(request: NextRequest) {
  const body  = await request.json().catch(() => ({}))
  const token = String(body?.token ?? '').trim()
  if (!token) return NextResponse.json({ error: 'Token ausente' }, { status: 400 })

  const supabase = createServerComponentClient({ cookies })
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: ERROR_MESSAGES.not_authenticated, code: 'not_authenticated' }, { status: 401 })

  const { data, error } = await supabase.rpc('accept_team_invite', { p_token: token })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  if (!data?.ok) {
    const code = data?.error ?? 'invalid_token'
    return NextResponse.json({ error: ERROR_MESSAGES[code] ?? 'Não foi possível aceitar o convite.', code }, { status: 409 })
  }

  return NextResponse.json({ ok: true, companyId: data.company_id })
}
