import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { sniffMimeType } from '@/lib/catalog/mediaSniff'

/**
 * Rota temporária, de uso único, para a migração em lote das fotos do
 * catálogo LumiLife (tarefa pontual da Jéssica — remover após o uso).
 * Protegida por um token gerado só para esta tarefa (BULK_UPLOAD_SECRET),
 * nunca por sessão de usuário, porque é chamada fora do navegador.
 */

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_SIZE = 10 * 1024 * 1024

function checkAuth(request: Request) {
  const token = request.headers.get('x-bulk-upload-token')
  const expected = process.env.BULK_UPLOAD_SECRET
  return !!expected && token === expected
}

export async function GET(request: Request) {
  if (!checkAuth(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const slug = searchParams.get('slug') ?? ''
  if (!slug) return NextResponse.json({ error: 'slug é obrigatório' }, { status: 400 })

  const { data: settings } = await (supabaseAdmin.from('catalog_settings') as any)
    .select('company_id')
    .eq('slug', slug)
    .maybeSingle()
  if (!settings) return NextResponse.json({ error: 'loja não encontrada' }, { status: 404 })

  const { data: products, error } = await (supabaseAdmin.from('products') as any)
    .select('id, name, is_active')
    .eq('company_id', settings.company_id)
    .order('name')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const ids = (products ?? []).map((p: any) => p.id)
  const { data: images } = ids.length
    ? await (supabaseAdmin.from('product_images') as any)
        .select('product_id')
        .in('product_id', ids)
        .eq('gallery_visible', true)
        .eq('media_type', 'image')
    : { data: [] as any[] }

  const withPhotos = new Set((images ?? []).map((i: any) => i.product_id))

  return NextResponse.json({
    companyId: settings.company_id,
    products: (products ?? []).map((p: any) => ({ id: p.id, name: p.name, is_active: p.is_active, hasPhotos: withPhotos.has(p.id) })),
  })
}

export async function POST(request: Request) {
  if (!checkAuth(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const formData = await request.formData()
  const slug = String(formData.get('slug') ?? '')
  const productId = String(formData.get('productId') ?? '')
  const files = formData.getAll('files') as File[]

  if (!slug || !productId) return NextResponse.json({ error: 'slug e productId são obrigatórios' }, { status: 400 })
  if (files.length === 0) return NextResponse.json({ error: 'nenhum arquivo enviado' }, { status: 400 })

  const { data: settings } = await (supabaseAdmin.from('catalog_settings') as any)
    .select('company_id')
    .eq('slug', slug)
    .maybeSingle()
  if (!settings) return NextResponse.json({ error: 'loja não encontrada' }, { status: 404 })

  const { data: product, error: productError } = await (supabaseAdmin.from('products') as any)
    .select('id, name')
    .eq('id', productId)
    .eq('company_id', settings.company_id)
    .maybeSingle()
  if (productError || !product) return NextResponse.json({ error: 'produto não encontrado nesta loja' }, { status: 404 })

  const { count: existingCount } = await (supabaseAdmin.from('product_images') as any)
    .select('id', { count: 'exact', head: true })
    .eq('product_id', productId)
    .eq('gallery_visible', true)
    .eq('media_type', 'image')

  if ((existingCount ?? 0) > 0) {
    return NextResponse.json({ ok: true, skipped: true, reason: 'já tem fotos', product: product.name })
  }

  const extByMime: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
  const uploaded: { url: string; path: string }[] = []

  for (const file of files) {
    if (!ALLOWED_TYPES.includes(file.type)) continue
    if (file.size > MAX_SIZE) continue

    const buffer = Buffer.from(await file.arrayBuffer())
    const sniffed = sniffMimeType(buffer)
    if (!sniffed || !ALLOWED_TYPES.includes(sniffed)) continue

    const ext = extByMime[sniffed] ?? 'jpg'
    const path = `${settings.company_id}/${productId}/${randomUUID()}.${ext}`

    const { error: uploadError } = await supabaseAdmin.storage
      .from('catalog-photos')
      .upload(path, buffer, { upsert: true, contentType: sniffed })
    if (uploadError) {
      return NextResponse.json({ error: `upload falhou: ${uploadError.message}`, product: product.name, uploadedSoFar: uploaded.length }, { status: 500 })
    }

    const { data: urlData } = supabaseAdmin.storage.from('catalog-photos').getPublicUrl(path)

    const { error: insertError } = await (supabaseAdmin.from('product_images') as any).insert({
      product_id: productId,
      company_id: settings.company_id,
      url: urlData.publicUrl,
      sort_order: uploaded.length,
      media_type: 'image',
      is_primary: uploaded.length === 0,
      storage_path: path,
      mime_type: sniffed,
      file_size: buffer.length,
      gallery_visible: true,
    })
    if (insertError) {
      return NextResponse.json({ error: `insert falhou: ${insertError.message}`, product: product.name, uploadedSoFar: uploaded.length }, { status: 500 })
    }

    uploaded.push({ url: urlData.publicUrl, path })
  }

  return NextResponse.json({ ok: true, product: product.name, uploadedCount: uploaded.length })
}
