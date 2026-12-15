import { NextResponse } from 'next/server'
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveCompanyIdForUser } from '@/lib/supabase/pgHelpers'

const MAX_ITEMS = 1000

interface ImportItem {
  linha: number
  nome: string
  preco: number
  descricao: string | null
}

interface FalhaImportacao {
  linha: number
  nome: string
  motivo: string
}

/**
 * POST /api/produtos/importar-csv
 * Body: { items: { linha, nome, preco, descricao }[], publicarCatalogo?: boolean }
 *
 * Cria um produto por item, na MESMA tabela `products` usada pela tela
 * Produtos (app/(dashboard)/produtos/page.tsx) — mesmos campos, mesmo
 * padrão de um produto recém-criado manualmente (só company_id, name,
 * description, final_price e is_published_catalog são definidos aqui; o
 * resto fica nos defaults da própria coluna no banco: category='geral',
 * unit='un', production_time_hours=1, material_cost=0,
 * markup_percentage=100, is_active=true — iguais aos de um produto criado
 * na mão em "Novo Produto"). is_published_catalog vem de `publicarCatalogo`
 * (false por padrão, igual ao comportamento anterior).
 *
 * NUNCA atualiza produto existente — cada item desta importação só pode
 * resultar em criação ou falha, nunca em update. Linhas são inseridas uma a
 * uma: se uma falhar, as outras continuam, e o resumo final lista quantas
 * foram criadas e quais falharam (com o motivo).
 */
export async function POST(request: Request) {
  const serverClient = createServerComponentClient({ cookies })
  const { data: { user } } = await serverClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const companyId = await resolveCompanyIdForUser(user.id)
  if (!companyId) return NextResponse.json({ error: 'Empresa não encontrada para este usuário' }, { status: 404 })

  const body = await request.json().catch(() => null)
  const items: ImportItem[] = Array.isArray(body?.items) ? body.items : []

  if (items.length === 0) {
    return NextResponse.json({ error: 'Nenhum item para importar.' }, { status: 400 })
  }
  if (items.length > MAX_ITEMS) {
    return NextResponse.json({ error: `Máximo de ${MAX_ITEMS} produtos por importação.` }, { status: 413 })
  }

  if (body?.publicarCatalogo !== undefined && typeof body.publicarCatalogo !== 'boolean') {
    return NextResponse.json({ error: 'publicarCatalogo deve ser true ou false.' }, { status: 400 })
  }
  const publicarCatalogo: boolean = body?.publicarCatalogo === true

  const db = supabaseAdmin as any
  const falhas: FalhaImportacao[] = []
  let criados = 0

  // Um insert por linha (não em lote): uma falha nunca impede as demais, e
  // cada erro fica associado exatamente à linha que causou — um insert em
  // lote só teria "deu erro" sem apontar qual item.
  for (const item of items) {
    const nome = typeof item?.nome === 'string' ? item.nome.trim() : ''
    const preco = typeof item?.preco === 'number' && Number.isFinite(item.preco) ? item.preco : null
    const descricao = typeof item?.descricao === 'string' && item.descricao.trim() ? item.descricao : null
    const linha = typeof item?.linha === 'number' ? item.linha : 0

    if (!nome) {
      falhas.push({ linha, nome: nome || '(sem nome)', motivo: 'Nome em branco.' })
      continue
    }
    if (preco === null || preco < 0) {
      falhas.push({ linha, nome, motivo: 'Preço inválido ou em branco.' })
      continue
    }

    const { error } = await db
      .from('products')
      .insert({
        company_id: companyId,
        name: nome,
        description: descricao,
        final_price: preco,
        is_published_catalog: publicarCatalogo,
      })

    if (error) {
      falhas.push({ linha, nome, motivo: error.message })
    } else {
      criados++
    }
  }

  return NextResponse.json({ criados, falhas })
}
