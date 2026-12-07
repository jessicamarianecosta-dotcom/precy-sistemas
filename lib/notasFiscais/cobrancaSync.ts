import { supabaseAdmin } from '@/lib/supabase/admin'
import { consultarContaReceberNoBling, SITUACAO_CONTA_RECEBER_PAGA } from '@/lib/notasFiscais/blingClient'

/**
 * Re-consulta no Bling o status de cada parcela (conta a receber) de uma
 * empresa que ainda não chegou num estado final (paga ou cancelada), e
 * salva o que mudou — inclusive carimbando `paid_at` na primeira vez que o
 * Bling responde "pago" (ver SITUACAO_CONTA_RECEBER_PAGA), que é o que
 * alimenta o alerta de "boleto pago" no sino de notificações
 * (useFinancialAlerts). Usada tanto pelo cron diário
 * (app/api/cron/sincronizar-cobrancas) quanto pelo refresh ao abrir a tela
 * da nota (/api/notas-fiscais/[id]/parcelas), que são os dois únicos
 * momentos em que isso é checado — ver pergunta da Jessica sobre "o Bling
 * avisa quando o boleto é pago": não tem webhook pra isso na API do Bling
 * (só pedido/produto/estoque/nota fiscal), então isso aqui é sempre
 * consulta ativa, nunca notificação recebida.
 *
 * Parcela já paga ou cancelada nunca mais é consultada de novo (estado
 * final — ver SITUACAO_CONTA_RECEBER_PAGA/'5' cancelado). Falha ao
 * consultar uma parcela individual nunca interrompe as demais.
 */
export async function sincronizarCobrancasDaEmpresa(params: {
  companyId: string
  accessToken: string
  /** Quando informado, limita a sincronização a essas parcelas (ex.: só as da nota aberta na tela). Sem isso, varre todas as pendentes da empresa (uso do cron). */
  installmentIds?: string[]
}): Promise<{ verificadas: number; pagasAgora: { id: string; valor: number; fiscalInvoiceId: string }[] }> {
  const { companyId, accessToken, installmentIds } = params

  let query = (supabaseAdmin.from('fiscal_invoice_installments') as any)
    .select('id, valor, situacao, fiscal_invoice_id, bling_conta_receber_id')
    .eq('company_id', companyId)
    .not('bling_conta_receber_id', 'is', null)

  if (installmentIds && installmentIds.length > 0) {
    query = query.in('id', installmentIds)
  }

  const { data: parcelas } = await query
  // Filtra "ainda não finalizada" em JS (e não num `.not('situacao','in',...)`
  // no banco) porque parcela recém-criada pode ter `situacao` NULL — e
  // `NOT IN` do Postgres exclui silenciosamente linhas com NULL, o que
  // deixaria essas parcelas novas fora da varredura.
  const pendentes = ((parcelas ?? []) as { id: string; valor: number; situacao: string | null; fiscal_invoice_id: string; bling_conta_receber_id: string }[])
    .filter(p => p.situacao !== SITUACAO_CONTA_RECEBER_PAGA && p.situacao !== '5')

  const pagasAgora: { id: string; valor: number; fiscalInvoiceId: string }[] = []

  for (const parcela of pendentes) {
    try {
      const consulta: any = await consultarContaReceberNoBling(accessToken, parcela.bling_conta_receber_id)
      const novaSituacao: string | null = consulta?.data?.situacao != null ? String(consulta.data.situacao) : null
      if (novaSituacao == null || novaSituacao === parcela.situacao) continue

      const virouPaga = novaSituacao === SITUACAO_CONTA_RECEBER_PAGA && parcela.situacao !== SITUACAO_CONTA_RECEBER_PAGA

      await (supabaseAdmin.from('fiscal_invoice_installments') as any)
        .update({
          situacao: novaSituacao,
          link_boleto: consulta?.data?.linkBoleto ?? undefined,
          link_qrcode_pix: consulta?.data?.linkQRCodePix ?? undefined,
          ...(virouPaga ? { paid_at: new Date().toISOString() } : {}),
        })
        .eq('id', parcela.id)

      if (virouPaga) {
        pagasAgora.push({ id: parcela.id, valor: Number(parcela.valor), fiscalInvoiceId: parcela.fiscal_invoice_id })
      }
    } catch {
      // Falha pontual (rate limit, token expirado no meio do loop etc.) não
      // pode derrubar a sincronização das demais parcelas da empresa.
    }
  }

  return { verificadas: pendentes.length, pagasAgora }
}
