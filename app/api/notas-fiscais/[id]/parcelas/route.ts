import { NextRequest, NextResponse } from 'next/server'
import { requireNotasFiscaisAccess } from '@/lib/notasFiscais/server-auth'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getActiveBlingAccessToken } from '@/lib/notasFiscais/blingConnection'
import { atualizarLinksDasParcelas } from '@/lib/notasFiscais/pagamento'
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
