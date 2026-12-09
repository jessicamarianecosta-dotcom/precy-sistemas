import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'

/**
 * GET /api/loja/meus-arquivos/[token]
 * Rota pública — "Minhas compras" da Loja Digital. Token opaco por pedido
 * (orders.digital_access_token, gerado em lib/orders/digitalDelivery.ts
 * assim que o pagamento é confirmado) — nunca expõe o id sequencial do
 * pedido, mesmo padrão de /api/loja/recibo e /api/loja/orcamento.
 *
 * Nunca devolve a URL do Storage direto — só metadados. O download real
 * (signed URL de curta duração) só é emitido em POST .../baixar.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = String((await params).token ?? '')
  if (!token) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  if (!checkRateLimit(`loja-meus-arquivos-ver:${getClientIp(request)}`, 60, 10 * 60 * 1000)) {
    return NextResponse.json({ error: 'Muitas requisições. Tente novamente em alguns minutos.' }, { status: 429 })
  }

  const db = supabaseAdmin as any

  const { data: order, error } = await db
    .from('orders')
    .select('id, order_number, company_id, payment_status, companies(name, logo_url, primary_color, secondary_color)')
    .eq('digital_access_token', token)
    .maybeSingle()

  if (error || !order) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  const { data: deliveries } = await db
    .from('digital_deliveries')
    .select('id, download_count, revoked, product_digital_files(file_name, file_size), order_items(name, variant_label)')
    .eq('order_id', order.id)
    .order('created_at', { ascending: true })

  return NextResponse.json({
    order: { order_number: order.order_number, payment_status: order.payment_status },
    company: {
      name: order.companies?.name ?? '',
      logo_url: order.companies?.logo_url ?? null,
      primary_color: order.companies?.primary_color ?? '#8B6C4F',
      secondary_color: order.companies?.secondary_color ?? '#2C2018',
    },
    files: (deliveries ?? []).filter((d: any) => !d.revoked).map((d: any) => ({
      deliveryId: d.id,
      fileName: d.product_digital_files?.file_name ?? 'arquivo',
      fileSize: d.product_digital_files?.file_size ?? 0,
      productName: d.order_items?.name ?? '',
      variantLabel: d.order_items?.variant_label ?? null,
      downloadCount: d.download_count,
    })),
  })
}
