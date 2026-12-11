import { NextResponse, NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireOwnerPro, errorStatus, errorMessages } from '@/lib/team/server'

/** DELETE /api/equipe/convites/[id] — revoga um convite pendente (dono apenas). */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireOwnerPro()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  const { data: invite } = await (supabaseAdmin as any).from('team_invites')
    .select('id, member_id, status').eq('id', id).eq('company_id', ctx.companyId).maybeSingle()

  if (!invite) return NextResponse.json({ error: 'Convite não encontrado' }, { status: 404 })
  if (invite.status !== 'pending') return NextResponse.json({ error: 'Este convite já não está pendente' }, { status: 409 })

  const { error: updErr } = await (supabaseAdmin as any).from('team_invites')
    .update({ status: 'revoked', updated_at: new Date().toISOString() }).eq('id', invite.id)
  if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 })

  // O membro pendente vinculado também vira "revoked" — sem isso ficaria
  // uma linha "pending" órfã bloqueando um novo convite pro mesmo e-mail
  // (unique company_id+email).
  await (supabaseAdmin as any).from('company_members')
    .update({ status: 'revoked', updated_at: new Date().toISOString() })
    .eq('id', invite.member_id).eq('status', 'pending')

  return NextResponse.json({ ok: true })
}
