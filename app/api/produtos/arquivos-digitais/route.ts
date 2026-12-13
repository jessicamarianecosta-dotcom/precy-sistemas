import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireCatalogAccess } from '@/lib/catalog/server-auth'

/**
 * Arquivos digitais de produto (Loja Digital) — bucket PRIVADO
 * (product-digital-files, nunca com getPublicUrl): só é possível baixar
 * via signed URL de curta duração, emitida pelo servidor depois de validar
 * uma compra real (ver app/api/loja/meus-arquivos/[token]).
 *
 * Validação é mais leve do que app/api/catalogo/upload (fotos públicas):
 * aqui o arquivo nunca é exibido inline no navegador, sempre baixado como
 * attachment — então o risco de XSS por conteúdo disfarçado não existe da
 * mesma forma. Ainda assim, confere extensão e tamanho no servidor (nunca
 * só no client).
 */
const ALLOWED_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  zip: 'application/zip',
  psd: 'image/vnd.adobe.photoshop',
  ai: 'application/postscript',
  eps: 'application/postscript',
  indd: 'application/x-indesign',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
// 50MB: limite global de tamanho de arquivo do plano Free do Supabase (não dá
// pra passar disso sem upgrade de plano — supabase.com/docs/guides/platform/
// storage, tabela "Max File Size Limit"). Criar o bucket pedindo mais do que
// isso falha silenciosamente (ensureBucket nunca cria o bucket, nenhum
// upload nunca funciona) sem avisar com clareza o motivo real do erro.
const MAX_SIZE = 50 * 1024 * 1024 // 50MB
const BUCKET = 'product-digital-files'

async function ensureBucket() {
  const { data: buckets } = await supabaseAdmin.storage.listBuckets()
  if (buckets?.some(b => b.id === BUCKET)) return
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET, {
    public: false,
    fileSizeLimit: MAX_SIZE,
  })
  // Corrida entre duas requisições simultâneas criando o bucket ao mesmo
  // tempo — ignora o erro "already exists", propaga qualquer outro.
  if (error && !/already exists/i.test(error.message)) throw error
}

/**
 * GET /api/produtos/arquivos-digitais?productId=...
 * Lista os arquivos digitais já cadastrados de um produto da própria empresa.
 */
export async function GET(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(request.url)
  const productId = searchParams.get('productId') ?? ''
  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })

  const { data, error } = await (supabaseAdmin.from('product_digital_files') as any)
    .select('id, file_name, mime_type, file_size, sort_order, created_at')
    .eq('product_id', productId)
    .eq('company_id', auth.companyId)
    .order('sort_order', { ascending: true })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ files: data ?? [] })
}

/**
 * POST /api/produtos/arquivos-digitais
 * multipart/form-data: file, productId
 */
export async function POST(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const formData = await request.formData()
  const file = formData.get('file') as File | null
  const productId = String(formData.get('productId') ?? '')

  if (!file) return NextResponse.json({ error: 'Arquivo não enviado' }, { status: 400 })
  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })
  if (file.size > MAX_SIZE) {
    return NextResponse.json({ error: `Arquivo muito grande. Máximo ${Math.round(MAX_SIZE / (1024 * 1024))}MB.` }, { status: 400 })
  }

  // Confere que o produto pertence à empresa autenticada antes de gravar sob o path dela.
  const { data: product, error: productError } = await (supabaseAdmin.from('products') as any)
    .select('id')
    .eq('id', productId)
    .eq('company_id', auth.companyId)
    .single()
  if (productError || !product) {
    return NextResponse.json({ error: 'Produto não encontrado' }, { status: 404 })
  }

  const originalName = (file.name || 'arquivo').trim()
  const ext = (originalName.split('.').pop() || '').toLowerCase()
  if (!ALLOWED_EXT[ext]) {
    return NextResponse.json({
      error: 'Formato não permitido. Aceitos: PDF, PNG, JPG, SVG, ZIP, PSD, AI, EPS, INDD, DOC(X), PPT(X), XLS(X).',
    }, { status: 400 })
  }

  try {
    await ensureBucket()
  } catch (err: any) {
    return NextResponse.json({ error: `Erro ao preparar armazenamento: ${err?.message}` }, { status: 500 })
  }

  const arrayBuffer = await file.arrayBuffer()
  const buffer = Buffer.from(arrayBuffer)
  const storagePath = `${auth.companyId}/${productId}/${randomUUID()}.${ext}`

  const { error: uploadError } = await supabaseAdmin.storage
    .from(BUCKET)
    .upload(storagePath, buffer, { contentType: ALLOWED_EXT[ext], upsert: false })

  if (uploadError) {
    return NextResponse.json({ error: `Erro ao enviar arquivo: ${uploadError.message}` }, { status: 500 })
  }

  const { data: countRows } = await (supabaseAdmin.from('product_digital_files') as any)
    .select('id', { count: 'exact', head: true })
    .eq('product_id', productId)
  const sortOrder = countRows == null ? 0 : (countRows as any).length ?? 0

  const { data: row, error: insertError } = await (supabaseAdmin.from('product_digital_files') as any)
    .insert([{
      company_id: auth.companyId,
      product_id: productId,
      file_name: originalName,
      storage_path: storagePath,
      mime_type: ALLOWED_EXT[ext],
      file_size: buffer.length,
      sort_order: sortOrder,
    }])
    .select('id, file_name, mime_type, file_size, sort_order, created_at')
    .single()

  if (insertError) {
    // Rollback do Storage se o registro não puder ser gravado.
    await supabaseAdmin.storage.from(BUCKET).remove([storagePath])
    return NextResponse.json({ error: `Erro ao registrar arquivo: ${insertError.message}` }, { status: 500 })
  }

  return NextResponse.json({ ok: true, file: row })
}

/**
 * DELETE /api/produtos/arquivos-digitais  body: { id }
 * Apaga o registro e o arquivo do Storage — só dentro da própria empresa.
 * Pedidos já entregues continuam enxergando o arquivo original porque
 * digital_deliveries referencia o id (ON DELETE CASCADE o removeria do
 * histórico também — por isso bloqueia a exclusão se já houver entrega
 * registrada para este arquivo, evitando apagar o comprovante de uma venda).
 */
export async function DELETE(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const body = await request.json().catch(() => null)
  const id = String(body?.id ?? '')
  if (!id) return NextResponse.json({ error: 'id é obrigatório' }, { status: 400 })

  const { data: fileRow, error: fetchError } = await (supabaseAdmin.from('product_digital_files') as any)
    .select('id, storage_path')
    .eq('id', id)
    .eq('company_id', auth.companyId)
    .maybeSingle()

  if (fetchError || !fileRow) {
    return NextResponse.json({ error: 'Arquivo não encontrado' }, { status: 404 })
  }

  const { count } = await (supabaseAdmin.from('digital_deliveries') as any)
    .select('id', { count: 'exact', head: true })
    .eq('file_id', id)

  if ((count ?? 0) > 0) {
    return NextResponse.json({
      error: 'Este arquivo já foi entregue em uma venda e não pode ser removido (só desativado — publique uma nova versão como outro arquivo).',
    }, { status: 409 })
  }

  const { error: deleteError } = await (supabaseAdmin.from('product_digital_files') as any).delete().eq('id', id)
  if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 500 })

  await supabaseAdmin.storage.from(BUCKET).remove([fileRow.storage_path])

  return NextResponse.json({ ok: true })
}
