import { NextResponse } from 'next/server'
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveCompanyIdForUser } from '@/lib/supabase/pgHelpers'

/**
 * GET  /api/configuracoes/cobranca-automacao — lê a configuração de
 *      envio automático pela API do WhatsApp e de baixa automática via
 *      Open Finance (migration 125). Nunca devolve as credenciais em si
 *      (access_token/client_secret/webhook_secret) — só se cada uma já
 *      está configurada ou não, pra tela poder mostrar "configurado" sem
 *      jamais expor o segredo no painel.
 * PUT  /api/configuracoes/cobranca-automacao — grava a configuração.
 *      Um campo de credencial só é sobrescrito quando vem preenchido no
 *      corpo; mandar string vazia ("") apaga a credencial salva.
 */

async function requireCompany() {
  const serverClient = createServerComponentClient({ cookies })
  const { data: { user } } = await serverClient.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Não autenticado' }, { status: 401 }) }

  const companyId = await resolveCompanyIdForUser(user.id)
  if (!companyId) return { error: NextResponse.json({ error: 'Empresa não encontrada para este usuário' }, { status: 404 }) }

  return { userId: user.id, companyId }
}

function redact(row: any) {
  if (!row) {
    return {
      whatsapp_enabled: false,
      whatsapp_provider: 'cloud_api',
      whatsapp_phone_number_id: null,
      whatsapp_waba_id: null,
      whatsapp_template_name: 'cobranca_padrao',
      whatsapp_access_token_configured: false,
      openfinance_enabled: false,
      openfinance_provider: 'pluggy',
      openfinance_account_id: null,
      openfinance_account_label: null,
      openfinance_item_id: null,
      openfinance_client_id_configured: false,
      openfinance_client_secret_configured: false,
      openfinance_webhook_secret_configured: false,
    }
  }
  return {
    whatsapp_enabled: !!row.whatsapp_enabled,
    whatsapp_provider: row.whatsapp_provider,
    whatsapp_phone_number_id: row.whatsapp_phone_number_id,
    whatsapp_waba_id: row.whatsapp_waba_id,
    whatsapp_template_name: row.whatsapp_template_name,
    whatsapp_access_token_configured: !!row.whatsapp_access_token,
    openfinance_enabled: !!row.openfinance_enabled,
    openfinance_provider: row.openfinance_provider,
    openfinance_account_id: row.openfinance_account_id,
    openfinance_account_label: row.openfinance_account_label,
    openfinance_item_id: row.openfinance_item_id,
    openfinance_client_id_configured: !!row.openfinance_client_id,
    openfinance_client_secret_configured: !!row.openfinance_client_secret,
    openfinance_webhook_secret_configured: !!row.openfinance_webhook_secret,
  }
}

export async function GET() {
  const auth = await requireCompany()
  if ('error' in auth) return auth.error

  const db = supabaseAdmin as any
  const { data, error } = await db
    .from('company_billing_integrations')
    .select('*')
    .eq('company_id', auth.companyId)
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ settings: redact(data) })
}

export async function PUT(request: Request) {
  const auth = await requireCompany()
  if ('error' in auth) return auth.error
  const { companyId } = auth

  let body: Record<string, any>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo da requisição inválido' }, { status: 400 })
  }

  const patch: Record<string, any> = { company_id: companyId }

  if (typeof body.whatsapp_enabled === 'boolean') patch.whatsapp_enabled = body.whatsapp_enabled
  if (typeof body.whatsapp_phone_number_id === 'string') patch.whatsapp_phone_number_id = body.whatsapp_phone_number_id.trim() || null
  if (typeof body.whatsapp_waba_id === 'string') patch.whatsapp_waba_id = body.whatsapp_waba_id.trim() || null
  if (typeof body.whatsapp_template_name === 'string' && body.whatsapp_template_name.trim()) patch.whatsapp_template_name = body.whatsapp_template_name.trim()
  if (typeof body.whatsapp_access_token === 'string') patch.whatsapp_access_token = body.whatsapp_access_token.trim() || null

  if (typeof body.openfinance_enabled === 'boolean') patch.openfinance_enabled = body.openfinance_enabled
  if (typeof body.openfinance_account_id === 'string') patch.openfinance_account_id = body.openfinance_account_id.trim() || null
  if (typeof body.openfinance_account_label === 'string') patch.openfinance_account_label = body.openfinance_account_label.trim() || null
  if (typeof body.openfinance_item_id === 'string') patch.openfinance_item_id = body.openfinance_item_id.trim() || null
  if (typeof body.openfinance_client_id === 'string') patch.openfinance_client_id = body.openfinance_client_id.trim() || null
  if (typeof body.openfinance_client_secret === 'string') patch.openfinance_client_secret = body.openfinance_client_secret.trim() || null
  if (typeof body.openfinance_webhook_secret === 'string') patch.openfinance_webhook_secret = body.openfinance_webhook_secret.trim() || null

  const db = supabaseAdmin as any
  const { data, error } = await db
    .from('company_billing_integrations')
    .upsert(patch, { onConflict: 'company_id' })
    .select('*')
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ settings: redact(data) })
}
