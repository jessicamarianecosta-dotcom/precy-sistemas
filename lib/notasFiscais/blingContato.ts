import { supabaseAdmin } from '@/lib/supabase/admin'
import { buscarContatoPorDocumento, criarContatoNoBling } from '@/lib/notasFiscais/blingClient'
import { isPessoaJuridica, inferContribuinte, type CustomerFiscalData } from '@/lib/notasFiscais/fieldMapping'

/**
 * Resolve o `id` do contato na CONTA BLING correspondente a um cliente do
 * Precy+ — necessário para criar a conta a receber da nota avulsa
 * (`POST /contas/receber` exige `contato.{id}` de um contato já existente
 * na conta Bling, nunca o id do cliente do Precy+; ver blingClient.ts).
 *
 * Ordem de resolução:
 * 1. `customers.bling_contact_id` já salvo de uma emissão anterior deste
 *    mesmo cliente (evita nova busca/criação a cada nota) — migration
 *    notas_fiscais_pagamento_logistica.sql.
 * 2. Busca na conta Bling por CPF/CNPJ (`GET /contatos?numeroDocumento=`).
 *    Se achar, salva o id encontrado em `customers.bling_contact_id` pra
 *    próxima vez e devolve.
 * 3. Não achou: cria um contato novo na conta Bling
 *    (`POST /contatos`) com os dados fiscais já cadastrados no Precy+,
 *    salva o id criado e devolve.
 *
 * Nunca inventa um id — se a criação falhar (ex.: CPF/CNPJ inválido pro
 * Bling), propaga o erro pra quem chamou decidir (a rota de criação da
 * nota trata isso como falha não-fatal: a nota já foi criada, só a conta
 * a receber desta parcela fica sem gerar).
 */
export async function resolveOrCreateBlingContactId(
  accessToken: string,
  companyId: string,
  customer: CustomerFiscalData,
): Promise<number> {
  const { data: row } = await (supabaseAdmin.from('customers') as any)
    .select('bling_contact_id')
    .eq('id', customer.id)
    .eq('company_id', companyId)
    .maybeSingle()

  if (row?.bling_contact_id) return Number(row.bling_contact_id)

  if (customer.cpf_cnpj) {
    const found: any = await buscarContatoPorDocumento(accessToken, customer.cpf_cnpj)
    const existing = (found?.data ?? [])[0]
    if (existing?.id) {
      await salvarBlingContactId(companyId, customer.id, existing.id)
      return Number(existing.id)
    }
  }

  const created: any = await criarContatoNoBling(accessToken, {
    nome: customer.name,
    situacao: 1,
    // Bug real encontrado em produção (ver comentário de isPessoaJuridica
    // em fieldMapping.ts): comparar direto com 'juridica' nunca batia com
    // o que o cadastro de cliente realmente salva ('pj'/'pf').
    tipo: isPessoaJuridica(customer) ? 'J' : 'F',
    numeroDocumento: customer.cpf_cnpj || undefined,
    ie: customer.inscricao_estadual || undefined,
    // `indicadorIe` confirmado no schema oficial (ContatosDadosDTO) em
    // 2026-12-07 — mesmo código 1/2/9 do `contribuinte` da NF-e (ver
    // inferContribuinte), só com nome de campo diferente neste recurso.
    indicadorIe: inferContribuinte(customer),
    endereco: customer.street
      ? {
          geral: {
            endereco: customer.street,
            numero: customer.number || undefined,
            bairro: customer.neighborhood || undefined,
            municipio: customer.city || undefined,
            uf: customer.state || undefined,
            cep: customer.zip_code || undefined,
          },
        }
      : undefined,
  })

  const createdId = created?.data?.id
  if (!createdId) {
    throw new Error('O Bling não devolveu um id ao cadastrar o destinatário como contato.')
  }

  await salvarBlingContactId(companyId, customer.id, createdId)
  return Number(createdId)
}

async function salvarBlingContactId(companyId: string, customerId: string, blingContactId: number) {
  await (supabaseAdmin.from('customers') as any)
    .update({ bling_contact_id: String(blingContactId) })
    .eq('id', customerId)
    .eq('company_id', companyId)
}
