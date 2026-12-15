import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireCatalogAccess } from '@/lib/catalog/server-auth'

const MAX_VIDEO_SIZE = 25 * 1024 * 1024
const VIDEO_MIME = 'video/mp4'

/**
 * POST /api/catalogo/upload-video-url
 * body JSON: { productId, fileSize }
 *
 * Devolve uma signed upload URL do Storage (bucket catalog-photos) para o
 * cliente enviar o vídeo DIRETO ao Supabase, sem passar pela Vercel — rotas
 * serverless da Vercel têm limite rígido de ~4.5MB de corpo de requisição
 * (não configurável), bem abaixo dos até 25MB permitidos para o vídeo do
 * produto, então TODO vídeo acima de ~4.5MB falhava ao enviar por
 * /api/catalogo/upload (inclusive vídeos válidos em H.264 dentro do limite
 * documentado na tela). Mesmo padrão já usado em
 * app/api/produtos/arquivos-digitais/upload-url/route.ts. Fotos continuam
 * passando por /api/catalogo/upload porque são comprimidas no navegador
 * antes (useImageCompression.ts) e ficam bem abaixo de 4.5MB na prática.
 * Depois do upload, o cliente grava a linha em product_images direto via
 * Supabase (RLS da própria tabela já restringe à empresa da sessão).
 */
export async function POST(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const body = await request.json().catch(() => null)
  const productId = String(body?.productId ?? '')
  const fileSize = Number(body?.fileSize ?? 0)

  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    return NextResponse.json({ error: 'Tamanho do arquivo inválido' }, { status: 400 })
  }
  if (fileSize > MAX_VIDEO_SIZE) {
    return NextResponse.json({ error: `Vídeo muito grande. Máximo ${Math.round(MAX_VIDEO_SIZE / (1024 * 1024))}MB.` }, { status: 400 })
  }

  // Confere que o produto pertence à empresa autenticada antes de reservar um path sob ela.
  const { data: product, error: productError } = await (supabaseAdmin.from('products') as any)
    .select('id')
    .eq('id', productId)
    .eq('company_id', auth.companyId)
    .single()
  if (productError || !product) {
    return NextResponse.json({ error: 'Produto não encontrado' }, { status: 404 })
  }

  const storagePath = `${auth.companyId}/${productId}/${randomUUID()}.mp4`
  const { data, error } = await supabaseAdmin.storage
    .from('catalog-photos')
    .createSignedUploadUrl(storagePath)

  if (error || !data) {
    return NextResponse.json({ error: `Erro ao preparar upload: ${error?.message}` }, { status: 500 })
  }

  const { data: urlData } = supabaseAdmin.storage.from('catalog-photos').getPublicUrl(storagePath)

  return NextResponse.json({
    storagePath,
    token: data.token,
    signedUrl: data.signedUrl,
    mimeType: VIDEO_MIME,
    url: urlData.publicUrl,
  })
}
