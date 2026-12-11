import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireTeamContext, errorStatus, errorMessages } from '@/lib/team/server'

/**
 * GET /api/equipe/membros — lista o proprietário + colaboradores da
 * empresa. Qualquer membro ativo com permissão de visualizar 'equipe'
 * pode ver a lista (checado via requireTeamContext + RLS por trás das
 * próprias queries quando não for o dono); o dono sempre vê tudo.
 */
export async function GET() {
  const ctx = await requireTeamContext()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  if (!ctx.isOwner) {
    const { data: canView } = await (supabaseAdmin as any)
      .rpc('member_can_for_user', { p_user_id: ctx.userId, p_company_id: ctx.companyId, p_module: 'equipe', p_action: 'view' })
    if (!canView) return NextResponse.json({ error: 'Sem permissão para ver a equipe' }, { status: 403 })
  }

  const { data: company } = await (supabaseAdmin as any).from('companies')
    .select('user_id, name, email').eq('id', ctx.companyId).maybeSingle()

  const { data: ownerProfile } = await (supabaseAdmin as any).from('profiles')
    .select('name, email').eq('id', company?.user_id).maybeSingle()

  const { data: ownerRole } = await (supabaseAdmin as any).from('company_roles')
    .select('id, name').eq('company_id', ctx.companyId).eq('is_owner', true).maybeSingle()

  const { data: members, error } = await (supabaseAdmin as any).from('company_members')
    .select('id, email, name, status, invited_at, accepted_at, disabled_at, role_id, company_roles(id, name)')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: true })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const owner = {
    id: 'owner', isOwner: true, status: 'active',
    email: ownerProfile?.email ?? company?.email ?? '',
    name:  ownerProfile?.name  ?? company?.name  ?? 'Proprietário(a)',
    role:  { id: ownerRole?.id ?? null, name: ownerRole?.name ?? 'Proprietário' },
  }

  const list = (members ?? []).map((m: any) => ({
    id: m.id, isOwner: false, status: m.status,
    email: m.email, name: m.name,
    invited_at: m.invited_at, accepted_at: m.accepted_at, disabled_at: m.disabled_at,
    role: m.company_roles ? { id: m.company_roles.id, name: m.company_roles.name } : { id: m.role_id, name: null },
  }))

  return NextResponse.json({ members: [owner, ...list] })
}
