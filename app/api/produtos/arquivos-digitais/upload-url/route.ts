import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireCatalogAccess } from '@/lib/catalog/server-auth'
import { DIGITAL_FILES_ALLOWED_EXT, DIGITAL_FILES_BUCKET, DIGITAL_FILES_MAX_SIZE } from '@/lib/catalog/digitalFiles'

/**
 * POST /api/produtos/arquivos-digitais/upload-url
 * body JSON: { productId, fileName, fileSize }
 *
 * Devolve uma signed upload URL do Storage (bucket PRIVADO) para o cliente
 * enviar o arquivo DIRETO ao Supabase, sem passar pela Vercel — rotas
 * serverless da Vercel têm limite rígido de ~4.5MB de corpo de requisição
 * (não configurável), então rotear o binário por aqui quebrava qualquer
 * arquivo digital de verdade (e-book, ZIP de artes etc.), mesmo abaixo do
 * limite de 50MB do plano. Depois do upload, o cliente confirma o registro
 * via POST /api/produtos/arquivos-digitais (só metadados, bem leve).
 */
async function ensureBucket() {
  const { data: buckets } = await supabaseAdmin.storage.listBuckets()
  if (buckets?.some(b => b.id === DIGITAL_FILES_BUCKET)) return
  const { error } = await supabaseAdmin.storage.createBucket(DIGITAL_FILES_BUCKET, {
    public: false,
    fileSizeLimit: DIGITAL_FILES_MAX_SIZE,
  })
  if (error && !/already exists/i.test(error.message)) throw error
}

export async function POST(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const body = await request.json().catch(() => null)
  const productId = String(body?.productId ?? '')
  const fileName = String(body?.fileName ?? '').trim()
  const fileSize = Number(body?.fileSize ?? 0)

  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })
  if (!fileName) return NextResponse.json({ error: 'Nome do arquivo é obrigatório' }, { status: 400 })
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    return NextResponse.json({ error: 'Tamanho do arquivo inválido' }, { status: 400 })
  }
  if (fileSize > DIGITAL_FILES_MAX_SIZE) {
    return NextResponse.json({ error: `Arquivo muito grande. Máximo ${Math.round(DIGITAL_FILES_MAX_SIZE / (1024 * 1024))}MB.` }, { status: 400 })
  }

  const ext = (fileName.split('.').pop() || '').toLowerCase()
  const mimeType = DIGITAL_FILES_ALLOWED_EXT[ext]
  if (!mimeType) {
    return NextResponse.json({
      error: 'Formato não permitido. Aceitos: PDF, PNG, JPG, SVG, ZIP, PSD, AI, EPS, INDD, DOC(X), PPT(X), XLS(X).',
    }, { status: 400 })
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

  try {
    await ensureBucket()
  } catch (err: any) {
    return NextResponse.json({ error: `Erro ao preparar armazenamento: ${err?.message}` }, { status: 500 })
  }

  const storagePath = `${auth.companyId}/${productId}/${randomUUID()}.${ext}`
  const { data, error } = await supabaseAdmin.storage
    .from(DIGITAL_FILES_BUCKET)
    .createSignedUploadUrl(storagePath)

  if (error || !data) {
    return NextResponse.json({ error: `Erro ao preparar upload: ${error?.message}` }, { status: 500 })
  }

  return NextResponse.json({
    storagePath,
    token: data.token,
    signedUrl: data.signedUrl,
    mimeType,
  })
}
