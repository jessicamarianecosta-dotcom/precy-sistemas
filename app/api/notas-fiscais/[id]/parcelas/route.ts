import { NextRequest, NextResponse } from 'next/server'
import { requireNotasFiscaisAccess } from '@/lib/notasFiscais/server-auth'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getActiveBlingAccessToken } from '@/lib/notasFiscais/blingConnection'
import { atualizarLinksDasParcelas, criarContasReceberDasParcelas, type ParcelaPagamentoInput } from '@/lib/notasFiscais/pagamento'
import { SITUACAO_CONTA_RECEBER_PAGA } from '@/lib/notasFiscais/blingClient'

/**
 * GET /api/notas-fiscais/[id]/parcelas
 *
 * Lista as parcelas (contas a receber no Bling) de uma nota — avulsa ou
 * por pedido, mesma tabela `fiscal_invoice_installments` pros dois fluxos
 * (ver notas_fiscais_pagamento_logistica.sql).
 *
 * Antes de devolver, re-consulta no Bling toda parcela que já tem
 * `bling_conta_receber_id` e ainda não chegou num estado final (pago ou
 * cancelado) — o link de boleto/Pix costuma não estar pronto no instante
 * da criação (ver criarContasReceberDasParcelas em
 * lib/notasFiscais/pagamento.ts), e MESMO depois de pronto, a situação
 * ainda pode mudar pra "pago" (Bling não tem webhook pra isso — ver
 * cobrancaSync.ts), então esse refresh a cada carregamento da tela cobre
 * os dois casos sem precisar de um botão à parte. Parcela sem
 * `bling_conta_receber_id` (falhou na criação, ou forma de pagamento sem
 * Bling Conta) nunca é re-consultada — não existe nada pra buscar.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireNotasFiscaisAccess()
  if (!auth.ok) return auth.response

  const { id: invoiceId } = await params

  const { data: invoice, error: invoiceErr } = await (supabaseAdmin.from('fiscal_invoices') as any)
    .select('id')
    .eq('id', invoiceId)
    .eq('company_id', auth.companyId)
    .maybeSingle()
  if (invoiceErr) return NextResponse.json({ error: invoiceErr.message }, { status: 500 })
  if (!invoice) return NextResponse.json({ error: 'Nota fiscal não encontrada' }, { status: 404 })

  const { data: parcelas, error: parcelasErr } = await (supabaseAdmin.from('fiscal_invoice_installments') as any)
    .select('*')
    .eq('fiscal_invoice_id', invoiceId)
    .eq('company_id', auth.companyId)
    .order('vencimento', { ascending: true })
  if (parcelasErr) return NextResponse.json({ error: parcelasErr.message }, { status: 500 })

  const pendentes = (parcelas ?? []).filter((p: any) =>
    p.bling_conta_receber_id && p.situacao !== SITUACAO_CONTA_RECEBER_PAGA && p.situacao !== '5')
  if (pendentes.length === 0) {
    return NextResponse.json({ parcelas: parcelas ?? [] })
  }

  const accessToken = await getActiveBlingAccessToken(auth.companyId)
  if (!accessToken) {
    return NextResponse.json({ parcelas: parcelas ?? [] })
  }

  const atualizacoes = await atualizarLinksDasParcelas({
    accessToken,
    parcelas: pendentes.map((p: any) => ({ id: p.id, blingContaReceberId: p.bling_conta_receber_id })),
  })

  const parcelasAtualizadas = await Promise.all((parcelas ?? []).map(async (p: any) => {
    const atualizacao = atualizacoes.get(p.id)
    if (!atualizacao) return p
    const virouPaga = atualizacao.situacao === SITUACAO_CONTA_RECEBER_PAGA && p.situacao !== SITUACAO_CONTA_RECEBER_PAGA
    const { data: updated, error: updateErr } = await (supabaseAdmin.from('fiscal_invoice_installments') as any)
      .update({
        // Consulta de status (pago/cancelado) não traz os links de novo —
        // nunca apaga um link que já existia só porque essa chamada não
        // devolveu o campo.
        link_boleto: atualizacao.linkBoleto ?? p.link_boleto,
        link_qrcode_pix: atualizacao.linkQRCodePix ?? p.link_qrcode_pix,
        situacao: atualizacao.situacao,
        error_message: atualizacao.errorMessage,
        ...(virouPaga ? { paid_at: new Date().toISOString() } : {}),
      })
      .eq('id', p.id)
      .select('*')
      .single()
    // Falha ao salvar a atualização não é fatal — devolve a parcela como estava.
    return updateErr ? p : updated
  }))

  return NextResponse.json({ parcelas: parcelasAtualizadas })
}

/**
 * POST /api/notas-fiscais/[id]/parcelas
 *
 * Gera a cobrança (conta a receber/boleto/Pix no Bling) pra uma nota que
 * já foi criada mas ficou sem nenhuma parcela — caso real: a seção
 * "Pagamento" só manda a parcela pra frente se ela tiver forma de
 * pagamento escolhida (ver pagamentoParaDetalheServidor em
 * NotaFiscalPagamentoForm.tsx); sem isso, a parcela é descartada em
 * silêncio e a nota fica sem nenhuma cobrança associada, sem nenhum aviso
 * na hora. Essa rota é o jeito de corrigir isso depois, sem precisar
 * recriar a nota (que já foi enviada/autorizada na SEFAZ). Mesma lógica
 * de app/api/notas-fiscais/pedido/[orderId]/criar/route.ts e
 * app/api/notas-fiscais/avulsa/route.ts, só que depois da nota já existir.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireNotasFiscaisAccess()
  if (!auth.ok) return auth.response

  const { id: invoiceId } = await params
  const body = await req.json().catch(() => null)
  const parcelasInput: unknown = body?.parcelas
  if (!Array.isArray(parcelasInput) || parcelasInput.length === 0) {
    return NextResponse.json({ error: 'Informe ao menos uma parcela' }, { status: 400 })
  }

  const parcelas: ParcelaPagamentoInput[] = []
  for (const p of parcelasInput) {
    const data = typeof p?.data === 'string' ? p.data : ''
    const valor = Number(p?.valor)
    const formaPagamentoId = Number(p?.formaPagamentoId)
    if (!data || !(valor > 0) || !formaPagamentoId) {
      return NextResponse.json({ error: 'Cada parcela precisa de vencimento, valor e forma de pagamento' }, { status: 400 })
    }
    parcelas.push({
      data,
      valor,
      formaPagamentoId,
      categoriaId: p?.categoriaId ? Number(p.categoriaId) : undefined,
      observacoes: typeof p?.observacoes === 'string' ? p.observacoes : undefined,
    })
  }

  const { data: invoice, error: invoiceErr } = await (supabaseAdmin.from('fiscal_invoices') as any)
    .select('id, status, customer_id, order_id, avulsa_numero, order:orders(order_number), customer:customers(*)')
    .eq('id', invoiceId)
    .eq('company_id', auth.companyId)
    .maybeSingle()
  if (invoiceErr) return NextResponse.json({ error: invoiceErr.message }, { status: 500 })
  if (!invoice) return NextResponse.json({ error: 'Nota fiscal não encontrada' }, { status: 404 })
  if (['rejeitada', 'cancelada'].includes(invoice.status)) {
    return NextResponse.json({ error: 'Essa nota foi rejeitada/cancelada — não dá pra criar cobrança pra ela.' }, { status: 400 })
  }
  if (!invoice.customer) {
    return NextResponse.json({ error: 'Nota fiscal sem cliente associado' }, { status: 400 })
  }

  const accessToken = await getActiveBlingAccessToken(auth.companyId)
  if (!accessToken) {
    return NextResponse.json({ error: 'Conecte sua conta Bling antes de gerar a cobrança' }, { status: 400 })
  }

  const historicoBase = invoice.order
    ? `NF-e pedido #${invoice.order.order_number}`
    : `NF-e avulsa${invoice.avulsa_numero ? ` #${invoice.avulsa_numero}` : ''}`

  const resultados = await criarContasReceberDasParcelas({
    accessToken,
    companyId: auth.companyId,
    customer: invoice.customer,
    parcelas,
    historicoBase,
  })

  if (resultados.length === 0) {
    return NextResponse.json({ error: 'Nenhuma parcela válida (forma de pagamento é obrigatória)' }, { status: 400 })
  }

  const { data: inseridas, error: insertErr } = await (supabaseAdmin.from('fiscal_invoice_installments') as any)
    .insert(resultados.map(r => ({
      company_id: auth.companyId,
      fiscal_invoice_id: invoiceId,
      vencimento: r.vencimento,
      valor: r.valor,
      forma_pagamento_id: r.formaPagamentoId != null ? String(r.formaPagamentoId) : null,
      forma_pagamento_nome: r.formaPagamentoNome,
      categoria_id: r.categoriaId != null ? String(r.categoriaId) : null,
      categoria_nome: r.categoriaNome,
      bling_conta_receber_id: r.blingContaReceberId != null ? String(r.blingContaReceberId) : null,
      link_boleto: r.linkBoleto,
      link_qrcode_pix: r.linkQRCodePix,
      situacao: r.situacao,
      error_message: r.errorMessage,
    })))
    .select('*')
  if (insertErr) return NextResponse.json({ error: insertErr.message }, { status: 500 })

  const falhas = resultados.filter(r => r.errorMessage)
  if (falhas.length > 0) {
    return NextResponse.json(
      { parcelas: inseridas, error: `${falhas.length} de ${resultados.length} parcela(s) falharam: ${falhas[0].errorMessage}` },
      { status: 207 },
    )
  }

  return NextResponse.json({ parcelas: inseridas })
}
