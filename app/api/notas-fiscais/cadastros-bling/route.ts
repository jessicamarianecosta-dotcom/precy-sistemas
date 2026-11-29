import { NextResponse } from 'next/server'
import { requireNotasFiscaisAccess } from '@/lib/notasFiscais/server-auth'
import { getActiveBlingAccessToken } from '@/lib/notasFiscais/blingConnection'
import { buscarFormasPagamento, buscarCategoriasFinanceiras, BlingApiError } from '@/lib/notasFiscais/blingClient'

/**
 * GET /api/notas-fiscais/cadastros-bling
 *
 * Lista, da conta Bling conectada, as formas de pagamento e categorias
 * financeiras já cadastradas — usado para popular os selects da seção
 * "Pagamento" da nota avulsa (condição de pagamento / forma de pagamento
 * por parcela / categoria financeira). Mesmo princípio de
 * naturezaOperacao.ts: nunca inventamos opções fixas (ex.: um enum
 * "Boleto/Pix/Dinheiro" nosso) — sempre o cadastro real da conta Bling da
 * usuária, porque é ele que de fato determina se uma forma de pagamento
 * gera boleto, Pix ou nenhum dos dois.
 */
export async function GET() {
  const auth = await requireNotasFiscaisAccess()
  if (!auth.ok) return auth.response

  const accessToken = await getActiveBlingAccessToken(auth.companyId)
  if (!accessToken) {
    return NextResponse.json({ error: 'Conecte sua conta do Bling antes de configurar o pagamento da nota.' }, { status: 400 })
  }

  try {
    const [formasRes, categoriasRes] = await Promise.all([
      buscarFormasPagamento(accessToken),
      buscarCategoriasFinanceiras(accessToken),
    ])

    const formasPagamento = ((formasRes as any)?.data ?? []).map((f: any) => ({
      id: f.id,
      descricao: f.descricao,
      tipoPagamento: f.tipoPagamento,
      condicao: f.condicao,
    }))
    const categorias = ((categoriasRes as any)?.data ?? []).map((c: any) => ({
      id: c.id,
      descricao: c.descricao,
      tipo: c.tipo,
    }))

    return NextResponse.json({ formasPagamento, categorias })
  } catch (err) {
    const message = err instanceof BlingApiError
      ? `Bling recusou a listagem de cadastros (${err.status}): ${JSON.stringify(err.body)}`
      : err instanceof Error ? err.message : 'Falha ao buscar formas de pagamento/categorias no Bling'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
