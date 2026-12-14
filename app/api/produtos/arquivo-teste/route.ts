import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireCatalogAccess } from '@/lib/catalog/server-auth'
import { SAMPLE_FILE_ALLOWED_EXT, SAMPLE_FILE_BUCKET, SAMPLE_FILE_MAX_SIZE } from '@/lib/catalog/sampleFiles'

/**
 * Página/folha de teste de um produto — bucket PÚBLICO (product-sample-files),
 * diferente do bucket de arquivos digitais comprados: é feito pra ser
 * compartilhado livremente por link, sem comprovar compra. Arquivo é sempre
 * pequeno (1 página), então o upload vem direto no corpo da requisição
 * (multipart/form-data), sem o fluxo de signed upload URL.
 */

async function ensureBucket() {
  const { data } = await supabaseAdmin.storage.getBucket(SAMPLE_FILE_BUCKET)
  if (!data) {
    await supabaseAdmin.storage.createBucket(SAMPLE_FILE_BUCKET, { public: true })
  }
}

/**
 * GET /api/produtos/arquivo-teste?productId=...
 * Retorna a folha de teste pública já cadastrada do produto, se houver.
 */
export async function GET(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(request.url)
  const productId = searchParams.get('productId') ?? ''
  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })

  const { data, error } = await (supabaseAdmin.from('products') as any)
    .select('sample_file_url, sample_file_name')
    .eq('id', productId)
    .eq('company_id', auth.companyId)
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ sampleFileUrl: data?.sample_file_url ?? null, sampleFileName: data?.sample_file_name ?? null })
}

/**
 * POST /api/produtos/arquivo-teste  multipart/form-data: productId, file
 * Sobe (ou substitui) a folha de teste pública de um produto da própria empresa.
 */
export async function POST(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const form = await request.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: 'Formulário inválido' }, { status: 400 })

  const productId = String(form.get('productId') ?? '')
  const file = form.get('file')
  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })
  if (!(file instanceof File)) return NextResponse.json({ error: 'Arquivo é obrigatório' }, { status: 400 })

  const ext = (file.name.split('.').pop() || '').toLowerCase()
  const mimeType = SAMPLE_FILE_ALLOWED_EXT[ext]
  if (!mimeType) {
    return NextResponse.json({ error: 'Formato não permitido. Use PDF, PNG, JPG ou WEBP.' }, { status: 400 })
  }
  if (file.size > SAMPLE_FILE_MAX_SIZE) {
    return NextResponse.json({ error: 'Arquivo muito grande (máximo 4MB).' }, { status: 400 })
  }

  const { data: product, error: productError } = await (supabaseAdmin.from('products') as any)
    .select('id, sample_file_url')
    .eq('id', productId)
    .eq('company_id', auth.companyId)
    .single()
  if (productError || !product) {
    return NextResponse.json({ error: 'Produto não encontrado' }, { status: 404 })
  }

  await ensureBucket()

  const storagePath = `${auth.companyId}/${productId}/amostra.${ext}`
  const buffer = Buffer.from(await file.arrayBuffer())
  const { error: uploadError } = await supabaseAdmin.storage
    .from(SAMPLE_FILE_BUCKET)
    .upload(storagePath, buffer, { contentType: mimeType, upsert: true })

  if (uploadError) {
    return NextResponse.json({ error: `Erro ao enviar arquivo: ${uploadError.message}` }, { status: 500 })
  }

  const { data: publicUrlData } = supabaseAdmin.storage.from(SAMPLE_FILE_BUCKET).getPublicUrl(storagePath)
  // `download` força Content-Disposition: attachment (sem isso o navegador só
  // abre a imagem/PDF na tela, não baixa) — e o nome evita salvar como "amostra.jpg".
  // `v` evita cache de navegador/CDN servindo a versão antiga depois de substituir.
  const publicUrl = `${publicUrlData.publicUrl}?download=${encodeURIComponent(file.name)}&v=${Date.now()}`

  const { error: updateError } = await (supabaseAdmin.from('products') as any)
    .update({ sample_file_url: publicUrl, sample_file_name: file.name })
    .eq('id', productId)
    .eq('company_id', auth.companyId)

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true, sampleFileUrl: publicUrl, sampleFileName: file.name })
}

/**
 * DELETE /api/produtos/arquivo-teste  body: { productId }
 * Remove a folha de teste pública de um produto da própria empresa.
 */
export async function DELETE(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const body = await request.json().catch(() => null)
  const productId = String(body?.productId ?? '')
  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })

  const { data: product, error: productError } = await (supabaseAdmin.from('products') as any)
    .select('id')
    .eq('id', productId)
    .eq('company_id', auth.companyId)
    .single()
  if (productError || !product) {
    return NextResponse.json({ error: 'Produto não encontrado' }, { status: 404 })
  }

  const { data: listData } = await supabaseAdmin.storage
    .from(SAMPLE_FILE_BUCKET)
    .list(`${auth.companyId}/${productId}`)
  if (listData && listData.length > 0) {
    await supabaseAdmin.storage
      .from(SAMPLE_FILE_BUCKET)
      .remove(listData.map(f => `${auth.companyId}/${productId}/${f.name}`))
  }

  const { error: updateError } = await (supabaseAdmin.from('products') as any)
    .update({ sample_file_url: null, sample_file_name: null })
    .eq('id', productId)
    .eq('company_id', auth.companyId)

  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}
