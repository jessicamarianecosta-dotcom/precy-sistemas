import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getActiveBlingAccessToken } from '@/lib/notasFiscais/blingConnection'
import { sincronizarCobrancasDaEmpresa } from '@/lib/notasFiscais/cobrancaSync'

export const runtime = 'nodejs'
// Cron do Vercel tem um teto de tempo de execução generoso, mas isso varre
// TODAS as empresas com Bling conectado — melhor dar folga.
export const maxDuration = 60

/**
 * GET /api/cron/sincronizar-cobrancas — disparado 1x/dia pelo Vercel Cron
 * (ver vercel.json). O Bling não tem webhook de "conta a receber paga" (só
 * pedido/produto/estoque/nota fiscal — conferido na documentação oficial),
 * então isso aqui é o único jeito de descobrir que um boleto/Pix foi pago
 * sem a usuária precisar abrir a tela de cada nota. Resultado alimenta o
 * alerta "boleto pago" do sino de notificações (useFinancialAlerts), via
 * `fiscal_invoice_installments.paid_at` (ver cobrancaSync.ts).
 *
 * Protegido por `CRON_SECRET` — o Vercel Cron manda esse mesmo valor como
 * Bearer token automaticamente quando a env var existe no projeto (ver
 * https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs).
 * Sem a env var configurada, a rota recusa qualquer chamada (nunca fica
 * aberta por engano).
 */
export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET não configurado' }, { status: 500 })
  }
  if (req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  }

  const { data: conexoes, error } = await (supabaseAdmin.from('bling_connections') as any)
    .select('company_id')
    .eq('status', 'connected')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const resultadoPorEmpresa: { companyId: string; verificadas: number; pagasAgora: number; erro?: string }[] = []

  for (const conexao of (conexoes ?? []) as { company_id: string }[]) {
    try {
      const accessToken = await getActiveBlingAccessToken(conexao.company_id)
      if (!accessToken) {
        resultadoPorEmpresa.push({ companyId: conexao.company_id, verificadas: 0, pagasAgora: 0, erro: 'Sem token Bling ativo' })
        continue
      }
      const { verificadas, pagasAgora } = await sincronizarCobrancasDaEmpresa({ companyId: conexao.company_id, accessToken })
      resultadoPorEmpresa.push({ companyId: conexao.company_id, verificadas, pagasAgora: pagasAgora.length })
    } catch (err) {
      // Falha numa empresa nunca pode interromper a varredura das demais.
      resultadoPorEmpresa.push({
        companyId: conexao.company_id, verificadas: 0, pagasAgora: 0,
        erro: err instanceof Error ? err.message : 'Falha desconhecida',
      })
    }
  }

  return NextResponse.json({ empresas: resultadoPorEmpresa })
}
