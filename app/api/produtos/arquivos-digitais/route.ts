import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireCatalogAccess } from '@/lib/catalog/server-auth'
import { DIGITAL_FILES_ALLOWED_EXT, DIGITAL_FILES_BUCKET } from '@/lib/catalog/digitalFiles'

/**
 * Arquivos digitais de produto (Loja Digital) — bucket PRIVADO
 * (product-digital-files, nunca com getPublicUrl): só é possível baixar
 * via signed URL de curta duração, emitida pelo servidor depois de validar
 * uma compra real (ver app/api/loja/meus-arquivos/[token]).
 *
 * O envio do binário em si acontece direto do navegador pro Storage, via
 * signed upload URL (ver ./upload-url/route.ts) — rotas serverless da
 * Vercel têm limite rígido de corpo de requisição (~4.5MB, não configurável)
 * bem menor que arquivos digitais reais, então o POST aqui só confirma
 * METADADOS depois que o upload direto já terminou.
 */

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
 * body JSON: { productId, storagePath, fileName, mimeType }
 * Confirma o registro de um arquivo já enviado ao Storage via signed upload
 * URL (POST /api/produtos/arquivos-digitais/upload-url).
 */
export async function POST(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const body = await request.json().catch(() => null)
  const productId = String(body?.productId ?? '')
  const storagePath = String(body?.storagePath ?? '')
  const fileName = String(body?.fileName ?? '').trim() || 'arquivo'
  const ext = (fileName.split('.').pop() || '').toLowerCase()
  const mimeType = DIGITAL_FILES_ALLOWED_EXT[ext] ?? null

  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })
  if (!storagePath) return NextResponse.json({ error: 'storagePath é obrigatório' }, { status: 400 })

  // O path tem que ter sido reservado para esta empresa + este produto —
  // nunca confia em path arbitrário vindo do client.
  const expectedPrefix = `${auth.companyId}/${productId}/`
  if (!storagePath.startsWith(expectedPrefix)) {
    return NextResponse.json({ error: 'Caminho de arquivo inválido' }, { status: 400 })
  }

  const { data: product, error: productError } = await (supabaseAdmin.from('products') as any)
    .select('id')
    .eq('id', productId)
    .eq('company_id', auth.companyId)
    .single()
  if (productError || !product) {
    return NextResponse.json({ error: 'Produto não encontrado' }, { status: 404 })
  }

  // Confere que o upload direto realmente terminou e pega o tamanho real do
  // objeto no Storage — nunca confia no tamanho que o client reporta.
  const folder = storagePath.slice(0, storagePath.lastIndexOf('/'))
  const objectName = storagePath.slice(storagePath.lastIndexOf('/') + 1)
  const { data: listData, error: listError } = await supabaseAdmin.storage
    .from(DIGITAL_FILES_BUCKET)
    .list(folder, { search: objectName })

  const objectInfo = listData?.find(f => f.name === objectName)
  if (listError || !objectInfo) {
    return NextResponse.json({ error: 'Upload ainda não concluído no armazenamento. Tente novamente.' }, { status: 409 })
  }

  const { data: countRows } = await (supabaseAdmin.from('product_digital_files') as any)
    .select('id', { count: 'exact', head: true })
    .eq('product_id', productId)
  const sortOrder = countRows == null ? 0 : (countRows as any).length ?? 0

  const { data: row, error: insertError } = await (supabaseAdmin.from('product_digital_files') as any)
    .insert([{
      company_id: auth.companyId,
      product_id: productId,
      file_name: fileName,
      storage_path: storagePath,
      mime_type: mimeType,
      file_size: (objectInfo.metadata as any)?.size ?? 0,
      sort_order: sortOrder,
    }])
    .select('id, file_name, mime_type, file_size, sort_order, created_at')
    .single()

  if (insertError) {
    // Rollback do Storage se o registro não puder ser gravado.
    await supabaseAdmin.storage.from(DIGITAL_FILES_BUCKET).remove([storagePath])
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

  await supabaseAdmin.storage.from(DIGITAL_FILES_BUCKET).remove([fileRow.storage_path])

  return NextResponse.json({ ok: true })
}
