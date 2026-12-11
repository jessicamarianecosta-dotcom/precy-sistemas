import { NextResponse, NextRequest } from 'next/server'
import crypto from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireOwnerPro, errorStatus, errorMessages } from '@/lib/team/server'
import { sendTransactionalEmail } from '@/lib/email/resend'

const INVITE_TTL_DAYS = 7

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

/** GET /api/equipe/convites — convites pendentes/encerrados da empresa (dono apenas). */
export async function GET() {
  const ctx = await requireOwnerPro()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  const { data, error } = await (supabaseAdmin as any).from('team_invites')
    .select('id, email, role_id, status, expires_at, created_at, accepted_at, company_roles(name)')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ invites: data ?? [] })
}

/** POST /api/equipe/convites — convida um colaborador por e-mail (dono apenas, Precy Pro). */
export async function POST(request: NextRequest) {
  const ctx = await requireOwnerPro()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  const body = await request.json().catch(() => ({}))
  const email  = String(body?.email ?? '').trim().toLowerCase()
  const name   = body?.name ? String(body.name).trim() : null
  const roleId = body?.role_id ? String(body.role_id) : null

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'E-mail inválido' }, { status: 400 })
  }
  if (!roleId) {
    return NextResponse.json({ error: 'Selecione um perfil para o convite' }, { status: 400 })
  }

  const { data: role } = await (supabaseAdmin as any).from('company_roles')
    .select('id, is_owner').eq('id', roleId).eq('company_id', ctx.companyId).maybeSingle()
  if (!role) return NextResponse.json({ error: 'Perfil não encontrado' }, { status: 404 })
  if (role.is_owner) return NextResponse.json({ error: 'Não é possível convidar para o perfil de Proprietário' }, { status: 400 })

  // E-mail já é membro ativo desta empresa?
  const { data: existingActive } = await (supabaseAdmin as any).from('company_members')
    .select('id, status').eq('company_id', ctx.companyId).ilike('email', email).maybeSingle()

  if (existingActive?.status === 'active') {
    return NextResponse.json({ error: 'Esta pessoa já faz parte da sua equipe' }, { status: 409 })
  }

  const token     = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashToken(token)
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString()

  // Upsert do membro (reaproveita a linha se já existia um convite anterior
  // pendente/revogado/expirado para o mesmo e-mail — nunca duplica).
  let memberId: string
  if (existingActive?.id) {
    const { data: updated, error: updErr } = await (supabaseAdmin as any).from('company_members')
      .update({ name, role_id: roleId, status: 'pending', invited_by: ctx.userId, invited_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', existingActive.id).select('id').single()
    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 })
    memberId = updated.id
  } else {
    const { data: created, error: insErr } = await (supabaseAdmin as any).from('company_members')
      .insert([{ company_id: ctx.companyId, email, name, role_id: roleId, status: 'pending', invited_by: ctx.userId }])
      .select('id').single()
    if (insErr) return NextResponse.json({ error: insErr.message }, { status: 500 })
    memberId = created.id
  }

  const { error: inviteErr } = await (supabaseAdmin as any).from('team_invites')
    .insert([{ company_id: ctx.companyId, member_id: memberId, email, role_id: roleId, token_hash: tokenHash, invited_by: ctx.userId, expires_at: expiresAt }])

  if (inviteErr) return NextResponse.json({ error: inviteErr.message }, { status: 500 })

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')
  const inviteLink = `${appUrl}/convite/${token}`

  const { data: companyRow } = await (supabaseAdmin as any).from('companies').select('name').eq('id', ctx.companyId).maybeSingle()
  const companyName = companyRow?.name ?? 'Precy+'

  const emailResult = await sendTransactionalEmail({
    to: email,
    subject: `Você foi convidado para a equipe de ${companyName} no Precy+`,
    html: `
      <p>Olá${name ? ' ' + name : ''},</p>
      <p><strong>${companyName}</strong> te convidou para fazer parte da equipe dela no Precy+.</p>
      <p><a href="${inviteLink}" style="display:inline-block;padding:10px 20px;background:#6366f1;color:#fff;border-radius:8px;text-decoration:none">Aceitar convite</a></p>
      <p>Ou copie e cole este link no navegador: ${inviteLink}</p>
      <p>Este convite expira em ${INVITE_TTL_DAYS} dias.</p>
    `,
  })

  return NextResponse.json({
    ok: true,
    inviteLink,
    emailSent: emailResult.ok,
    emailError: emailResult.ok ? undefined : emailResult.error,
  })
}
