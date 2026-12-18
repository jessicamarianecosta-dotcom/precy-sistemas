import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { reconcilePixPayment } from '@/lib/billing/reconcilePixPayment'

/**
 * POST /api/webhooks/open-finance
 *
 * Recebe o evento de transação do provedor de Open Finance (ex.: Pluggy)
 * quando um Pix cai na conta recebedora configurada (ex.: C6 Empresas).
 * Parte 3, item 3 — CONSTRUÍDO e DESLIGADO por padrão: só processa algo
 * se a empresa dona do item/webhook tiver `openfinance_enabled = true`
 * em Configurações. Com a integração desligada (padrão atual), este
 * endpoint não altera nada no sistema.
 *
 * Identificação da empresa: pelo `item_id` configurado em Configurações
 * (1 item Pluggy = 1 conexão bancária = 1 empresa aqui). Autenticação:
 * cabeçalho `x-webhook-secret` comparado ao segredo salvo — nunca expõe
 * a credencial de volta, e nunca processa sem ela bater.
 *
 * Corpo esperado (normalizado — adaptar ao payload real do provedor
 * quando a integração for contratada):
 * { item_id, transaction_id, amount, paid_at (ISO), payer_name, description }
 */
export async function POST(request: Request) {
  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 })
  }

  const itemId = typeof body?.item_id === 'string' ? body.item_id : null
  const transactionId = typeof body?.transaction_id === 'string' ? body.transaction_id : null
  const amount = Number(body?.amount)
  const paidAt = typeof body?.paid_at === 'string' ? body.paid_at : null

  if (!itemId || !transactionId || !Number.isFinite(amount) || amount <= 0 || !paidAt) {
    return NextResponse.json({ error: 'Evento incompleto' }, { status: 400 })
  }

  const db = supabaseAdmin as any
  const { data: config } = await db
    .from('company_billing_integrations')
    .select('company_id, openfinance_enabled, openfinance_webhook_secret')
    .eq('openfinance_item_id', itemId)
    .maybeSingle()

  // Sem integração ligada pra esse item: não processa (comportamento atual
  // não muda em nada). 200 pra não forçar o provedor a ficar reentregando.
  if (!config || !config.openfinance_enabled) {
    return NextResponse.json({ ok: true, skipped: 'open_finance_disabled' })
  }

  const providedSecret = request.headers.get('x-webhook-secret')
  if (!config.openfinance_webhook_secret || providedSecret !== config.openfinance_webhook_secret) {
    return NextResponse.json({ error: 'Assinatura inválida' }, { status: 401 })
  }

  try {
    const result = await reconcilePixPayment(db, {
      companyId: config.company_id,
      providerTransactionId: transactionId,
      amount: Math.round(amount * 100) / 100,
      paidAt,
      payerName: typeof body?.payer_name === 'string' ? body.payer_name : null,
      description: typeof body?.description === 'string' ? body.description : null,
    })
    return NextResponse.json({ ok: true, result })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Erro ao reconciliar pagamento' }, { status: 500 })
  }
}
