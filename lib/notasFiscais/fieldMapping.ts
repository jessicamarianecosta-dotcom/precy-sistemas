/**
 * Mapeamento Pedido/Cliente/Produtos (Precy+) → payload de NF-e (Bling
 * API v3) + detecção de campos obrigatórios que ainda faltam no cadastro.
 *
 * Nomes e obrigatoriedade de campo abaixo foram confirmados contra o
 * schema oficial (NotasFiscaisDadosBaseDTO/DadosPostDTO/ContatoDTO/
 * ContatoEnderecoDTO/ItemDTO/NaturezaOperacaoDTO) em
 * developer.bling.com.br em 2026-11-20 — ver lib/notasFiscais/README.md
 * para o que ainda depende de uma conta Bling real conectada (sobretudo
 * a existência de naturezas de operação já cadastradas na conta e a
 * aceitação do `contribuinte` derivado abaixo). `buildNfePayload` nunca
 * é chamado sem passar primeiro por `getMissingFields` na tela de
 * revisão.
 *
 * Mudanças de schema confirmadas em relação à primeira versão desta
 * implementação (que usava nomes de campo supostos, nunca validados):
 * - `naturezaOperacao` é um OBJETO `{ id }` referenciando um registro já
 *   cadastrado na conta Bling (GET /naturezas-operacoes) — nunca uma
 *   string livre. Não existe endpoint para criar um pela API v3 de NF-e;
 *   a usuária precisa ter (ou cadastrar manualmente no Bling) uma
 *   natureza de operação com a descrição esperada.
 * - NCM do item é `classificacaoFiscal`, não `ncm`.
 * - Não existe campo de CFOP no item da NF-e — o CFOP é resolvido pelo
 *   Bling a partir da natureza de operação escolhida, não enviado por
 *   nós por item.
 * - O item exige `codigo` (código/SKU do produto) — campo obrigatório
 *   que a primeira versão desta implementação não enviava.
 * - `contato.contribuinte` (1 Contribuinte do ICMS / 2 Isento / 9 Não
 *   contribuinte) é obrigatório e não existia na primeira versão.
 * - Não existe `codigoMunicipio`/IBGE no endereço do contato da NF-e —
 *   campo removido daqui (a primeira versão exigia e não deveria).
 * - `numero` e `dataOperacao` são obrigatórios no nível raiz da nota —
 *   a primeira versão não enviava nenhum dos dois.
 */

export interface MissingField {
  field: string
  label: string
  where: 'empresa' | 'cliente' | 'produto'
  productName?: string
}

/**
 * Dados da EMPRESA EMITENTE (cnpj, inscrição estadual, regime
 * tributário, endereço) não entram em nenhum lugar deste arquivo: a
 * referência oficial do POST /nfe não tem campo de emitente — a nota é
 * emitida em nome da própria conta Bling autenticada, cujo cadastro de
 * empresa (CNPJ/IE/regime/endereço) vive inteiramente do lado do Bling
 * (Cadastros → Empresas), fora do alcance desta API. Os campos
 * `companies.inscricao_estadual`/`regime_tributario` (migration
 * notas_fiscais_module.sql) continuam existindo no cadastro do Precy+
 * para referência/exibição da usuária, mas não bloqueiam mais a criação
 * da nota aqui — o que de fato bloqueia é a conta Bling conectada não
 * estar com seu próprio cadastro de empresa completo, algo que só se
 * descobre tentando criar a nota (o erro do Bling vem cru pra UI).
 */

export interface CustomerFiscalData {
  id: string
  name: string
  cpf_cnpj: string | null
  person_type: string | null
  street: string | null
  number: string | null
  neighborhood: string | null
  city: string | null
  state: string | null
  zip_code: string | null
  inscricao_estadual: string | null
  /** '1' Contribuinte do ICMS / '2' Isento / '9' Não contribuinte — ver inferContribuinte. */
  contribuinte_icms: string | null
}

/**
 * Pessoa jurídica ou física — ÚNICO lugar que decide isso, usado por
 * `buildNfePayload` (`tipoPessoa`), `resolveOrCreateBlingContactId` (`tipo`
 * do contato Bling) e `getMissingFields`/`inferContribuinte` abaixo.
 *
 * Bug real encontrado em produção (pedido PED-1372, cliente INGA VEICULOS
 * LTDA): as duas primeiras chamadas acima faziam
 * `customer.person_type === 'juridica'` direto, mas o cadastro de cliente
 * (app/(dashboard)/clientes/page.tsx) salva `'pf'`/`'pj'`, nunca
 * `'fisica'`/`'juridica'` — então TODO cliente pessoa jurídica cadastrado
 * pela tela normal de clientes estava sendo enviado ao Bling como pessoa
 * física (`tipoPessoa: 'F'`), o que pode ter contribuído para a SEFAZ
 * rejeitar a nota desse pedido com "232 - IE do destinatário não
 * informada". Produção tem os dois valores histórico (`'fisica'`/
 * `'juridica'`) e os novos (`'pf'`/`'pj'`) misturados, então aceita ambos
 * — e, sem `person_type` nenhum salvo (cliente antigo), cai pro mesmo
 * fallback por tamanho de documento já usado em
 * CompletarDestinatarioModal.tsx.
 */
export function isPessoaJuridica(customer: Pick<CustomerFiscalData, 'person_type' | 'cpf_cnpj'>): boolean {
  if (customer.person_type === 'pj' || customer.person_type === 'juridica') return true
  if (customer.person_type === 'pf' || customer.person_type === 'fisica') return false
  return (customer.cpf_cnpj ?? '').replace(/\D/g, '').length > 11
}

export interface OrderItemFiscalData {
  id: string
  name: string | null
  quantity: number
  unit_price: number
  unit: string | null
  /** SKU da variação do pedido, senão o id do produto — vira `codigo` (obrigatório) na NF-e. */
  code: string
  product_ncm: string | null
}

export function getMissingFields(
  customer: CustomerFiscalData,
  items: OrderItemFiscalData[],
): MissingField[] {
  const missing: MissingField[] = []

  if (!customer.cpf_cnpj) missing.push({ field: 'cpf_cnpj', label: 'CPF/CNPJ do cliente', where: 'cliente' })
  if (!customer.street || !customer.city || !customer.state || !customer.zip_code) {
    missing.push({ field: 'endereco_cliente', label: 'Endereço completo do cliente', where: 'cliente' })
  }
  // bairro é obrigatório no schema oficial (NotasFiscaisContatoEnderecoDTO.required)
  if (!customer.neighborhood) missing.push({ field: 'bairro_cliente', label: 'Bairro do cliente', where: 'cliente' })

  // Cliente pessoa jurídica sem a situação perante o ICMS definida — ver
  // inferContribuinte logo abaixo. Só bloqueia PJ: pra pessoa física o
  // valor é sempre "não contribuinte" (9), sem ambiguidade nenhuma.
  if (isPessoaJuridica(customer)) {
    if (!customer.contribuinte_icms) {
      missing.push({ field: 'contribuinte_icms_cliente', label: 'Situação do cliente perante o ICMS (Contribuinte/Isento/Não contribuinte)', where: 'cliente' })
    } else if (customer.contribuinte_icms === '1' && !customer.inscricao_estadual) {
      missing.push({ field: 'inscricao_estadual_cliente', label: 'Inscrição Estadual do cliente', where: 'cliente' })
    }
  }

  for (const item of items) {
    if (!item.product_ncm) {
      missing.push({ field: 'ncm', label: 'NCM do produto', where: 'produto', productName: item.name ?? undefined })
    }
  }

  return missing
}

/**
 * `contribuinte` (obrigatório em NotasFiscaisContatoDTO): 1 Contribuinte
 * do ICMS / 2 Contribuinte isento / 9 Não contribuinte.
 *
 * Cliente pessoa física: sempre 9, sem ambiguidade. Cliente pessoa
 * jurídica: usa `customers.contribuinte_icms`, que `getMissingFields`
 * acima já garante estar preenchido antes de chegar aqui (nunca inventa
 * "não contribuinte" por omissão pra PJ — foi exatamente essa suposição
 * que contribuiu pra SEFAZ rejeitar a nota do pedido PED-1372 com "232 -
 * IE do destinatário não informada").
 */
export function inferContribuinte(customer: CustomerFiscalData): 1 | 2 | 9 {
  if (!isPessoaJuridica(customer)) return 9
  if (customer.contribuinte_icms === '1') return 1
  if (customer.contribuinte_icms === '2') return 2
  return 9
}

/**
 * Campos opcionais da nota. Confirmados contra NotasFiscaisDadosPostDTO em
 * developer.bling.com.br (verificado em 2026-11-23 direto no openapi.json
 * da referência oficial) **e, nesta revisão (2026-11-29), cruzados
 * independentemente contra o código-fonte da SDK TypeScript não-oficial
 * mais completa da API v3 (github.com/AlexandreBellas/bling-erp-api-js,
 * `src/entities/nfes/interfaces/create.interface.ts`)** — essa segunda
 * fonte confirmou que a revisão anterior estava ERRADA em dois pontos:
 * `transporte` (transportador/volumes/veículo/frete) e `intermediador`
 * EXISTEM de fato em `POST /nfe` e foram adicionados abaixo. Continua
 * confirmado que NÃO existem no payload de NF-e (nem na SDK de
 * referência, nem no schema oficial): série e vendedor (somente leitura —
 * vêm do retorno da API), consumidor final e unidade de negócio (só nos
 * DTOs de Pedido de Venda/Orçamento), indicador de presença e código do
 * regime tributário, "pessoas autorizadas a acessar o XML" e retenções —
 * nenhum desses tem campo em `ICreateBody`/`NotasFiscaisDadosPostDTO`, e
 * por isso continuam de fora da tela (ver NotaFiscalLogisticaForm.tsx e
 * NotaFiscalPagamentoForm.tsx para onde a tela documenta essa ausência
 * para a usuária, em vez de simplesmente omitir sem explicação).
 *
 * `formaPagamento` por parcela (NOVO nesta revisão) É real — referencia
 * um registro de `GET /formas-pagamentos` já cadastrado na conta Bling,
 * mesmo padrão de `naturezaOperacao`. "Categoria financeira" também é
 * real, mas NÃO existe em `NotasFiscaisParcelaDTO` — vive na conta a
 * receber que o Bling associa à parcela, um recurso separado
 * (`POST /contas/receber`). Por isso a seção de Pagamento da nota avulsa
 * cria essa conta a receber à parte, depois da nota (ver
 * app/api/notas-fiscais/avulsa/route.ts e lib/notasFiscais/blingContato.ts).
 */
export interface NfeExtraFields {
  /** 1 Normal, 2 Complementar, 3 Ajuste, 4 Devolução, 5 Crédito, 6 Débito. */
  finalidade?: 1 | 2 | 3 | 4 | 5 | 6
  /** Obrigatório (código de 2 dígitos) quando finalidade é 5 ou 6. */
  tipoNota?: string
  /** Texto livre da nota — único campo de observação que existe no schema (não são 3 campos como a tela do Bling mostra). */
  observacoes?: string
  seguro?: number
  despesas?: number
  desconto?: number
  /**
   * Cada parcela aceita data/valor/observações/forma de pagamento (`{id}`,
   * referenciando um registro de `GET /formas-pagamentos` da conta Bling —
   * é esse cadastro que distingue Boleto/Pix/Dinheiro/etc., exatamente
   * como a tela do Bling faz; nunca inventamos um enum fixo de formas).
   */
  parcelas?: Array<{ data: string; valor: number; observacoes?: string; formaPagamentoId?: number }>
  /**
   * Transportador/volumes — confirmado em `ICreateBody.transporte` (ver
   * comentário acima). `fretePorConta`: 0 CIF (remetente), 1 FOB
   * (destinatário), 2 terceiros, 3 transporte próprio do remetente,
   * 4 transporte próprio do destinatário, 9 sem ocorrência de transporte.
   */
  transporte?: {
    fretePorConta?: 0 | 1 | 2 | 3 | 4 | 9
    frete?: number
    veiculo?: { placa?: string; uf?: string; marca?: string }
    transportador?: {
      nome: string
      numeroDocumento?: string
      ie?: string
      endereco?: { endereco?: string; municipio?: string; uf?: string }
    }
    volume?: {
      quantidade?: number
      /** 1 Outro(s), 2 Volume(s), 3 Unidade(s), 4 Caixa(s), 5 Pacote(s), 6 Envelope(s), 7 Pallet(s), 8 Saco(s). */
      especie?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
      numero?: string
      pesoBruto?: number
      pesoLiquido?: number
    }
  }
  /** Intermediador da venda (marketplace) — confirmado em `ICreateBody.intermediador`. */
  intermediador?: { cnpj: string; nomeUsuario: string }
}

export function buildNfePayload(params: {
  customer: CustomerFiscalData
  items: OrderItemFiscalData[]
  naturezaOperacaoId: number
  orderNumber: string
  extras?: NfeExtraFields
}): Record<string, unknown> {
  const { customer, items, naturezaOperacaoId, orderNumber, extras } = params

  const payload: Record<string, unknown> = {
    tipo: 1, // 1 = saída (venda) — Precy+ só emite notas de venda, nunca de entrada
    numero: orderNumber,
    // formato "yyyy-MM-dd HH:mm:ss", confirmado no schema oficial (dataOperacao)
    dataOperacao: new Date().toISOString().slice(0, 19).replace('T', ' '),
    naturezaOperacao: { id: naturezaOperacaoId },
    numeroPedidoLoja: orderNumber,
    contato: {
      nome: customer.name,
      numeroDocumento: customer.cpf_cnpj,
      tipoPessoa: isPessoaJuridica(customer) ? 'J' : 'F',
      contribuinte: inferContribuinte(customer),
      // `ie` confirmado no schema oficial (NotasFiscaisContatoDTO, campo
      // irmão de `contribuinte`/`numeroDocumento`) em 2026-12-07, direto
      // no openapi.json servido por developer.bling.com.br — só enviado
      // quando o cliente tem Inscrição Estadual cadastrada (PF e PJ
      // isenta/não contribuinte nunca têm).
      ...(customer.inscricao_estadual ? { ie: customer.inscricao_estadual } : {}),
      endereco: {
        endereco: customer.street,
        numero: customer.number,
        bairro: customer.neighborhood,
        cep: customer.zip_code,
        municipio: customer.city,
        uf: customer.state,
        // Sem codigoMunicipio/IBGE: NotasFiscaisContatoEnderecoDTO não tem esse campo.
      },
    },
    itens: items.map(item => ({
      codigo: item.code,
      descricao: item.name ?? 'Item',
      unidade: item.unit || 'UN',
      quantidade: item.quantity,
      valor: item.unit_price,
      tipo: 'P', // P = Produto (nunca S/Serviço — Precy+ só emite NF-e de produto neste módulo)
      classificacaoFiscal: item.product_ncm, // NCM — nome de campo oficial, não "ncm"
      // Sem campo de CFOP no item: o Bling resolve o CFOP pela natureza de operação escolhida.
    })),
  }

  if (extras?.finalidade) payload.finalidade = extras.finalidade
  if ((extras?.finalidade === 5 || extras?.finalidade === 6) && extras.tipoNota) {
    payload.tipoNota = extras.tipoNota
  }
  if (extras?.observacoes) payload.observacoes = extras.observacoes
  if (extras?.seguro != null) payload.seguro = extras.seguro
  if (extras?.despesas != null) payload.despesas = extras.despesas
  if (extras?.desconto != null) payload.desconto = extras.desconto
  if (extras?.parcelas && extras.parcelas.length > 0) {
    payload.parcelas = extras.parcelas.map(p => ({
      data: p.data,
      valor: p.valor,
      ...(p.observacoes ? { observacoes: p.observacoes } : {}),
      ...(p.formaPagamentoId ? { formaPagamento: { id: p.formaPagamentoId } } : {}),
    }))
  }
  if (extras?.transporte) {
    const t = extras.transporte
    const transporte: Record<string, unknown> = {}
    if (t.fretePorConta != null) transporte.fretePorConta = t.fretePorConta
    if (t.frete != null) transporte.frete = t.frete
    if (t.veiculo && (t.veiculo.placa || t.veiculo.uf || t.veiculo.marca)) transporte.veiculo = t.veiculo
    if (t.transportador?.nome) transporte.transportador = t.transportador
    if (t.volume && Object.values(t.volume).some(v => v != null && v !== '')) transporte.volume = t.volume
    if (Object.keys(transporte).length > 0) payload.transporte = transporte
  }
  if (extras?.intermediador?.cnpj && extras.intermediador?.nomeUsuario) {
    payload.intermediador = extras.intermediador
  }

  return payload
}
