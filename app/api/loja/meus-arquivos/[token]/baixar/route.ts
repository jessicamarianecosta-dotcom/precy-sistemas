import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'

const BUCKET = 'product-digital-files'
const SIGNED_URL_TTL_SECONDS = 120

/**
 * POST /api/loja/meus-arquivos/[token]/baixar  body: { deliveryId }
 * Rota pública — emite uma signed URL de curta duração (2 min) para o
 * arquivo digital já comprado, e registra o download (histórico +
 * contador). Confere SEMPRE que a entrega pertence ao pedido do token
 * (nunca aceita um deliveryId de outro pedido/empresa).
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = String((await params).token ?? '')
  if (!token) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  if (!checkRateLimit(`loja-meus-arquivos-baixar:${getClientIp(request)}`, 30, 10 * 60 * 1000)) {
    return NextResponse.json({ error: 'Muitas requisições. Tente novamente em alguns minutos.' }, { status: 429 })
  }

  const db = supabaseAdmin as any
  const body = await request.json().catch(() => null)
  const deliveryId = String(body?.deliveryId ?? '')
  if (!deliveryId) return NextResponse.json({ error: 'deliveryId é obrigatório' }, { status: 400 })

  const { data: order } = await db.from('orders').select('id').eq('digital_access_token', token).maybeSingle()
  if (!order) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })

  const { data: delivery, error } = await db
    .from('digital_deliveries')
    .select('id, revoked, product_digital_files(storage_path, file_name)')
    .eq('id', deliveryId)
    .eq('order_id', order.id)
    .maybeSingle()

  if (error || !delivery) return NextResponse.json({ error: 'Arquivo não encontrado' }, { status: 404 })
  if (delivery.revoked) return NextResponse.json({ error: 'O acesso a este arquivo foi revogado.' }, { status: 410 })

  const storagePath = delivery.product_digital_files?.storage_path
  if (!storagePath) return NextResponse.json({ error: 'Arquivo não encontrado' }, { status: 404 })

  const { data: signed, error: signError } = await supabaseAdmin.storage
    .from(BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS, {
      download: delivery.product_digital_files?.file_name ?? true,
    } as any)

  if (signError || !signed?.signedUrl) {
    return NextResponse.json({ error: 'Erro ao gerar link de download' }, { status: 500 })
  }

  // Histórico + contador — best-effort (nunca bloqueia o download já gerado acima).
  try {
    await db.from('digital_download_events').insert([{ delivery_id: deliveryId, ip: getClientIp(request) }])
    const { data: current } = await db.from('digital_deliveries').select('download_count').eq('id', deliveryId).single()
    await db.from('digital_deliveries').update({
      download_count: Number(current?.download_count ?? 0) + 1,
      last_downloaded_at: new Date().toISOString(),
    }).eq('id', deliveryId)
  } catch (err) {
    console.error('[meus-arquivos/baixar] falha ao registrar histórico (download já liberado):', err)
  }

  return NextResponse.json({ url: signed.signedUrl })
}
