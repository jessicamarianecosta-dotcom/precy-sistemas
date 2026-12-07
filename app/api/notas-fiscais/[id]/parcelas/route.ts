import { NextRequest, NextResponse } from 'next/server'
import { requireNotasFiscaisAccess } from '@/lib/notasFiscais/server-auth'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getActiveBlingAccessToken } from '@/lib/notasFiscais/blingConnection'
import { atualizarLinksDasParcelas } from '@/lib/notasFiscais/pagamento'

/**
 * GET /api/notas-fiscais/[id]/parcelas
 *
 * Lista as parcelas (contas a receber no Bling) de uma nota — avulsa ou
 * por pedido, mesma tabela `fiscal_invoice_installments` pros dois fluxos
 * (ver notas_fiscais_pagamento_logistica.sql).
 *
 * Antes de devolver, re-consulta no Bling toda parcela que já tem
 * `bling_conta_receber_id` mas ainda não tem nenhum link de boleto/Pix —
 * o link costuma não estar pronto no instante da criação (ver
 * criarContasReceberDasParcelas em lib/notasFiscais/pagamento.ts), então
 * esse refresh automático a cada carregamento da tela é o que de fato
 * "emite o boleto" do ponto de vista da usuária, sem precisar de um botão
 * à parte. Parcela sem `bling_conta_receber_id` (falhou na criação, ou
 * forma de pagamento sem Bling Conta) nunca é re-consultada — não existe
 * nada pra buscar.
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

  const pendentes = (parcelas ?? []).filter((p: any) => p.bling_conta_receber_id && !p.link_boleto && !p.link_qrcode_pix)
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
    const { data: updated, error: updateErr } = await (supabaseAdmin.from('fiscal_invoice_installments') as any)
      .update({
        link_boleto: atualizacao.linkBoleto,
        link_qrcode_pix: atualizacao.linkQRCodePix,
        situacao: atualizacao.situacao,
        error_message: atualizacao.errorMessage,
      })
      .eq('id', p.id)
      .select('*')
      .single()
    // Falha ao salvar a atualização não é fatal — devolve a parcela como estava.
    return updateErr ? p : updated
  }))

  return NextResponse.json({ parcelas: parcelasAtualizadas })
}
