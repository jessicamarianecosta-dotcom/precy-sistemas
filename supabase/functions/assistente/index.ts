// index.ts — Supabase Edge Function "assistente"
// Precy Assistente — cabecinha de IA
// Ações: responder | transcrever | cadastrar_por_voz | listar_produtos | salvar_produto | editar_produto | excluir_produto | listar_treinamento | adicionar_treinamento | excluir_treinamento | carregar_regras_gerais | salvar_regras_gerais | listar_clientes | salvar_cliente | editar_cliente | excluir_cliente | comando_bolha | perguntar_bolha | criar_pedido_bolha | listar_comandos_bolha | listar_precos_especiais | salvar_preco_especial | excluir_preco_especial
//
// PREÇO POR METRO: produto com tipo_cobranca = "metro" cobra por m² (preco_m2),
// respeitando um valor mínimo (minimo_valor) e arredondando pra cima até o
// próximo múltiplo de 5 quando o valor bruto fica acima do mínimo — ver
// arredondarMultiploDe5ParaCima()/calcularPrecoPorMetro(). Uma cliente pode
// ter um preco_m2 especial por material, guardado em "precos_especiais"
// (cliente_id + produto_id), que sempre vence o preço padrão do produto.
//
// SEGURANÇA: verify_jwt está DESLIGADO neste deploy porque o Authorization
// enviado pelo painel não é mais um JWT deste projeto — é o access_token da
// sessão do Precy+. A validação é feita manualmente em validarSessaoPrecy():
// toda chamada precisa de um access_token válido do Precy cujo e-mail seja
// exatamente EMAIL_AUTORIZADO. A apikey do gateway continua sendo exigida
// pelo Kong normalmente (ela nunca é usada como autorização de quem chama).

const GROQ_API_KEY = Deno.env.get("GROQ_API_KEY");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");

const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";

// Projeto Supabase do Precy+ — usado para validar a sessão de quem chama E
// (ações da Bolha) para ler/escrever pedidos e clientes do Precy+ em nome
// dela mesma, com o próprio access_token (nunca com chave de serviço —
// assim o RLS do Precy+ já garante que só a conta dela é afetada).
const PRECY_URL = "https://xtisgwnxvyygtswlldvi.supabase.co";
const PRECY_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh0aXNnd254dnl5Z3Rzd2xsZHZpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA1MzEzNjYsImV4cCI6MjA5NjEwNzM2Nn0.mkHD_xf1SgFpkSEadqnl3gt4rv_Q1SGI4Jvv54g_y-I";
const EMAIL_AUTORIZADO = "jessicamarianecosta@gmail.com";

// Empresa "Lumilife Comunicação Visual" (conta da Jéssica) no Precy+ — é
// nela que os pedidos criados pela bolha entram.
const PRECY_COMPANY_ID = "d8849d4d-5d09-4c87-b6df-44d1f0d8b7ad";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Produto = {
  id?: string;
  nome: string;
  preco?: string | null;
  variacoes?: string | null;
  opcoes?: string | null;
  minimo?: string | null;
  prazo?: string | null;
  regras?: string | null;
  categoria?: string | null;
  // Cobrança por metro quadrado (ver cabeçalho do arquivo).
  tipo_cobranca?: string | null; // "fixo" (padrão) | "metro"
  preco_m2?: number | string | null;
  minimo_valor?: number | string | null;
};

const NOME_REGRAS_GERAIS = "Regras gerais de venda";

const CATEGORIAS_VALIDAS = [
  "Adesivos e etiquetas",
  "Panfletos e cartões",
  "Comunicação visual",
  "Papelaria personalizada",
  "Brindes e kits",
  "Vestuário e DTF",
  "Canecas",
  "Garrafas e copos",
  "Sacolas e embalagens",
  "Serviços e digitais",
];

const INFO_LOJA = `
Loja: LumiLife Comunicação Visual — Rua Lupionópolis 1473, Curitiba/PR. Segunda a sexta, 09:00 às 18:00. Envio para todo o Brasil. WhatsApp: 41 92003-1135. Loja online: https://www.precyplus.com.br/loja/lumilife
`.trim();

const MAPA_ALTERNATIVAS = `
Mapa de alternativas (quando a cliente pede algo que a loja não faz, sugerir a alternativa):
- Convite em acrílico → convite em papel perolado com tag e lacre (sugerir junto as tags do kit festa).
`.trim();

const REGRAS_GERAIS_FIXAS = `
Regras que nunca quebram:
1. Nunca inventar preço. Se não está na base, preparar o rascunho e marcar precisa_jessica = true.
2. Nunca confirmar pagamento por print de comprovante. Só vale quando o valor entra na conta.
3. Cliente marcada "eu atendo": a IA não responde nada.
4. Se perguntarem se é robô, responder honestamente que é o assistente da LumiLife.
5. Localização é sempre Curitiba/PR.
`.trim();

const PRODUTOS_RESERVA: Produto[] = [
  { nome: "Sacola Personalizada em Papel", preco: "a partir de R$ 1,90 a R$ 2,28 conforme as opções", variacoes: "Papel 230g e 180g; tamanhos MINI a GG", minimo: "5 un", prazo: "4 dias úteis", regras: "Vai desmontada; a montagem é por conta do cliente." },
  { nome: "Tags Personalizadas em Papel", preco: "a partir de R$ 30,00 a R$ 30,90 conforme as opções", variacoes: "Vários tamanhos e gramaturas", minimo: "10 un", prazo: "4 dias úteis" },
  { nome: "Caixinha", regras: "NÃO é produto avulso: só acompanha kit/caneca. Se pedirem, dizer que confirma com a responsável." },
  { nome: "Kit festa (sacola + tag + caixinha)", regras: "Preço ainda não definido: nunca informar valor e marcar precisa_jessica = true." },
  { nome: "Cartinha de Natal + envelope", preco: "R$ 5,00", regras: "Acima de 100 un: valores especiais. Vai desmontado." },
  { nome: "Mini sacolinha com alça (Natal)", preco: "R$ 2,10", regras: "Acima de 100 un: valores especiais. Vai desmontado." },
  { nome: "Sacolinha alça vazada (Natal)", preco: "R$ 2,10", regras: "Acima de 100 un: valores especiais. Vai desmontado." },
  { nome: "Caixinhas 6x6 (Natal e Maletinha)", preco: "R$ 2,10", regras: "Acima de 100 un: valores especiais. Vai desmontado." },
  { nome: "Livro de colorir de Natal (digital)", preco: "R$ 8,90", regras: "Produto digital, vendido na loja online." },
];

const MAPA_CATEGORIAS: Record<string, string[]> = {
  "Adesivos e etiquetas": ["adesivo", "adesivos", "etiqueta", "etiquetas", "lacre", "vinil", "holografico"],
  "Panfletos e cartões": ["panfleto", "folder", "flyer", "cartao", "cartoes", "visita", "agradecimento"],
  "Comunicação visual": ["banner", "faixa", "lona", "placa", "cavalete"],
  "Vestuário e DTF": ["camiseta", "dtf", "textil"],
  "Papelaria personalizada": ["agenda", "caderno", "calendario", "bloco", "tag", "tags", "etiqueta escolar"],
  "Brindes e kits": ["caneta", "botton", "credencial", "cracha", "marca pagina", "pulseira"],
  Canecas: ["caneca", "mule"],
  "Garrafas e copos": ["garrafa", "termico", "porta-copo", "porta copo", "copo"],
  "Serviços e digitais": ["plastificacao", "polaseal", "livro de colorir", "colorir"],
  "Sacolas e embalagens": ["sacola", "cartinha", "caixinha", "embalagem"],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// Valida o access_token do Precy enviado no Authorization. Só passa se o
// e-mail da sessão for exatamente EMAIL_AUTORIZADO. Devolve também o token
// em si, pra ações que precisam falar com o Precy+ EM NOME dela (RLS).
async function validarSessaoPrecy(
  req: Request
): Promise<{ ok: boolean; email?: string; token?: string; userId?: string }> {
  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return { ok: false };

  try {
    const resp = await fetch(`${PRECY_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: PRECY_ANON_KEY,
      },
    });
    if (!resp.ok) return { ok: false };
    const usuario = await resp.json();
    if (usuario?.email && usuario.email === EMAIL_AUTORIZADO) {
      return { ok: true, email: usuario.email, token, userId: usuario.id };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

function obterChaveServico(): { chave: string | null; origem: string } {
  const legado = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legado) return { chave: legado, origem: "SUPABASE_SERVICE_ROLE_KEY" };

  const bruto = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (!bruto) return { chave: null, origem: "nenhuma variavel encontrada" };

  try {
    const parsed = JSON.parse(bruto);
    const lista = Array.isArray(parsed) ? parsed : parsed?.keys;
    if (Array.isArray(lista)) {
      const ativa = lista.find((k: any) => k && k.disabled !== true && typeof k.api_key === "string");
      if (ativa) return { chave: ativa.api_key, origem: "SUPABASE_SECRET_KEYS (lista .keys)" };
    }
    if (parsed && typeof parsed === "object") {
      const valores = Object.values(parsed).filter((v) => typeof v === "string") as string[];
      if (valores.length > 0) return { chave: valores[0], origem: "SUPABASE_SECRET_KEYS (dicionario)" };
    }
    return { chave: null, origem: `SUPABASE_SECRET_KEYS presente mas formato nao reconhecido: ${bruto.slice(0, 120)}` };
  } catch (e) {
    return { chave: null, origem: `SUPABASE_SECRET_KEYS presente mas JSON invalido: ${e instanceof Error ? e.message : String(e)}` };
  }
}

function formatarLinhaProduto(p: Produto): string {
  const partes: string[] = [`- ${p.nome}`];
  if (p.tipo_cobranca === "metro") {
    partes.push(`Cobrança: por m² (R$ ${Number(p.preco_m2 ?? 0).toFixed(2)}/m², mínimo R$ ${Number(p.minimo_valor ?? 0).toFixed(2)})`);
  }
  if (p.preco) partes.push(`Preço: ${p.preco}`);
  if (p.variacoes) partes.push(`Variações: ${p.variacoes}`);
  if (p.opcoes) partes.push(`Opções: ${p.opcoes}`);
  if (p.minimo) partes.push(`Mínimo: ${p.minimo}`);
  if (p.prazo) partes.push(`Prazo: ${p.prazo}`);
  if (p.regras) partes.push(`Regras: ${p.regras}`);
  return partes.join(" | ");
}

function formatarProdutos(produtos: Produto[]): string {
  if (!produtos.length) return "(nenhum produto cadastrado)";
  return produtos.map(formatarLinhaProduto).join("\n");
}

function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function detectarCategoria(mensagem: string): string | null {
  const texto = normalizar(mensagem);
  let melhorCategoria: string | null = null;
  let melhorPontuacao = 0;

  for (const [categoria, palavras] of Object.entries(MAPA_CATEGORIAS)) {
    let pontuacao = 0;
    for (const palavra of palavras) {
      if (texto.includes(normalizar(palavra))) pontuacao++;
    }
    if (pontuacao > melhorPontuacao) {
      melhorPontuacao = pontuacao;
      melhorCategoria = categoria;
    }
  }

  return melhorPontuacao > 0 ? melhorCategoria : null;
}

// Palavras curtas demais pra ajudar a casar produto (preposições etc.) —
// ficam de fora mesmo com o limite mínimo baixo, que existe só pra deixar
// passar tamanhos/siglas tipo "a5", "a4", "dtf".
const STOPWORDS_BUSCA = new Set([
  "de", "da", "do", "um", "uma", "uns", "umas", "os", "as", "na", "no", "em",
  "por", "com", "pra", "para", "e", "ou", "ao", "aos", "às", "as", "lo", "la",
]);

function selecionarPorPalavras(mensagem: string, produtos: Produto[], limite: number): Produto[] {
  const palavrasMsg = normalizar(mensagem)
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 2 && !STOPWORDS_BUSCA.has(p));

  if (palavrasMsg.length === 0) return [];

  const pontuados = produtos.map((p) => {
    const textoProduto = normalizar(`${p.nome} ${p.variacoes ?? ""}`);
    let pontuacao = 0;
    for (const palavra of palavrasMsg) {
      if (textoProduto.includes(palavra)) pontuacao++;
    }
    return { produto: p, pontuacao };
  });

  return pontuados
    .filter((p) => p.pontuacao > 0)
    .sort((a, b) => b.pontuacao - a.pontuacao)
    .slice(0, limite)
    .map((p) => p.produto);
}

function selecionarProdutosParaPrompt(
  mensagem: string,
  todosAtivos: Produto[]
): { selecionados: Produto[]; modo: string } {
  const regrasGerais = todosAtivos.filter((p) => p.nome === NOME_REGRAS_GERAIS);
  const semRegras = todosAtivos.filter((p) => p.nome !== NOME_REGRAS_GERAIS);

  const categoria = detectarCategoria(mensagem);
  if (categoria) {
    const daCategoria = semRegras.filter((p) => p.categoria === categoria).slice(0, 10);
    if (daCategoria.length > 0) {
      return { selecionados: [...daCategoria, ...regrasGerais], modo: `categoria:${categoria}` };
    }
  }

  const porPalavras = selecionarPorPalavras(mensagem, semRegras, 6);
  if (porPalavras.length > 0) {
    return { selecionados: [...porPalavras, ...regrasGerais], modo: "palavras-chave" };
  }

  const apenasNomes = semRegras.map((p) => ({ nome: p.nome }));
  return { selecionados: [...apenasNomes, ...regrasGerais], modo: "somente-nomes" };
}

type ResultadoBusca = {
  produtos: Produto[];
  status: number | null;
  erro: string | null;
};

async function buscarProdutosAtivos(): Promise<ResultadoBusca> {
  if (!SUPABASE_URL) {
    return { produtos: PRODUTOS_RESERVA, status: null, erro: "SUPABASE_URL nao definido no ambiente da funcao" };
  }

  const { chave: chaveServico, origem } = obterChaveServico();
  if (!chaveServico) {
    return { produtos: PRODUTOS_RESERVA, status: null, erro: `Nenhuma chave de servico disponivel (${origem})` };
  }

  try {
    const url = `${SUPABASE_URL}/rest/v1/produtos?ativo=eq.true&select=id,nome,preco,variacoes,opcoes,minimo,prazo,regras,categoria,tipo_cobranca,preco_m2,minimo_valor`;
    const resp = await fetch(url, {
      headers: {
        apikey: chaveServico,
        Authorization: `Bearer ${chaveServico}`,
      },
    });

    if (!resp.ok) {
      const corpoErro = await resp.text();
      return { produtos: PRODUTOS_RESERVA, status: resp.status, erro: `(${origem}) ${corpoErro.slice(0, 300)}` };
    }

    const data = await resp.json();
    if (!Array.isArray(data) || data.length === 0) {
      return { produtos: PRODUTOS_RESERVA, status: resp.status, erro: `(${origem}) resposta vazia ou invalida` };
    }

    return { produtos: data as Produto[], status: resp.status, erro: null };
  } catch (e) {
    return { produtos: PRODUTOS_RESERVA, status: null, erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// Chamada genérica à tabela "produtos" usando a service role (CRUD do painel).
async function chamarRestProdutos(
  caminho: string,
  opcoes: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ ok: boolean; status: number | null; erro: string | null; dados: any }> {
  if (!SUPABASE_URL) {
    return { ok: false, status: null, erro: "SUPABASE_URL nao definido no ambiente da funcao", dados: null };
  }
  const { chave, origem } = obterChaveServico();
  if (!chave) {
    return { ok: false, status: null, erro: `Nenhuma chave de servico disponivel (${origem})`, dados: null };
  }

  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/produtos${caminho}`, {
      method: opcoes.method ?? "GET",
      headers: {
        apikey: chave,
        Authorization: `Bearer ${chave}`,
        "Content-Type": "application/json",
        ...(opcoes.headers || {}),
      },
      body: opcoes.body,
    });

    const status = resp.status;
    const texto = await resp.text();

    if (!resp.ok) {
      return { ok: false, status, erro: `(${origem}) ${texto.slice(0, 300)}`, dados: null };
    }

    let dados: any = null;
    if (texto) {
      try {
        dados = JSON.parse(texto);
      } catch {
        dados = texto;
      }
    }
    return { ok: true, status, erro: null, dados };
  } catch (e) {
    return { ok: false, status: null, erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}`, dados: null };
  }
}

// Chamada genérica à tabela "clientes" usando a service role (CRUD do painel).
async function chamarRestClientes(
  caminho: string,
  opcoes: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ ok: boolean; status: number | null; erro: string | null; dados: any }> {
  if (!SUPABASE_URL) {
    return { ok: false, status: null, erro: "SUPABASE_URL nao definido no ambiente da funcao", dados: null };
  }
  const { chave, origem } = obterChaveServico();
  if (!chave) {
    return { ok: false, status: null, erro: `Nenhuma chave de servico disponivel (${origem})`, dados: null };
  }

  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/clientes${caminho}`, {
      method: opcoes.method ?? "GET",
      headers: {
        apikey: chave,
        Authorization: `Bearer ${chave}`,
        "Content-Type": "application/json",
        ...(opcoes.headers || {}),
      },
      body: opcoes.body,
    });

    const status = resp.status;
    const texto = await resp.text();

    if (!resp.ok) {
      return { ok: false, status, erro: `(${origem}) ${texto.slice(0, 300)}`, dados: null };
    }

    let dados: any = null;
    if (texto) {
      try {
        dados = JSON.parse(texto);
      } catch {
        dados = texto;
      }
    }
    return { ok: true, status, erro: null, dados };
  } catch (e) {
    return { ok: false, status: null, erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}`, dados: null };
  }
}

// Chamada genérica à tabela "comandos" usando a service role (usada pela Bolha da Lumi).
async function chamarRestComandos(
  caminho: string,
  opcoes: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ ok: boolean; status: number | null; erro: string | null; dados: any }> {
  if (!SUPABASE_URL) {
    return { ok: false, status: null, erro: "SUPABASE_URL nao definido no ambiente da funcao", dados: null };
  }
  const { chave, origem } = obterChaveServico();
  if (!chave) {
    return { ok: false, status: null, erro: `Nenhuma chave de servico disponivel (${origem})`, dados: null };
  }

  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/comandos${caminho}`, {
      method: opcoes.method ?? "GET",
      headers: {
        apikey: chave,
        Authorization: `Bearer ${chave}`,
        "Content-Type": "application/json",
        ...(opcoes.headers || {}),
      },
      body: opcoes.body,
    });

    const status = resp.status;
    const texto = await resp.text();

    if (!resp.ok) {
      return { ok: false, status, erro: `(${origem}) ${texto.slice(0, 300)}`, dados: null };
    }

    let dados: any = null;
    if (texto) {
      try {
        dados = JSON.parse(texto);
      } catch {
        dados = texto;
      }
    }
    return { ok: true, status, erro: null, dados };
  } catch (e) {
    return { ok: false, status: null, erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}`, dados: null };
  }
}

// Chamada genérica à tabela "precos_especiais" (preço de m² especial por cliente+material).
async function chamarRestPrecosEspeciais(
  caminho: string,
  opcoes: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ ok: boolean; status: number | null; erro: string | null; dados: any }> {
  if (!SUPABASE_URL) {
    return { ok: false, status: null, erro: "SUPABASE_URL nao definido no ambiente da funcao", dados: null };
  }
  const { chave, origem } = obterChaveServico();
  if (!chave) {
    return { ok: false, status: null, erro: `Nenhuma chave de servico disponivel (${origem})`, dados: null };
  }

  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/precos_especiais${caminho}`, {
      method: opcoes.method ?? "GET",
      headers: {
        apikey: chave,
        Authorization: `Bearer ${chave}`,
        "Content-Type": "application/json",
        ...(opcoes.headers || {}),
      },
      body: opcoes.body,
    });

    const status = resp.status;
    const texto = await resp.text();

    if (!resp.ok) {
      return { ok: false, status, erro: `(${origem}) ${texto.slice(0, 300)}`, dados: null };
    }

    let dados: any = null;
    if (texto) {
      try {
        dados = JSON.parse(texto);
      } catch {
        dados = texto;
      }
    }
    return { ok: true, status, erro: null, dados };
  } catch (e) {
    return { ok: false, status: null, erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}`, dados: null };
  }
}

// ===== Preço por metro quadrado (cálculo + preço especial por cliente) =====

// Arredonda pra cima até o próximo múltiplo de 5 (ex: 24 -> 25, 32 -> 35,
// 49 -> 50; se já for múltiplo de 5, mantém).
function arredondarMultiploDe5ParaCima(valor: number): number {
  return Math.ceil(valor / 5) * 5;
}

function calcularPrecoPorMetro(opcoes: {
  larguraM: number;
  alturaM: number;
  quantidade: number;
  precoM2: number;
  minimoValor: number | null;
}): { area: number; valorBruto: number; valorFinal: number; aplicouMinimo: boolean; arredondou: boolean } {
  const area = Math.round(opcoes.larguraM * opcoes.alturaM * opcoes.quantidade * 10000) / 10000;
  const valorBruto = Math.round(area * opcoes.precoM2 * 100) / 100;
  const minimo = opcoes.minimoValor ?? 0;

  if (valorBruto < minimo) {
    return { area, valorBruto, valorFinal: minimo, aplicouMinimo: true, arredondou: false };
  }

  const valorFinal = arredondarMultiploDe5ParaCima(valorBruto);
  return { area, valorBruto, valorFinal, aplicouMinimo: false, arredondou: valorFinal !== valorBruto };
}

type MedidaQuantidade = { larguraM: number; alturaM: number; quantidade: number };

// Extrai "largura x altura" (com cm/m opcional, aplicado às duas medidas) e a
// quantidade dita logo antes da medida (ex: "2 adesivos 50x30 cm" -> qty 2,
// 0.5m x 0.3m). Sem número de medida casando, devolve null (precisa perguntar).
// Sem quantidade explícita, assume 1 (pedido de uma peça só).
function extrairMedidaQuantidade(texto: string): MedidaQuantidade | null {
  const normalizado = texto.toLowerCase();
  const regexMedida = /(\d+(?:[.,]\d+)?)\s*(cm|m)?\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(cm|m)?/i;
  const m = regexMedida.exec(normalizado);
  if (!m) return null;

  const numero1 = parseFloat(m[1].replace(",", "."));
  const numero2 = parseFloat(m[3].replace(",", "."));
  const unidade = (m[4] || m[2] || "cm").toLowerCase();
  const paraMetros = (n: number) => (unidade === "m" ? n : n / 100);
  const larguraM = paraMetros(numero1);
  const alturaM = paraMetros(numero2);
  if (!Number.isFinite(larguraM) || !Number.isFinite(alturaM) || larguraM <= 0 || alturaM <= 0) return null;

  const antesDaMedida = normalizado.slice(0, m.index);
  const regexQuantidade = /(\d+)\s*(?:x|×|unidades?|un\.?|pe[cç]as?)?\s*$/i;
  const q = regexQuantidade.exec(antesDaMedida);
  const quantidade = q ? parseInt(q[1], 10) : 1;

  return { larguraM, alturaM, quantidade: quantidade > 0 ? quantidade : 1 };
}

function buscarClienteAssistentePorNome(nome: string) {
  return chamarRestClientes(`?nome=ilike.*${encodeURIComponent(nome)}*&select=id,nome&limit=1`);
}

async function buscarOuCriarClienteAssistente(nome: string): Promise<{ id: string | null; erro: string | null }> {
  const busca = await buscarClienteAssistentePorNome(nome);
  if (!busca.ok) return { id: null, erro: busca.erro };
  if (Array.isArray(busca.dados) && busca.dados.length > 0) return { id: busca.dados[0].id, erro: null };

  const criacao = await chamarRestClientes("", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ nome, ativo: true }),
  });
  if (!criacao.ok) return { id: null, erro: criacao.erro };
  const criado = Array.isArray(criacao.dados) ? criacao.dados[0] : criacao.dados;
  return { id: criado?.id ?? null, erro: null };
}

// Preço de m² que vale pra essa cliente nesse material: usa o especial dela
// (tabela precos_especiais) quando existir, senão cai pro preço padrão do produto.
async function obterPrecoM2Efetivo(
  produto: Produto,
  clienteNome: string | null
): Promise<{ precoM2: number | null; especial: boolean }> {
  if (clienteNome && produto.id) {
    const cliente = await buscarClienteAssistentePorNome(clienteNome);
    if (cliente.ok && Array.isArray(cliente.dados) && cliente.dados.length > 0) {
      const r = await chamarRestPrecosEspeciais(
        `?cliente_id=eq.${cliente.dados[0].id}&produto_id=eq.${produto.id}&select=preco_m2&limit=1`
      );
      if (r.ok && Array.isArray(r.dados) && r.dados.length > 0) {
        const v = Number(r.dados[0].preco_m2);
        if (Number.isFinite(v)) return { precoM2: v, especial: true };
      }
    }
  }
  const padrao = produto.preco_m2 != null ? Number(produto.preco_m2) : null;
  return { precoM2: Number.isFinite(padrao as number) ? (padrao as number) : null, especial: false };
}

function buscarProdutoPorMetro(mensagem: string, produtosAtivos: Produto[]): Produto | null {
  const produtosMetro = produtosAtivos.filter((p) => p.tipo_cobranca === "metro");
  return selecionarPorPalavras(mensagem, produtosMetro, 1)[0] ?? null;
}

// Monta o bloco de instrução a entrar no prompt quando a mensagem parece
// pedir orçamento de um material "por metro". modoDona=true (perguntar_bolha)
// pede pra IA mostrar a conta (área, bruto, mínimo/arredondamento); no modo
// cliente (responder) só o valor final deve aparecer.
async function montarBlocoCalculoMetro(
  texto: string,
  produtosAtivos: Produto[],
  clienteNome: string | null,
  modoDona: boolean
): Promise<string> {
  const produtoMetro = buscarProdutoPorMetro(texto, produtosAtivos);
  if (!produtoMetro) return "";

  const medida = extrairMedidaQuantidade(texto);
  if (!medida) {
    return `\nATENÇÃO: "${produtoMetro.nome}" é cobrado por metro quadrado. Ainda falta a medida (largura x altura) para calcular — pergunte isso antes de dar qualquer valor. NUNCA chute ou invente um preço pra esse material sem a medida.`;
  }

  const { precoM2, especial } = await obterPrecoM2Efetivo(produtoMetro, clienteNome);
  if (precoM2 == null) {
    return `\nATENÇÃO: "${produtoMetro.nome}" é por metro quadrado mas não tem preço de m² cadastrado — marque precisa_jessica = true pra esse item, não invente valor.`;
  }

  const calculo = calcularPrecoPorMetro({
    larguraM: medida.larguraM,
    alturaM: medida.alturaM,
    quantidade: medida.quantidade,
    precoM2,
    minimoValor: produtoMetro.minimo_valor != null ? Number(produtoMetro.minimo_valor) : null,
  });

  if (!modoDona) {
    return `\nATENÇÃO: já calculei o valor de "${produtoMetro.nome}" pra essa medida — use PRONTO esse valor final na resposta, não recalcule e não mostre a conta à cliente: R$ ${calculo.valorFinal.toFixed(2)}${especial ? " (preço especial dela)" : ""}.`;
  }

  const motivo = calculo.aplicouMinimo
    ? `valor bruto R$ ${calculo.valorBruto.toFixed(2)} ficou abaixo do mínimo (R$ ${Number(produtoMetro.minimo_valor).toFixed(2)}), cobra o mínimo`
    : calculo.arredondou
    ? `arredondado pra cima até o próximo múltiplo de 5`
    : `já é múltiplo de 5, sem arredondar`;

  return `\nJá calculei "${produtoMetro.nome}" (${medida.quantidade}x, ${medida.larguraM}m × ${medida.alturaM}m)${especial ? " com o preço especial dela" : ""}: área ${calculo.area} m² × R$ ${precoM2.toFixed(2)}/m² = R$ ${calculo.valorBruto.toFixed(2)} → ${motivo} → valor final R$ ${calculo.valorFinal.toFixed(2)}. Mostre essa conta resumida pra ela (área, valor bruto e se aplicou mínimo/arredondamento) e o valor final.`;
}

// Chamada genérica ao Precy+ (projeto xtisgwnxvyygtswlldvi), sempre usando o
// PRÓPRIO access_token de quem chamou (nunca chave de serviço) — assim o RLS
// do Precy+ aplica exatamente as mesmas regras que valeriam se ela estivesse
// usando o painel pelo navegador.
async function chamarRestPrecy(
  tabela: string,
  caminho: string,
  token: string,
  opcoes: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ ok: boolean; status: number | null; erro: string | null; dados: any }> {
  try {
    const resp = await fetch(`${PRECY_URL}/rest/v1/${tabela}${caminho}`, {
      method: opcoes.method ?? "GET",
      headers: {
        apikey: PRECY_ANON_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(opcoes.headers || {}),
      },
      body: opcoes.body,
    });

    const status = resp.status;
    const texto = await resp.text();

    if (!resp.ok) {
      return { ok: false, status, erro: texto.slice(0, 400), dados: null };
    }

    let dados: any = null;
    if (texto) {
      try {
        dados = JSON.parse(texto);
      } catch {
        dados = texto;
      }
    }
    return { ok: true, status, erro: null, dados };
  } catch (e) {
    return { ok: false, status: null, erro: `excecao: ${e instanceof Error ? e.message : String(e)}`, dados: null };
  }
}

// Chama uma função RPC do Precy+ (ex.: register_customer_receipt) sempre com
// o token da própria dona — mesma regra de RLS de chamarRestPrecy.
async function chamarRpcPrecy(
  nomeFuncao: string,
  params: Record<string, unknown>,
  token: string
): Promise<{ ok: boolean; erro: string | null; dados: any }> {
  try {
    const resp = await fetch(`${PRECY_URL}/rest/v1/rpc/${nomeFuncao}`, {
      method: "POST",
      headers: {
        apikey: PRECY_ANON_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(params),
    });
    const texto = await resp.text();
    if (!resp.ok) return { ok: false, erro: texto.slice(0, 400), dados: null };
    let dados: any = null;
    if (texto) {
      try {
        dados = JSON.parse(texto);
      } catch {
        dados = texto;
      }
    }
    return { ok: true, erro: null, dados };
  } catch (e) {
    return { ok: false, erro: `excecao: ${e instanceof Error ? e.message : String(e)}`, dados: null };
  }
}

// ===== Armazenamento chave/conteudo de valor único (tabela "treinamento") =====
// Usado hoje só para "regras_gerais" (uma linha, chave única). O treinamento
// da assistente em si agora é uma LISTA de regras (ver seção abaixo).

async function buscarConfig(chave: string): Promise<{ conteudo: string; erro: string | null }> {
  if (!SUPABASE_URL) {
    return { conteudo: "", erro: "SUPABASE_URL nao definido no ambiente da funcao" };
  }
  const { chave: chaveServico, origem } = obterChaveServico();
  if (!chaveServico) {
    return { conteudo: "", erro: `Nenhuma chave de servico disponivel (${origem})` };
  }

  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/treinamento?chave=eq.${encodeURIComponent(chave)}&select=conteudo`, {
      headers: {
        apikey: chaveServico,
        Authorization: `Bearer ${chaveServico}`,
      },
    });

    if (!resp.ok) {
      const corpoErro = await resp.text();
      return { conteudo: "", erro: `(${origem}) ${corpoErro.slice(0, 300)}` };
    }

    const data = await resp.json();
    const linha = Array.isArray(data) ? data[0] : null;
    return { conteudo: typeof linha?.conteudo === "string" ? linha.conteudo : "", erro: null };
  } catch (e) {
    return { conteudo: "", erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function salvarConfig(chave: string, conteudo: string): Promise<{ ok: boolean; erro: string | null }> {
  if (!SUPABASE_URL) {
    return { ok: false, erro: "SUPABASE_URL nao definido no ambiente da funcao" };
  }
  const { chave: chaveServico, origem } = obterChaveServico();
  if (!chaveServico) {
    return { ok: false, erro: `Nenhuma chave de servico disponivel (${origem})` };
  }

  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/treinamento?chave=eq.${encodeURIComponent(chave)}`, {
      method: "PATCH",
      headers: {
        apikey: chaveServico,
        Authorization: `Bearer ${chaveServico}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ conteudo, atualizado_em: new Date().toISOString() }),
    });

    if (!resp.ok) {
      const corpoErro = await resp.text();
      return { ok: false, erro: `(${origem}) ${corpoErro.slice(0, 300)}` };
    }
    return { ok: true, erro: null };
  } catch (e) {
    return { ok: false, erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ===== Treinamento em LISTA (tabela "treinamento", chave = "treinamento") =====
// Cada regra é uma linha própria (chave sempre "treinamento"); não há mais um
// único texto agregado. A linha antiga de treinamento (id mais antigo) virou
// naturalmente o primeiro item da lista.

type RegraTreinamento = { id: number; conteudo: string; atualizado_em: string };

async function listarRegrasTreinamento(): Promise<{ regras: RegraTreinamento[]; erro: string | null }> {
  if (!SUPABASE_URL) {
    return { regras: [], erro: "SUPABASE_URL nao definido no ambiente da funcao" };
  }
  const { chave: chaveServico, origem } = obterChaveServico();
  if (!chaveServico) {
    return { regras: [], erro: `Nenhuma chave de servico disponivel (${origem})` };
  }

  try {
    const resp = await fetch(
      `${SUPABASE_URL}/rest/v1/treinamento?chave=eq.treinamento&select=id,conteudo,atualizado_em&order=id.asc`,
      {
        headers: {
          apikey: chaveServico,
          Authorization: `Bearer ${chaveServico}`,
        },
      }
    );

    if (!resp.ok) {
      const corpoErro = await resp.text();
      return { regras: [], erro: `(${origem}) ${corpoErro.slice(0, 300)}` };
    }

    const data = await resp.json();
    return { regras: Array.isArray(data) ? (data as RegraTreinamento[]) : [], erro: null };
  } catch (e) {
    return { regras: [], erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function inserirRegraTreinamento(conteudo: string): Promise<{ regra: RegraTreinamento | null; erro: string | null }> {
  if (!SUPABASE_URL) {
    return { regra: null, erro: "SUPABASE_URL nao definido no ambiente da funcao" };
  }
  const { chave: chaveServico, origem } = obterChaveServico();
  if (!chaveServico) {
    return { regra: null, erro: `Nenhuma chave de servico disponivel (${origem})` };
  }

  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/treinamento`, {
      method: "POST",
      headers: {
        apikey: chaveServico,
        Authorization: `Bearer ${chaveServico}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({ chave: "treinamento", conteudo, atualizado_em: new Date().toISOString() }),
    });

    if (!resp.ok) {
      const corpoErro = await resp.text();
      return { regra: null, erro: `(${origem}) ${corpoErro.slice(0, 300)}` };
    }

    const data = await resp.json();
    const linha = Array.isArray(data) ? data[0] : data;
    return { regra: linha ?? null, erro: null };
  } catch (e) {
    return { regra: null, erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function apagarRegraTreinamento(id: number): Promise<{ ok: boolean; erro: string | null }> {
  if (!SUPABASE_URL) {
    return { ok: false, erro: "SUPABASE_URL nao definido no ambiente da funcao" };
  }
  const { chave: chaveServico, origem } = obterChaveServico();
  if (!chaveServico) {
    return { ok: false, erro: `Nenhuma chave de servico disponivel (${origem})` };
  }

  try {
    // O filtro chave=eq.treinamento garante que esta ação nunca apaga a linha
    // de "regras_gerais" (outra funcionalidade), mesmo que o id informado bata.
    const resp = await fetch(
      `${SUPABASE_URL}/rest/v1/treinamento?id=eq.${encodeURIComponent(String(id))}&chave=eq.treinamento`,
      {
        method: "DELETE",
        headers: {
          apikey: chaveServico,
          Authorization: `Bearer ${chaveServico}`,
          Prefer: "return=minimal",
        },
      }
    );

    if (!resp.ok) {
      const corpoErro = await resp.text();
      return { ok: false, erro: `(${origem}) ${corpoErro.slice(0, 300)}` };
    }
    return { ok: true, erro: null };
  } catch (e) {
    return { ok: false, erro: `(${origem}) excecao: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// Junta todas as regras da lista de treinamento num só bloco de texto, na
// ordem em que foram criadas, para entrar no prompt da assistente — como
// antes fazia com o texto único.
async function buscarTreinamentoConcatenado(): Promise<{ texto: string; erro: string | null }> {
  const { regras, erro } = await listarRegrasTreinamento();
  const texto = regras
    .map((r) => (r.conteudo || "").trim())
    .filter((c) => c.length > 0)
    .join("\n");
  return { texto, erro };
}

// Regras gerais de venda: busca o conteúdo novo (chave "regras_gerais"); se
// estiver vazio, cai pro item antigo "Regras gerais de venda" da tabela
// produtos, pra nada quebrar na transição. Também devolve a lista de produtos
// já sem esse item embutido quando o conteúdo novo é usado (evita duplicar).
async function obterRegrasGerais(
  todosAtivos: Produto[]
): Promise<{ texto: string; produtosParaSelecao: Produto[] }> {
  const { conteudo } = await buscarConfig("regras_gerais");

  if (conteudo && conteudo.trim()) {
    return {
      texto: `Regras gerais de venda da loja (definidas pela Jéssica):\n${conteudo.trim()}\n`,
      produtosParaSelecao: todosAtivos.filter((p) => p.nome !== NOME_REGRAS_GERAIS),
    };
  }

  // Reserva: item "Regras gerais de venda" ainda vem junto da seleção de produtos como antes.
  return { texto: "", produtosParaSelecao: todosAtivos };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  const sessao = await validarSessaoPrecy(req);
  if (!sessao.ok) {
    return jsonResponse({ erro: "Não autorizado. Faça login novamente no painel." }, 401);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ erro: "Corpo da requisição não é um JSON válido." });
  }

  const acao = body?.acao;

  if (acao === "responder") return await handleResponder(body);
  if (acao === "transcrever") return await handleTranscrever(body);
  if (acao === "cadastrar_por_voz") return await handleCadastrarPorVoz(body);
  if (acao === "listar_produtos") return await handleListarProdutos();
  if (acao === "salvar_produto") return await handleSalvarProduto(body);
  if (acao === "editar_produto") return await handleEditarProduto(body);
  if (acao === "excluir_produto") return await handleExcluirProduto(body);
  if (acao === "listar_treinamento") return await handleListarTreinamento();
  if (acao === "adicionar_treinamento") return await handleAdicionarTreinamento(body);
  if (acao === "excluir_treinamento") return await handleExcluirTreinamento(body);
  if (acao === "carregar_regras_gerais") return await handleCarregarRegrasGerais();
  if (acao === "salvar_regras_gerais") return await handleSalvarRegrasGerais(body);
  if (acao === "listar_clientes") return await handleListarClientes();
  if (acao === "salvar_cliente") return await handleSalvarCliente(body);
  if (acao === "editar_cliente") return await handleEditarCliente(body);
  if (acao === "excluir_cliente") return await handleExcluirCliente(body);
  if (acao === "comando_bolha") return await handleComandoBolha(body);
  if (acao === "perguntar_bolha") return await handlePerguntarBolha(body, sessao.token!, sessao.userId ?? null);
  if (acao === "criar_pedido_bolha") return await handleCriarPedidoBolha(body, sessao.token!);
  if (acao === "financeiro_bolha") return await handleFinanceiroBolha(body, sessao.token!, sessao.userId ?? null);

  if (acao === "orcamento_bolha") return await handleOrcamentoBolha(body, sessao.token!);
  if (acao === "listar_comandos_bolha") return await handleListarComandosBolha();
  if (acao === "listar_precos_especiais") return await handleListarPrecosEspeciais(body);
  if (acao === "salvar_preco_especial") return await handleSalvarPrecoEspecialPainel(body);
  if (acao === "excluir_preco_especial") return await handleExcluirPrecoEspecial(body);

  return jsonResponse({ erro: "Ação desconhecida." });
});

async function handleResponder(body: any) {
  const mensagem: string = body?.mensagem ?? "";
  const historico: string[] = Array.isArray(body?.historico) ? body.historico : [];
  const clienteEuAtendo: boolean = body?.cliente_eu_atendo === true;
  const clienteSemPromocao: boolean = body?.cliente_sem_promocao === true;
  const clientePagamentoAntecipado: boolean = body?.cliente_pagamento_antecipado === true;

  if (clienteEuAtendo) {
    return jsonResponse({
      categoria: "voce_atende",
      resposta_sugerida: null,
      precisa_jessica: true,
      motivo: "Cliente marcada como eu atendo: só organizar e avisar a Jéssica.",
    });
  }

  if (!GROQ_API_KEY) {
    return jsonResponse({ erro: "GROQ_API_KEY não configurada no projeto." });
  }

  const { texto: treinamento } = await buscarTreinamentoConcatenado();
  const blocoTreinamento = treinamento && treinamento.trim()
    ? `Instruções permanentes de comportamento definidas pela Jéssica — seguir SEMPRE, em toda resposta, com prioridade sobre qualquer outra orientação deste prompt:\n${treinamento.trim()}\n`
    : "";

  const { produtos: todosAtivos, status, erro } = await buscarProdutosAtivos();
  const { texto: regrasGeraisTexto, produtosParaSelecao } = await obterRegrasGerais(todosAtivos);
  const { selecionados, modo } = selecionarProdutosParaPrompt(mensagem, produtosParaSelecao);
  const produtosTexto = formatarProdutos(selecionados);

  const clienteNomeInformado: string | null =
    typeof body?.cliente_nome === "string" && body.cliente_nome.trim() ? body.cliente_nome.trim() : null;
  const blocoCalculoMetro = await montarBlocoCalculoMetro(mensagem, produtosParaSelecao, clienteNomeInformado, false);
  const blocoPrecoVariacao = montarBlocoPrecoVariacao(mensagem, produtosParaSelecao, false);

  const regraSemPromocao = clienteSemPromocao
    ? `\nATENÇÃO: esta cliente está marcada como "sem promoção". Você NUNCA pode informar preço promocional pra ela — use somente os preços cheios/de catálogo. Se um produto só existir como promoção na base (sem um preço cheio cadastrado), NÃO informe o valor promocional: marque "precisa_jessica": true e explique no motivo que esse produto só tem preço de promoção cadastrado.`
    : "";

  const regraPagamentoAntecipado = clientePagamentoAntecipado
    ? `\nATENÇÃO: esta cliente está marcada como "pagamento 100% antecipado". Informe a ela que, no caso dela, o pagamento é 100% antecipado antes de iniciar a produção — NÃO ofereça parcelamento nem entrada parcial (ex: 50% + 50%), mesmo que isso seja padrão pra outras clientes.`
    : "";

  const systemPrompt = `${blocoTreinamento}Você é o assistente de atendimento da loja LumiLife Comunicação Visual. Responda sempre em português do Brasil, num tom simpático e vendedor, condizente com uma loja de comunicação visual artesanal.\n\n${INFO_LOJA}\n\nProdutos relevantes pra essa conversa (pode haver outros produtos na loja além desses; se a cliente pedir algo que não está aqui, não diga que não fazemos — marque precisa_jessica = true):\n${produtosTexto}\n\n${MAPA_ALTERNATIVAS}\n\n${regrasGeraisTexto}${REGRAS_GERAIS_FIXAS}\n${regraSemPromocao}\n${regraPagamentoAntecipado}\n${blocoCalculoMetro}\n${blocoPrecoVariacao}\n\nResponda SOMENTE com um JSON válido, sem nenhum texto fora do JSON, neste formato exato:\n{"categoria": "venda | pagamento | orcamento | duvida | reclamacao | outro", "intencao_compra": true ou false, "resposta_sugerida": "texto pronto para enviar à cliente, no tom simpático e vendedor da loja", "precisa_jessica": true ou false, "motivo": "por que precisa da Jéssica, ou string vazia"}\n\nprecisa_jessica deve ser true quando: pedirem desconto fora da tabela, prazo fora do padrão, arte personalizada, houver reclamação, o produto não estiver na lista acima, ou qualquer coisa fora das regras acima.`;

  const mensagensGroq = [
    { role: "system", content: systemPrompt },
    ...historico.map((h) => ({ role: "user" as const, content: String(h) })),
    { role: "user" as const, content: mensagem },
  ];

  try {
    const resp = await fetch(GROQ_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        temperature: 0.4,
        response_format: { type: "json_object" },
        messages: mensagensGroq,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return jsonResponse({
        erro: `Erro na Groq (${resp.status}): ${errText.slice(0, 200)}`,
        produtos_carregados: selecionados.length,
        produtos_modo: modo,
        produtos_status: status,
        produtos_erro: erro,
      });
    }

    const data = await resp.json();
    const conteudo: string = data?.choices?.[0]?.message?.content ?? "{}";

    let resultado: any;
    try {
      resultado = JSON.parse(conteudo);
    } catch {
      return jsonResponse({ erro: "A IA não retornou um JSON válido." });
    }

    if (resultado && typeof resultado === "object") {
      resultado.produtos_carregados = selecionados.length;
      resultado.produtos_modo = modo;
      resultado.produtos_status = status;
      resultado.produtos_erro = erro;
    }

    return jsonResponse(resultado);
  } catch (e) {
    return jsonResponse({ erro: `Falha ao chamar a Groq: ${e instanceof Error ? e.message : String(e)}` });
  }
}

// Monta um vocabulário de domínio (nomes de produtos cadastrados + termos
// comuns da gráfica) pra passar como "prompt" do Whisper e reduzir erros tipo
// "A5" virar "a 5". O parâmetro prompt do Whisper é só uma dica de vocabulário
// (não entra na transcrição em si), por isso pode ficar só com os termos.
// O parâmetro "prompt" do Whisper da Groq tem limite DURO de 896 caracteres
// (erro 400 "invalid_prompt" se passar). Fica com margem de segurança bem
// abaixo disso: nunca monta nem envia um prompt maior que LIMITE_VOCABULARIO.
const LIMITE_VOCABULARIO = 850;

function construirVocabularioDominio(produtos: Produto[]): string {
  // Termos fixos do domínio vêm SEMPRE primeiro (prioridade máxima) — são os
  // que mais ajudam a não errar tamanho/sigla (ex.: "A5" virar "a 5"), então
  // entram garantidos antes de qualquer nome de produto.
  const termosFixosPrioritarios = [
    "A4", "A5", "A6", "DTF", "lacre", "polaseal", "kit", "sacolinha", "etiqueta", "caderno", "agenda",
  ];
  const termosCategorias = Object.values(MAPA_CATEGORIAS).flat();
  const nomesProdutos = produtos.map((p) => p.nome).filter((n): n is string => !!n && n !== NOME_REGRAS_GERAIS);

  const vistos = new Set<string>();
  const unicos: string[] = [];
  for (const termo of [...termosFixosPrioritarios, ...termosCategorias, ...nomesProdutos]) {
    const chave = normalizar(termo);
    if (!chave || vistos.has(chave)) continue;
    vistos.add(chave);
    unicos.push(termo);
  }

  // Monta a string termo por termo, na ordem de prioridade acima, e para
  // assim que o próximo termo não couber mais — nunca corta um termo no
  // meio, e o resultado nunca ultrapassa LIMITE_VOCABULARIO.
  let texto = "";
  for (const termo of unicos) {
    const candidato = texto ? `${texto}, ${termo}` : termo;
    if (candidato.length > LIMITE_VOCABULARIO) break;
    texto = candidato;
  }
  return texto;
}

// Transcreve um audio base64 com o Whisper da Groq. Usado por "transcrever" e "cadastrar_por_voz".
// "formato" deve ser só a extensão (ex: "webm", "mp4", "ogg"); se vier com
// parâmetros extras (ex: "webm;codecs=opus"), eles são descartados aqui.
async function transcreverAudio(audioBase64: string, formato: string): Promise<{ texto: string } | { erro: string }> {
  if (!GROQ_API_KEY) {
    return { erro: "GROQ_API_KEY não configurada no projeto." };
  }
  if (!audioBase64) {
    return { erro: "audio_base64 não informado." };
  }

  const formatoLimpo = (formato || "webm").split(";")[0].trim() || "webm";

  try {
    const binario = Uint8Array.from(atob(audioBase64), (c) => c.charCodeAt(0));
    const blob = new Blob([binario], { type: `audio/${formatoLimpo}` });

    const { produtos: produtosParaVocabulario } = await buscarProdutosAtivos();
    const vocabulario = construirVocabularioDominio(produtosParaVocabulario);

    const formData = new FormData();
    formData.append("file", blob, `audio.${formatoLimpo}`);
    formData.append("model", "whisper-large-v3-turbo");
    formData.append("language", "pt");
    formData.append("response_format", "json");
    if (vocabulario) formData.append("prompt", vocabulario);

    const resp = await fetch(GROQ_TRANSCRIBE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
      body: formData,
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return { erro: `Erro na Groq (${resp.status}): ${errText.slice(0, 200)}` };
    }

    const data = await resp.json();
    return { texto: data?.text ?? "" };
  } catch (e) {
    return { erro: `Falha ao transcrever: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function handleTranscrever(body: any) {
  const audioBase64: string = body?.audio_base64 ?? "";
  const formato: string = body?.formato ?? "webm";

  const resultado = await transcreverAudio(audioBase64, formato);
  if ("erro" in resultado) {
    // O erro técnico (Groq, rede etc.) nunca aparece cru pra ela na
    // barrinha — fica só no log da função. Ela só vê uma mensagem curta e
    // amigável, convidando a tentar de novo.
    console.error("Falha ao transcrever (acao transcrever):", resultado.erro);
    return jsonResponse({ erro: "Não consegui transcrever agora — tenta de novo." });
  }
  return jsonResponse({ texto: resultado.texto });
}

// Acao "cadastrar_por_voz": transcreve o audio e pede pra IA extrair um produto em JSON.
// NAO salva nada no banco -- so interpreta e devolve o produto montado pra Jessica conferir e salvar pela tela.
async function handleCadastrarPorVoz(body: any) {
  const audioBase64: string = body?.audio_base64 ?? "";
  const audioTipo: string = body?.audio_tipo ?? "audio/webm";
  const formatoBruto = audioTipo.includes("/") ? audioTipo.split("/")[1] : audioTipo;
  const formato = formatoBruto.split(";")[0].trim() || "webm";

  const transcricaoResultado = await transcreverAudio(audioBase64, formato);
  if ("erro" in transcricaoResultado) {
    return jsonResponse({ erro: transcricaoResultado.erro });
  }

  const transcricao = transcricaoResultado.texto;

  if (!GROQ_API_KEY) {
    return jsonResponse({ erro: "GROQ_API_KEY não configurada no projeto.", transcricao });
  }

  if (!transcricao || !transcricao.trim()) {
    return jsonResponse({ erro: "Transcrição veio vazia, não deu pra extrair produto.", transcricao });
  }

  const systemPrompt = `Você ajuda a dona de uma gráfica (LumiLife Comunicação Visual) a cadastrar um produto novo a partir do que ela falou em áudio.\n\nA partir da transcrição abaixo, extraia UM produto e responda SOMENTE com um JSON válido, sem nenhum texto fora do JSON, neste formato exato:\n{"nome": "...", "preco": "...", "variacoes": "...", "opcoes": "...", "minimo": "...", "prazo": "...", "regras": "...", "categoria": "..."}\n\nRegras:\n- Todo campo que não foi falado/mencionado na transcrição fica com valor null (nunca invente informação).\n- "nome" é o único campo que deve vir preenchido sempre que possível (o nome do produto descrito).\n- "categoria" só pode ser uma destas, exatamente como escrito, ou null se nenhuma encaixar bem: ${CATEGORIAS_VALIDAS.map((c) => `"${c}"`).join(", ")}.\n- "preco" deve ser o texto do preço como foi falado (pode incluir faixas, por quantidade etc.).\n- Não adicione campos além dos listados. Não escreva nada antes ou depois do JSON.`;

  try {
    const resp = await fetch(GROQ_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: transcricao },
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return jsonResponse({ erro: `Erro na Groq (${resp.status}): ${errText.slice(0, 200)}`, transcricao });
    }

    const data = await resp.json();
    const conteudo: string = data?.choices?.[0]?.message?.content ?? "{}";

    let produto: any;
    try {
      produto = JSON.parse(conteudo);
    } catch {
      return jsonResponse({ erro: "A IA não retornou um JSON válido pro produto.", transcricao });
    }

    return jsonResponse({ transcricao, produto });
  } catch (e) {
    return jsonResponse({ erro: `Falha ao extrair produto: ${e instanceof Error ? e.message : String(e)}`, transcricao });
  }
}

// ===== Ações de produtos (CRUD do painel, sempre via service role) =====

async function handleListarProdutos() {
  const r = await chamarRestProdutos("?select=*&order=criado_em.desc");
  if (!r.ok) return jsonResponse({ erro: `Erro ao listar produtos: ${r.erro}` }, 500);
  return jsonResponse({ produtos: r.dados });
}

async function handleSalvarProduto(body: any) {
  const p = body?.produto ?? {};
  if (!p.nome || !String(p.nome).trim()) {
    return jsonResponse({ erro: "Nome do produto é obrigatório." }, 400);
  }
  const payload = {
    nome: String(p.nome).trim(),
    preco: p.preco || null,
    variacoes: p.variacoes || null,
    opcoes: p.opcoes || null,
    minimo: p.minimo || null,
    prazo: p.prazo || null,
    regras: p.regras || null,
    categoria: p.categoria || null,
    tipo_cobranca: p.tipo_cobranca === "metro" ? "metro" : "fixo",
    preco_m2: p.preco_m2 !== undefined && p.preco_m2 !== null && p.preco_m2 !== "" ? Number(p.preco_m2) : null,
    minimo_valor: p.minimo_valor !== undefined && p.minimo_valor !== null && p.minimo_valor !== "" ? Number(p.minimo_valor) : null,
    ativo: true,
    atualizado_em: new Date().toISOString(),
  };
  const r = await chamarRestProdutos("", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) return jsonResponse({ erro: `Erro ao salvar produto: ${r.erro}` }, 500);
  return jsonResponse({ produto: Array.isArray(r.dados) ? r.dados[0] : r.dados });
}

async function handleEditarProduto(body: any) {
  const id = body?.id;
  const p = body?.produto ?? {};
  if (!id) return jsonResponse({ erro: "id do produto é obrigatório." }, 400);

  const payload: Record<string, unknown> = { atualizado_em: new Date().toISOString() };
  if (typeof p.nome === "string") payload.nome = p.nome.trim();
  if ("preco" in p) payload.preco = p.preco || null;
  if ("variacoes" in p) payload.variacoes = p.variacoes || null;
  if ("opcoes" in p) payload.opcoes = p.opcoes || null;
  if ("minimo" in p) payload.minimo = p.minimo || null;
  if ("prazo" in p) payload.prazo = p.prazo || null;
  if ("regras" in p) payload.regras = p.regras || null;
  if ("categoria" in p) payload.categoria = p.categoria || null;
  if ("tipo_cobranca" in p) payload.tipo_cobranca = p.tipo_cobranca === "metro" ? "metro" : "fixo";
  if ("preco_m2" in p) payload.preco_m2 = p.preco_m2 !== null && p.preco_m2 !== "" ? Number(p.preco_m2) : null;
  if ("minimo_valor" in p) payload.minimo_valor = p.minimo_valor !== null && p.minimo_valor !== "" ? Number(p.minimo_valor) : null;
  if (typeof p.ativo === "boolean") payload.ativo = p.ativo;

  const r = await chamarRestProdutos(`?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) return jsonResponse({ erro: `Erro ao editar produto: ${r.erro}` }, 500);
  return jsonResponse({ produto: Array.isArray(r.dados) ? r.dados[0] : r.dados });
}

async function handleExcluirProduto(body: any) {
  const id = body?.id;
  if (!id) return jsonResponse({ erro: "id do produto é obrigatório." }, 400);

  const r = await chamarRestProdutos(`?id=eq.${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  });
  if (!r.ok) return jsonResponse({ erro: `Erro ao excluir produto: ${r.erro}` }, 500);
  return jsonResponse({ sucesso: true });
}

// ===== Ações de treinamento (painel "🎓 Treinar a assistente") =====
// Cada regra é uma linha própria da tabela "treinamento" (chave "treinamento").

async function handleListarTreinamento() {
  const { regras, erro } = await listarRegrasTreinamento();
  if (erro) return jsonResponse({ erro: `Erro ao listar treinamento: ${erro}` }, 500);
  return jsonResponse({ regras });
}

async function handleAdicionarTreinamento(body: any) {
  const conteudo: string = typeof body?.conteudo === "string" ? body.conteudo.trim() : "";
  if (!conteudo) return jsonResponse({ erro: "Conteúdo da regra é obrigatório." }, 400);

  const { regra, erro } = await inserirRegraTreinamento(conteudo);
  if (erro) return jsonResponse({ erro: `Erro ao adicionar treinamento: ${erro}` }, 500);
  return jsonResponse({ regra });
}

async function handleExcluirTreinamento(body: any) {
  const id = body?.id;
  if (id === undefined || id === null || id === "") {
    return jsonResponse({ erro: "id da regra é obrigatório." }, 400);
  }

  const idNumero = Number(id);
  if (!Number.isFinite(idNumero)) {
    return jsonResponse({ erro: "id da regra inválido." }, 400);
  }

  const { ok, erro } = await apagarRegraTreinamento(idNumero);
  if (!ok) return jsonResponse({ erro: `Erro ao excluir treinamento: ${erro}` }, 500);
  return jsonResponse({ sucesso: true });
}

// ===== Ações de regras gerais de venda (painel "📏 Regras gerais de venda") =====

async function handleCarregarRegrasGerais() {
  const { conteudo, erro } = await buscarConfig("regras_gerais");
  if (erro) return jsonResponse({ erro: `Erro ao carregar regras gerais: ${erro}` }, 500);
  return jsonResponse({ conteudo });
}

async function handleSalvarRegrasGerais(body: any) {
  const conteudo: string = typeof body?.conteudo === "string" ? body.conteudo : "";
  const r = await salvarConfig("regras_gerais", conteudo);
  if (!r.ok) return jsonResponse({ erro: `Erro ao salvar regras gerais: ${r.erro}` }, 500);
  return jsonResponse({ sucesso: true });
}

// ===== Ações de clientes (CRUD do painel "👥 Clientes", sempre via service role) =====

async function handleListarClientes() {
  const r = await chamarRestClientes("?select=*&order=criado_em.desc");
  if (!r.ok) return jsonResponse({ erro: `Erro ao listar clientes: ${r.erro}` }, 500);
  return jsonResponse({ clientes: r.dados });
}

async function handleSalvarCliente(body: any) {
  const c = body?.cliente ?? {};
  if (!c.nome || !String(c.nome).trim()) {
    return jsonResponse({ erro: "Nome do cliente é obrigatório." }, 400);
  }
  const payload = {
    nome: String(c.nome).trim(),
    contato: c.contato || null,
    eu_atendo: c.eu_atendo === true,
    sem_promocao: c.sem_promocao === true,
    pagamento_antecipado: c.pagamento_antecipado === true,
    observacoes: c.observacoes || null,
    ativo: true,
  };
  const r = await chamarRestClientes("", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) return jsonResponse({ erro: `Erro ao salvar cliente: ${r.erro}` }, 500);
  return jsonResponse({ cliente: Array.isArray(r.dados) ? r.dados[0] : r.dados });
}

async function handleEditarCliente(body: any) {
  const id = body?.id;
  const c = body?.cliente ?? {};
  if (!id) return jsonResponse({ erro: "id do cliente é obrigatório." }, 400);

  const payload: Record<string, unknown> = {};
  if (typeof c.nome === "string") payload.nome = c.nome.trim();
  if ("contato" in c) payload.contato = c.contato || null;
  if (typeof c.eu_atendo === "boolean") payload.eu_atendo = c.eu_atendo;
  if (typeof c.sem_promocao === "boolean") payload.sem_promocao = c.sem_promocao;
  if (typeof c.pagamento_antecipado === "boolean") payload.pagamento_antecipado = c.pagamento_antecipado;
  if ("observacoes" in c) payload.observacoes = c.observacoes || null;
  if (typeof c.ativo === "boolean") payload.ativo = c.ativo;

  const r = await chamarRestClientes(`?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) return jsonResponse({ erro: `Erro ao editar cliente: ${r.erro}` }, 500);
  return jsonResponse({ cliente: Array.isArray(r.dados) ? r.dados[0] : r.dados });
}

async function handleExcluirCliente(body: any) {
  const id = body?.id;
  if (!id) return jsonResponse({ erro: "id do cliente é obrigatório." }, 400);

  const r = await chamarRestClientes(`?id=eq.${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  });
  if (!r.ok) return jsonResponse({ erro: `Erro ao excluir cliente: ${r.erro}` }, 500);
  return jsonResponse({ sucesso: true });
}

// ===== Ações de preço especial por cliente (ficha da cliente no painel) =====

async function handleListarPrecosEspeciais(body: any) {
  const clienteId = body?.cliente_id;
  if (!clienteId) return jsonResponse({ erro: "cliente_id é obrigatório." }, 400);

  const r = await chamarRestPrecosEspeciais(
    `?cliente_id=eq.${encodeURIComponent(clienteId)}&select=id,produto_id,preco_m2,atualizado_em&order=atualizado_em.desc`
  );
  if (!r.ok) return jsonResponse({ erro: `Erro ao listar preços especiais: ${r.erro}` }, 500);

  const linhas: any[] = Array.isArray(r.dados) ? r.dados : [];
  const idsProdutos = [...new Set(linhas.map((l) => l.produto_id))];
  let nomesPorId: Record<string, string> = {};
  if (idsProdutos.length > 0) {
    const filtro = idsProdutos.map((id) => `"${id}"`).join(",");
    const rp = await chamarRestProdutos(`?id=in.(${filtro})&select=id,nome`);
    if (rp.ok && Array.isArray(rp.dados)) {
      nomesPorId = Object.fromEntries(rp.dados.map((p: any) => [p.id, p.nome]));
    }
  }

  const precos = linhas.map((l) => ({ ...l, produto_nome: nomesPorId[l.produto_id] ?? "(produto removido)" }));
  return jsonResponse({ precos_especiais: precos });
}

async function handleSalvarPrecoEspecialPainel(body: any) {
  const clienteId = body?.cliente_id;
  const produtoId = body?.produto_id;
  const precoM2 = Number(body?.preco_m2);
  if (!clienteId || !produtoId) return jsonResponse({ erro: "cliente_id e produto_id são obrigatórios." }, 400);
  if (!Number.isFinite(precoM2) || precoM2 <= 0) return jsonResponse({ erro: "preco_m2 inválido." }, 400);

  const r = await salvarPrecoEspecial(clienteId, produtoId, precoM2);
  if (!r.ok) return jsonResponse({ erro: `Erro ao salvar preço especial: ${r.erro}` }, 500);
  return jsonResponse({ preco_especial: Array.isArray(r.dados) ? r.dados[0] : r.dados });
}

async function handleExcluirPrecoEspecial(body: any) {
  const id = body?.id;
  if (!id) return jsonResponse({ erro: "id é obrigatório." }, 400);

  const r = await chamarRestPrecosEspeciais(`?id=eq.${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  });
  if (!r.ok) return jsonResponse({ erro: `Erro ao excluir preço especial: ${r.erro}` }, 500);
  return jsonResponse({ sucesso: true });
}

async function salvarPrecoEspecial(clienteId: string, produtoId: string, precoM2: number) {
  return chamarRestPrecosEspeciais(`?on_conflict=cliente_id,produto_id`, {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      cliente_id: clienteId,
      produto_id: produtoId,
      preco_m2: precoM2,
      atualizado_em: new Date().toISOString(),
    }),
  });
}

// ===== Ações da "Bolha da Lumi" (app Android) =====
// Comandos ditados/escritos pela Jéssica no app da bolha são sempre
// registrados na tabela "comandos" com origem "bolha", pra aparecer no
// histórico "Comandos da bolha" do painel.

async function handleComandoBolha(body: any) {
  const texto: string = typeof body?.texto === "string" ? body.texto.trim() : "";
  if (!texto) {
    return jsonResponse({ erro: "Texto do comando é obrigatório." }, 400);
  }

  const payload = {
    texto,
    tipo: "bolha",
    status: "pendente",
    origem: "bolha",
  };

  const r = await chamarRestComandos("", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) return jsonResponse({ erro: `Erro ao salvar comando: ${r.erro}` }, 500);
  return jsonResponse({ ok: true });
}

// Grava um comando da bolha já respondido (pergunta ou pedido) no histórico.
async function registrarComandoBolha(opcoes: {
  texto: string;
  tipo: "pergunta" | "pedido" | "orcamento";
  resposta: string;
  pedidoId?: string | null;
  numeroPedido?: string | null;
}) {
  const payload = {
    texto: opcoes.texto,
    tipo: opcoes.tipo,
    status: "respondido",
    origem: "bolha",
    resposta: opcoes.resposta,
    pedido_id: opcoes.pedidoId ?? null,
    numero_pedido: opcoes.numeroPedido ?? null,
  };
  await chamarRestComandos("", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(payload),
  });
}

// Busca os comandos mais recentes da bolha (respondidos, dentro de uma janela
// de tempo) e monta um bloco de texto com "o que já foi dito" nessa conversa
// — pra perguntar_bolha e criar_pedido_bolha não perguntarem de novo algo que
// a Jéssica já disse ou que a própria Lumi já respondeu há pouco.
async function buscarContextoRecenteBolha(): Promise<string> {
  const r = await chamarRestComandos(
    "?origem=eq.bolha&status=eq.respondido&select=texto,tipo,resposta,criado_em&order=criado_em.desc&limit=15"
  );
  if (!r.ok || !Array.isArray(r.dados) || r.dados.length === 0) return "";

  const JANELA_MS = 6 * 60 * 60 * 1000; // 6 horas — cobre um turno de trabalho
  const agora = Date.now();

  const recentes = (r.dados as { texto: string; tipo: string | null; resposta: string | null; criado_em: string }[])
    .filter((c) => {
      const t = new Date(c.criado_em).getTime();
      return Number.isFinite(t) && agora - t <= JANELA_MS;
    })
    .reverse(); // do mais antigo pro mais recente, pra ficar em ordem cronológica

  if (recentes.length === 0) return "";

  return recentes
    .map((c) => {
      const hora = new Date(c.criado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      const rotulo = c.tipo === "pedido" ? "Pedido" : "Pergunta";
      const resp = (c.resposta || "").trim();
      return `[${hora}] ${rotulo} dela: "${c.texto}" → Lumi respondeu: "${resp}"`;
    })
    .join("\n");
}

async function handleListarComandosBolha() {
  const r = await chamarRestComandos(
    "?origem=eq.bolha&select=id,texto,tipo,resposta,status,criado_em&order=criado_em.desc&limit=200"
  );
  if (!r.ok) return jsonResponse({ erro: `Erro ao listar comandos da bolha: ${r.erro}` }, 500);
  return jsonResponse({ comandos: r.dados });
}

// ----- "perguntar_bolha": a Lumi responde direto na barrinha, em modo dono -----

// ----- Comando de preço especial por cliente num material "por metro" -----
// Ex: "Lumi, pra cliente Maria, o adesivo branco brilho faz a R$ 100 o metro"
// ou "volta o preço normal da cliente Maria no adesivo branco brilho".

function pareceComandoPrecoEspecial(texto: string): boolean {
  const t = normalizar(texto);
  return (
    t.includes("preco especial") ||
    t.includes("volta o preco normal") ||
    t.includes("tira o preco especial") ||
    t.includes("remove o preco especial") ||
    (t.includes("o metro") && /(fica|faz|vale|cobra|passa a ser)/.test(t))
  );
}

type ComandoPrecoEspecial = {
  cliente_nome: string | null;
  produto_nome: string | null;
  preco_m2: number | null;
  remover: boolean;
};

async function extrairComandoPrecoEspecial(
  texto: string
): Promise<{ comando: ComandoPrecoEspecial | null; erro: string | null }> {
  if (!GROQ_API_KEY) return { comando: null, erro: "GROQ_API_KEY não configurada no projeto." };

  const systemPrompt = `Você ajuda a dona de uma gráfica (LumiLife Comunicação Visual) a definir ou remover um preço especial por metro quadrado, pra uma cliente específica, num material cadastrado como "por metro" (ex: adesivo vinil).\n\nExtraia do texto e responda SOMENTE com um JSON válido, neste formato exato:\n{"cliente_nome": "..." ou null, "produto_nome": "..." ou null, "preco_m2": numero ou null, "remover": true ou false}\n\nRegras:\n- "cliente_nome": nome da cliente citada, ou null se não citou ninguém.\n- "produto_nome": nome do material citado.\n- "preco_m2": o valor em reais por metro quadrado dito no comando, como número (ex: 100 pra "R$ 100 o metro"). Deixe null quando for um comando de remoção.\n- "remover": true quando ela pedir pra voltar o preço normal / tirar o preço especial desse material pra essa cliente; false quando ela estiver definindo um valor novo.\n- Nunca invente nomes ou valores que não apareceram no texto.`;

  try {
    const resp = await fetch(GROQ_CHAT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: texto },
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return { comando: null, erro: `Erro na Groq (${resp.status}): ${errText.slice(0, 200)}` };
    }

    const data = await resp.json();
    const conteudo: string = data?.choices?.[0]?.message?.content ?? "{}";

    let extraido: any;
    try {
      extraido = JSON.parse(conteudo);
    } catch {
      return { comando: null, erro: "A IA não retornou um JSON válido." };
    }

    return {
      comando: {
        cliente_nome: typeof extraido?.cliente_nome === "string" && extraido.cliente_nome.trim() ? extraido.cliente_nome.trim() : null,
        produto_nome: typeof extraido?.produto_nome === "string" && extraido.produto_nome.trim() ? extraido.produto_nome.trim() : null,
        preco_m2: typeof extraido?.preco_m2 === "number" && Number.isFinite(extraido.preco_m2) ? extraido.preco_m2 : null,
        remover: extraido?.remover === true,
      },
      erro: null,
    };
  } catch (e) {
    return { comando: null, erro: `Falha ao extrair comando: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function aplicarComandoPrecoEspecial(comando: ComandoPrecoEspecial): Promise<string> {
  const { produtos: produtosAtivos } = await buscarProdutosAtivos();
  const produtosMetro = produtosAtivos.filter((p) => p.tipo_cobranca === "metro");
  const [produto] = selecionarPorPalavras(comando.produto_nome ?? "", produtosMetro, 1);

  if (!produto || !produto.id) {
    return `Não encontrei um material cadastrado "por metro" chamado "${comando.produto_nome}".`;
  }

  if (comando.remover) {
    if (!comando.cliente_nome) {
      return "Pra remover um preço especial preciso saber de qual cliente.";
    }
    const cliente = await buscarClienteAssistentePorNome(comando.cliente_nome);
    if (!cliente.ok || !Array.isArray(cliente.dados) || cliente.dados.length === 0) {
      return `Não encontrei a cliente "${comando.cliente_nome}" cadastrada.`;
    }
    await chamarRestPrecosEspeciais(
      `?cliente_id=eq.${cliente.dados[0].id}&produto_id=eq.${produto.id}`,
      { method: "DELETE", headers: { Prefer: "return=minimal" } }
    );
    return `Preço especial de "${produto.nome}" removido pra ${cliente.dados[0].nome} — volta pro preço normal de R$ ${Number(produto.preco_m2 ?? 0).toFixed(2)}/m².`;
  }

  if (comando.preco_m2 == null || comando.preco_m2 <= 0) {
    return `Não entendi o valor do metro pra "${produto.nome}". Qual valor eu uso?`;
  }

  if (!comando.cliente_nome) {
    return `Combinado: só pra esse orçamento, "${produto.nome}" fica a R$ ${comando.preco_m2.toFixed(2)} o metro (não salvei preço especial pra nenhuma cliente, já que você não citou o nome dela).`;
  }

  const { id: clienteId, erro: erroCliente } = await buscarOuCriarClienteAssistente(comando.cliente_nome);
  if (!clienteId) {
    return `Erro ao localizar/cadastrar a cliente "${comando.cliente_nome}": ${erroCliente ?? "erro desconhecido"}.`;
  }

  const r = await salvarPrecoEspecial(clienteId, produto.id, comando.preco_m2);
  if (!r.ok) {
    return `Erro ao salvar o preço especial: ${r.erro}`;
  }

  return `Guardado ✓ pra ${comando.cliente_nome}, "${produto.nome}" passa a ser R$ ${comando.preco_m2.toFixed(2)} o metro.`;
}

async function handlePerguntarBolha(body: any, token: string, userId: string | null) {
  const texto: string = typeof body?.texto === "string" ? body.texto.trim() : "";
  if (!texto) {
    return jsonResponse({ erro: "Texto da pergunta é obrigatório." }, 400);
  }

  // Pergunta/comando financeiro (pagamento, dívida, despesa, entrada) feito
  // pelo mesmo caminho que ela já usa pra tudo (perguntar_bolha) — detecta
  // ANTES do fluxo normal de pergunta, senão cai no histórico/treinamento
  // e nunca chega a consultar o Precy+ de verdade.
  if (await pareceComandoFinanceiro(texto)) {
    return await handleFinanceiroBolha(body, token, userId);
  }

  // Orçamento (criar ou aprovar/virar pedido) — mesma lógica: detecta ANTES
  // do fluxo normal de pergunta, porque é esse o único caminho que o app
  // de verdade chama pra comando ditado/digitado.
  if (pareceComandoOrcamento(texto)) {
    return await handleOrcamentoBolha(body, token);
  }

  if (!GROQ_API_KEY) {
    return jsonResponse({ erro: "GROQ_API_KEY não configurada no projeto." });
  }

  if (pareceComandoPrecoEspecial(texto)) {
    const { comando, erro: erroComando } = await extrairComandoPrecoEspecial(texto);
    if (comando && comando.produto_nome) {
      const resposta = await aplicarComandoPrecoEspecial(comando);
      await registrarComandoBolha({ texto, tipo: "pergunta", resposta });
      return jsonResponse({ ok: true, resposta });
    }
    if (erroComando) console.error("Falha ao extrair comando de preço especial:", erroComando);
    // Não deu pra extrair um comando de preço especial com produto claro: segue o fluxo normal de pergunta.
  }

  const clienteNomeInformado: string | null =
    typeof body?.cliente_nome === "string" && body.cliente_nome.trim() ? body.cliente_nome.trim() : null;

  const { texto: treinamento } = await buscarTreinamentoConcatenado();
  const blocoTreinamento = treinamento && treinamento.trim()
    ? `Instruções permanentes de comportamento definidas pela Jéssica — seguir SEMPRE, com prioridade sobre qualquer outra orientação deste prompt:\n${treinamento.trim()}\n`
    : "";

  const { produtos: todosAtivos } = await buscarProdutosAtivos();
  const { produtosParaSelecao } = await obterRegrasGerais(todosAtivos);
  const { selecionados } = selecionarProdutosParaPrompt(texto, produtosParaSelecao);
  const produtosTexto = formatarProdutos(selecionados);
  const blocoCalculoMetro = await montarBlocoCalculoMetro(texto, produtosParaSelecao, clienteNomeInformado, true);
  const blocoPrecoVariacao = montarBlocoPrecoVariacao(texto, produtosParaSelecao, true);

  const contextoRecente = await buscarContextoRecenteBolha();
  const blocoContexto = contextoRecente
    ? `Contexto recente desta conversa com ela pela bolha (do mais antigo pro mais recente — inclui perguntas, respostas suas e pedidos já criados, com o número deles quando houve):\n${contextoRecente}\n`
    : "";

  const systemPrompt = `${blocoTreinamento}Você é a Lumi, a assistente de IA da loja LumiLife Comunicação Visual, falando agora diretamente com a Jéssica (a dona da loja), e não com uma cliente. Modo dono: seja direta e curta, sem saudação, sem tom de venda — é ela te perguntando algo rápido pela "bolha" do app, pra ler numa barrinha pequena.\n\n${INFO_LOJA}\n\nBase de produtos relevante pra essa pergunta (pode haver outros produtos além desses):\n${produtosTexto}\n${blocoCalculoMetro}\n${blocoPrecoVariacao}\n\n${blocoContexto}\nRegras:\n- Se ela perguntar um preço já informando medida e quantidade, calcule o valor TOTAL a partir do preço unitário da base (preço unitário × quantidade) e mostre a conta, ex: "4 × R$ 49,90 = R$ 199,60".\n- NUNCA pergunte de novo algo que já está no texto dela agora OU no contexto recente acima (produto, valor, cliente, número de pedido etc.) — use essa informação direto. Só pergunte o que realmente não apareceu em nenhum dos dois. Se o texto de agora contradisser o contexto, vale o texto de agora.\n- Se ela perguntar o número/status de um pedido (ex: "qual o número do pedido da Tainá"), procure no contexto recente acima pela resposta de "Pedido" mais recente que bata com o nome citado e responda citando o número, o item e o valor. Se tiver mais de um pedido recente pra mesma pessoa, use o mais recente. Se não achar nada no contexto, diga que não tem esse pedido no histórico recente.\n- Nunca invente preço. Se o produto não tiver um preço fixo na base (só "conforme tabela", "sob orçamento" etc.) e não tiver vindo no contexto, ou você não tiver certeza de qual produto ela quis dizer, responda só com uma pergunta curta pedindo exatamente a informação que falta — nada de explicações longas.\n- Nunca use o fluxo de venda de cliente (não peça medida/quantidade como se fosse atender uma cliente): aqui é só responder o que ela perguntou, com o que já foi dito.\n- Resposta sempre curta (no máximo 2-3 frases), em português do Brasil.\n\nResponda SOMENTE com um JSON válido, neste formato exato:\n{"resposta": "texto direto da resposta, ou da pergunta curta pedindo o que falta"}`;

  try {
    const resp = await fetch(GROQ_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: texto },
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return jsonResponse({ erro: `Erro na Groq (${resp.status}): ${errText.slice(0, 200)}` });
    }

    const data = await resp.json();
    const conteudo: string = data?.choices?.[0]?.message?.content ?? "{}";

    let resultado: any;
    try {
      resultado = JSON.parse(conteudo);
    } catch {
      return jsonResponse({ erro: "A IA não retornou um JSON válido." });
    }

    const resposta: string = typeof resultado?.resposta === "string" ? resultado.resposta.trim() : "";
    if (!resposta) {
      return jsonResponse({ erro: "A IA não retornou uma resposta." });
    }

    await registrarComandoBolha({ texto, tipo: "pergunta", resposta });

    return jsonResponse({ ok: true, resposta });
  } catch (e) {
    return jsonResponse({ erro: `Falha ao chamar a Groq: ${e instanceof Error ? e.message : String(e)}` });
  }
}

// ----- "criar_pedido_bolha": extrai um pedido do texto e cria no Precy+ -----

type ItemPedidoExtraido = {
  produto_nome: string | null;
  variacao: string | null;
  quantidade: number | null;
};

type PedidoExtraido = {
  cliente_nome: string | null;
  repetir_pedido_de: string | null;
  itens: ItemPedidoExtraido[];
  valor_total_falado: number | null;
  pagamento: string | null;
  prazo_ou_obs: string | null;
};

async function extrairPedidoDoTexto(
  texto: string,
  contextoRecente: string
): Promise<{ pedido: PedidoExtraido | null; erro: string | null }> {
  if (!GROQ_API_KEY) return { pedido: null, erro: "GROQ_API_KEY não configurada no projeto." };

  const blocoContexto = contextoRecente
    ? `Contexto recente da conversa dela com a Lumi pela bolha (do mais antigo pro mais recente — pode conter o produto, valor, cliente ou pagamento que o comando de agora está retomando com um pronome, tipo "desse", "dele", "a mesma"):\n${contextoRecente}\n\n`
    : "";

  const systemPrompt = `Você ajuda a dona de uma gráfica (LumiLife Comunicação Visual) a registrar um pedido de venda a partir de um comando falado/digitado por ela.\n\n${blocoContexto}Extraia do TEXTO DE AGORA (abaixo) e responda SOMENTE com um JSON válido, neste formato exato:\n{"cliente_nome": "..." ou null, "repetir_pedido_de": "..." ou null, "itens": [{"produto_nome": "...", "variacao": "..." ou null, "quantidade": numero ou null}], "valor_total_falado": numero ou null, "pagamento": "..." ou null, "prazo_ou_obs": "..." ou null}\n\nRegras:\n- "cliente_nome": nome do cliente citado no comando. Se o texto de agora não citar o nome mas o contexto recente acima mostrar claramente de quem é esse pedido (ex: ela perguntou algo sobre um produto e logo em seguida manda montar o pedido "pra fulana"), use o nome do texto de agora normalmente; só puxe do contexto se o texto de agora usar um pronome tipo "pra ela"/"desse cliente" sem repetir o nome. Nunca invente um nome que não apareceu em nenhum dos dois.\n- "repetir_pedido_de": SÓ preencha quando ela disser algo como "repete o pedido do fulano" ou "igual ao último pedido dele/dela" — nesse caso coloque aqui o nome do cliente citado e deixe "itens" como lista vazia.\n- "itens": cada produto mencionado. Se o texto de agora se referir a um produto do contexto recente por pronome (ex: "desse caderno", "o mesmo adesivo", "aquele kit"), identifique no contexto QUAL produto era e preencha "produto_nome" com o nome completo dele (não deixe genérico). Quantidade: número dito agora; se não foi dita agora mas apareceu no contexto pra esse mesmo produto, reaproveite; se realmente não ficou clara em nenhum dos dois e é claramente 1 unidade (ex: "uma caneca", "desse caderno" no singular), use 1; senão null.\n- "valor_total_falado": preencha se ela disser um valor em reais explícito pro pedido agora (ex: "no total 199,60"), OU se o valor do produto já foi informado pela própria Lumi numa resposta do contexto recente acima (ex: ela perguntou o preço, a Lumi respondeu R$ 30, e agora ela manda montar o pedido desse item) — nesse caso use esse valor como o total pra quantidade do pedido. Caso não haja valor em nenhum dos dois, null.\n- "pagamento": a condição de pagamento dita agora (ex: "na retirada", "já pagou", "50% de sinal", "à vista"), ou null se não foi dito nem agora nem no contexto.\n- "prazo_ou_obs": prazo combinado ou observação extra dita agora, ou null.\n- Nunca invente produto, cliente, quantidade ou valor que não foram ditos em nenhum dos dois (texto de agora ou contexto). Na dúvida entre inventar e deixar null, deixe null.\n- O texto de agora sempre vale mais que o contexto se os dois disserem coisas diferentes.\n\nO texto de agora vem a seguir, como mensagem do usuário. Não escreva nada antes ou depois do JSON.`;

  try {
    const resp = await fetch(GROQ_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: texto },
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return { pedido: null, erro: `Erro na Groq (${resp.status}): ${errText.slice(0, 200)}` };
    }

    const data = await resp.json();
    const conteudo: string = data?.choices?.[0]?.message?.content ?? "{}";

    let extraido: any;
    try {
      extraido = JSON.parse(conteudo);
    } catch {
      return { pedido: null, erro: "A IA não retornou um JSON válido." };
    }

    const pedido: PedidoExtraido = {
      cliente_nome: typeof extraido?.cliente_nome === "string" && extraido.cliente_nome.trim() ? extraido.cliente_nome.trim() : null,
      repetir_pedido_de: typeof extraido?.repetir_pedido_de === "string" && extraido.repetir_pedido_de.trim() ? extraido.repetir_pedido_de.trim() : null,
      itens: Array.isArray(extraido?.itens)
        ? extraido.itens.map((i: any) => ({
            produto_nome: typeof i?.produto_nome === "string" && i.produto_nome.trim() ? i.produto_nome.trim() : null,
            variacao: typeof i?.variacao === "string" && i.variacao.trim() ? i.variacao.trim() : null,
            quantidade: typeof i?.quantidade === "number" && Number.isFinite(i.quantidade) && i.quantidade > 0 ? i.quantidade : null,
          }))
        : [],
      valor_total_falado: typeof extraido?.valor_total_falado === "number" && Number.isFinite(extraido.valor_total_falado) ? extraido.valor_total_falado : null,
      pagamento: typeof extraido?.pagamento === "string" && extraido.pagamento.trim() ? extraido.pagamento.trim() : null,
      prazo_ou_obs: typeof extraido?.prazo_ou_obs === "string" && extraido.prazo_ou_obs.trim() ? extraido.prazo_ou_obs.trim() : null,
    };

    return { pedido, erro: null };
  } catch (e) {
    return { pedido: null, erro: `Falha ao extrair pedido: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// Tenta extrair um ÚNICO preço unitário confiável do texto livre do campo
// "preco" da base de produtos. Nunca inventa: se o texto é uma tabela, faixa
// ou "sob orçamento", devolve null (vira pergunta pra Jéssica, nunca um chute).
function extrairPrecoUnitario(precoTexto: string | null | undefined): number | null {
  if (!precoTexto) return null;
  const textoNormalizado = normalizar(precoTexto);
  const sinaisDeTabela = ["conforme tabela", "sob orcamento", "a partir de", "variaco", "ate r$", "acima de"];
  if (sinaisDeTabela.some((s) => textoNormalizado.includes(s))) return null;

  const ocorrencias = [...precoTexto.matchAll(/R\$\s*([\d.]+,\d{2}|\d+)/g)];
  if (ocorrencias.length !== 1) return null;

  const bruto = ocorrencias[0][1].replace(/\./g, "").replace(",", ".");
  const valor = parseFloat(bruto);
  return Number.isFinite(valor) ? valor : null;
}

function formatarReais(valor: number): string {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// ===== Preço por variação/quantidade (lote) — nunca multiplicar de novo =====
// Produtos como "panfleto A6" tem preços por LOTE cadastrados em texto livre
// (preco/variacoes/opcoes), ex: "100un de R$35,00; 500un de R$85,00". Esse
// valor já é o TOTAL daquele lote — nunca deve ser multiplicado pela
// quantidade de novo. Esta função extrai esses pares (quantidade, valor
// total) quando existirem; se não existir nenhum, o produto é tratado como
// preço simples por unidade (comportamento antigo, ainda correto nesse caso).
type NivelPreco = { quantidade: number; valorTotal: number };

// Tenta ler uma tabela cruzada "tamanho × quantidade" (ex: "Medidas —
// 50un / 100un / 200un: 3x3: R$ 18,00 / R$ 22,00 / R$ 30,00; 5x5: R$ 22,00
// / R$ 28,00 / R$ 35,00") — a lista de quantidades aparece UMA vez no
// cabeçalho e cada tamanho tem sua própria linha de preços, na mesma ordem.
// Só funciona quando o texto dela cita o tamanho (ex: "5x5"); sem isso não
// dá pra saber qual linha usar, então devolve [].
function extrairNiveisPrecoTabela(textoCompleto: string, textoComando: string): NivelPreco[] {
  const cabecalho = /((?:\d+\s*un\s*\/\s*){1,}\d+\s*un)\s*:/i.exec(textoCompleto);
  if (!cabecalho) return [];
  const quantidades = [...cabecalho[1].matchAll(/(\d+)\s*un/gi)].map((m) => parseInt(m[1], 10));
  if (quantidades.length < 2) return [];

  const tamanho = /(\d+)\s*x\s*(\d+)/i.exec(textoComando);
  if (!tamanho) return [];
  const rotulo = `${tamanho[1]}x${tamanho[2]}`;

  const linha = new RegExp(`\\b${rotulo}\\s*:\\s*([^;]+)`, "i").exec(textoCompleto);
  if (!linha) return [];

  const precos = [...linha[1].matchAll(/R\$\s*([\d.]+,\d{2}|\d+)/g)].map((m) =>
    parseFloat(m[1].replace(/\./g, "").replace(",", "."))
  );
  if (precos.length !== quantidades.length) return [];

  return quantidades.map((quantidade, i) => ({ quantidade, valorTotal: precos[i] }));
}

function extrairNiveisPreco(produto: Produto, textoComando: string): NivelPreco[] {
  const textoCompleto = [produto.preco, produto.variacoes, produto.opcoes].filter(Boolean).join(" | ");
  if (!textoCompleto) return [];

  const daTabela = extrairNiveisPrecoTabela(textoCompleto, textoComando);
  if (daTabela.length > 0) return daTabela;

  const regex = /(\d+)\s*(?:un\.?|unid(?:ades)?|pe[çc]as?)\s*(?:de|:|-|–)?\s*R\$\s*([\d.]+,\d{2}|\d+)/gi;
  const niveis: NivelPreco[] = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(textoCompleto)) !== null) {
    const quantidade = parseInt(m[1], 10);
    const valorTotal = parseFloat(m[2].replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(quantidade) && quantidade > 0 && Number.isFinite(valorTotal)) {
      niveis.push({ quantidade, valorTotal });
    }
  }
  return niveis;
}

function buscarNivelExato(niveis: NivelPreco[], quantidade: number): NivelPreco | null {
  return niveis.find((n) => n.quantidade === quantidade) ?? null;
}

// Pega a primeira quantidade mencionada no texto junto de uma palavra de
// unidade (ex: "100 unidades", "300un") — usada só pra injetar a conta já
// pronta no prompt da IA; nunca decide pedido sozinha.
function extrairQuantidadeComUnidade(texto: string): number | null {
  const m = /(\d+)\s*(?:un\.?|unidades?|pe[çc]as?)\b/i.exec(texto);
  return m ? parseInt(m[1], 10) : null;
}

function formatarNiveisPreco(niveis: NivelPreco[]): string {
  return niveis
    .slice()
    .sort((a, b) => a.quantidade - b.quantidade)
    .map((n) => `${n.quantidade} un = R$ ${n.valorTotal.toFixed(2)}`)
    .join(", ");
}

// Monta o bloco de instrução sobre preço por lote/variação pra entrar no
// prompt, evitando o bug de multiplicar um valor que já é total. Só age
// quando a mensagem cita uma quantidade com unidade (ex: "100un") e acha um
// produto não-metro com níveis de preço cadastrados.
function montarBlocoPrecoVariacao(texto: string, produtosAtivos: Produto[], modoDona: boolean): string {
  const quantidade = extrairQuantidadeComUnidade(texto);
  if (!quantidade) return "";

  const candidatos = produtosAtivos.filter((p) => p.tipo_cobranca !== "metro");
  const [produto] = selecionarPorPalavras(texto, candidatos, 1);
  if (!produto) return "";

  const niveis = extrairNiveisPreco(produto, texto);
  if (niveis.length === 0) return "";

  const nivel = buscarNivelExato(niveis, quantidade);
  if (nivel) {
    return `\nATENÇÃO: o preço de "${produto.nome}" pra ${quantidade} un já é o valor TOTAL do lote (R$ ${nivel.valorTotal.toFixed(2)}) — NÃO multiplique por quantidade de novo, use esse valor pronto.`;
  }

  const listaNiveis = formatarNiveisPreco(niveis);
  return modoDona
    ? `\nATENÇÃO: "${produto.nome}" não tem um preço cadastrado pra exatamente ${quantidade} un. NÃO invente um valor. Avise que essa quantidade não está cadastrada e mostre as quantidades que existem: ${listaNiveis}.`
    : `\nATENÇÃO: "${produto.nome}" não tem um preço cadastrado pra exatamente ${quantidade} un. NÃO invente um valor. Diga que vai confirmar esse valor com a equipe e ofereça a quantidade mais próxima que já está cadastrada: ${listaNiveis}.`;
}

function mapearStatusPagamento(pagamento: string | null): { payment_status: string; paid_at: string | null } {
  if (!pagamento) return { payment_status: "pending", paid_at: null };
  const texto = normalizar(pagamento);
  if (texto.includes("ja pagou") || texto.includes("pago") || texto.includes("quitado") || texto.includes("a vista")) {
    return { payment_status: "paid", paid_at: new Date().toISOString() };
  }
  if (texto.includes("sinal") || texto.includes("entrada") || texto.includes("50%") || texto.includes("parcial")) {
    return { payment_status: "partial", paid_at: null };
  }
  return { payment_status: "pending", paid_at: null };
}

// Busca um cliente do Precy+ pelo nome (match parcial, case-insensitive); se
// não achar, cria um cadastro simples só com o nome.
// Distância de Levenshtein simples (número mínimo de edições pra transformar
// uma string na outra) — usada só pra achar nome de cliente parecido quando a
// transcrição erra uma letra (ex.: "Tainás" por "Tainá").
function distanciaLevenshtein(a: string, b: string): number {
  const linhas = a.length + 1;
  const colunas = b.length + 1;
  const dp: number[][] = Array.from({ length: linhas }, () => new Array(colunas).fill(0));
  for (let i = 0; i < linhas; i++) dp[i][0] = i;
  for (let j = 0; j < colunas; j++) dp[0][j] = j;
  for (let i = 1; i < linhas; i++) {
    for (let j = 1; j < colunas; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + custo);
    }
  }
  return dp[linhas - 1][colunas - 1];
}

// Acha, entre clientes já cadastrados, nomes parecidos com o que foi
// dito/digitado (tolera erro pequeno de transcrição: letra trocada, "s" a
// mais/a menos, acento). Compara contra o nome completo e contra cada parte
// dele (porque normalmente só o primeiro nome é dito). Devolve TODOS os
// cadastros dentro da tolerância, ordenados do mais parecido pro menos —
// se vier mais de um, quem chama pergunta em vez de escolher sozinho.
function encontrarClientesParecidos(
  nomeBuscado: string,
  candidatos: { id: string; name: string }[]
): { id: string; name: string }[] {
  const alvo = normalizar(nomeBuscado.trim());
  if (!alvo) return [];

  const melhorPorId = new Map<string, { candidato: { id: string; name: string }; distancia: number }>();

  for (const candidato of candidatos) {
    const partes = [normalizar(candidato.name), ...normalizar(candidato.name).split(/\s+/)];
    let melhorDoCandidato = Infinity;
    for (const parte of partes) {
      if (!parte) continue;
      const distancia = distanciaLevenshtein(alvo, parte);
      const toleravel = Math.max(1, Math.round(Math.min(alvo.length, parte.length) / 4));
      if (distancia <= toleravel && distancia < melhorDoCandidato) {
        melhorDoCandidato = distancia;
      }
    }
    if (melhorDoCandidato < Infinity) {
      melhorPorId.set(candidato.id, { candidato, distancia: melhorDoCandidato });
    }
  }

  return Array.from(melhorPorId.values())
    .sort((a, b) => a.distancia - b.distancia)
    .map((v) => v.candidato);
}

async function buscarOuCriarClientePrecy(
  token: string,
  nomeBuscado: string
): Promise<{ id: string | null; erro: string | null; pergunta: string | null }> {
  const busca = await chamarRestPrecy(
    "customers",
    `?company_id=eq.${PRECY_COMPANY_ID}&name=ilike.*${encodeURIComponent(nomeBuscado)}*&select=id,name&limit=5`,
    token
  );
  if (!busca.ok) return { id: null, erro: `Erro ao buscar cliente no Precy+: ${busca.erro}`, pergunta: null };

  if (Array.isArray(busca.dados) && busca.dados.length > 0) {
    return { id: busca.dados[0].id, erro: null, pergunta: null };
  }

  // Não achou por substring exata — antes de cadastrar cliente nova, confere
  // se não é só erro de transcrição de alguém já cadastrada (nunca cria sem
  // perguntar quando há um cadastro parecido).
  const todosBusca = await chamarRestPrecy(
    "customers",
    `?company_id=eq.${PRECY_COMPANY_ID}&select=id,name&limit=1000`,
    token
  );
  const candidatos = todosBusca.ok && Array.isArray(todosBusca.dados) ? (todosBusca.dados as { id: string; name: string }[]) : [];
  const parecidos = encontrarClientesParecidos(nomeBuscado, candidatos);
  if (parecidos.length === 1) {
    return {
      id: null,
      erro: null,
      pergunta: `Achei "${parecidos[0].name}" já cadastrada, parecido com "${nomeBuscado}" — é dela? Se for, só confirmar; se for outra pessoa, me diga o nome certinho que eu cadastro nova.`,
    };
  }
  if (parecidos.length > 1) {
    const lista = parecidos.map((c) => `"${c.name}"`).join(", ");
    return {
      id: null,
      erro: null,
      pergunta: `"${nomeBuscado}" ficou parecido com mais de uma cliente cadastrada: ${lista}. Qual delas é (ou é outra pessoa mesmo, pra eu cadastrar nova)?`,
    };
  }

  const criacao = await chamarRestPrecy("customers", "", token, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ company_id: PRECY_COMPANY_ID, name: nomeBuscado }),
  });
  if (!criacao.ok) return { id: null, erro: `Erro ao cadastrar cliente no Precy+: ${criacao.erro}`, pergunta: null };

  const criado = Array.isArray(criacao.dados) ? criacao.dados[0] : criacao.dados;
  return { id: criado?.id ?? null, erro: null, pergunta: null };
}

function capitalizarFrase(s: string): string {
  const t = s.trim();
  if (!t) return t;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

type ProdutoPrecy = {
  id: string;
  name: string;
  final_price: number | null;
  selling_price: number | null;
};

type ResultadoBuscaProdutoPrecy =
  | { tipo: "achado"; produto: ProdutoPrecy }
  | { tipo: "ambiguo"; candidatos: string[] }
  | { tipo: "nao_achado" };

// Busca um produto JÁ CADASTRADO no catálogo real do Precy (tabela
// "products" da empresa LumiLife) por aproximação de nome — tolerante a
// variação de como ela dita (ex.: "caderno personalizado A5" casa com
// "Caderno A5 100 Folhas..."). É SEMPRE a primeira fonte checada antes de
// criar um item avulso: se o produto existe no cadastro, o pedido tem que
// usar ele (id, nome oficial e preço do cadastro), nunca texto livre.
//
// A pontuação pesa cada palavra pela raridade dela no catálogo (tipo
// IDF): palavras comuns a quase todo o catálogo ("personalizado", "a5")
// contam pouco, e a palavra que só aparece em poucos produtos (ex.:
// "caderno") decide o empate. Mesmo assim pode sobrar empate real entre
// produtos muito parecidos (ex.: várias coleções temáticas de "Caderno
// ... A5") — nesse caso, se só um dos empatados não é uma coleção
// temática/datada, ele ganha (ditar "personalizado" normalmente quer
// dizer o produto base, não uma coleção pronta); se mesmo assim sobrar
// mais de um candidato, devolve "ambiguo" em vez de chutar.
async function buscarProdutoPrecyPorNome(
  token: string,
  termoBusca: string
): Promise<ResultadoBuscaProdutoPrecy> {
  const busca = await chamarRestPrecy(
    "products",
    `?company_id=eq.${PRECY_COMPANY_ID}&is_active=eq.true&select=id,name,final_price,selling_price`,
    token
  );
  if (!busca.ok || !Array.isArray(busca.dados)) return { tipo: "nao_achado" };

  const palavrasBusca = normalizar(termoBusca)
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 2 && !STOPWORDS_BUSCA.has(p));
  if (palavrasBusca.length === 0) return { tipo: "nao_achado" };

  const produtos = busca.dados as any[];
  const nomesNormalizados = produtos.map((p) => normalizar(p.name || ""));

  // Peso de cada palavra = 1 / quantos produtos do catálogo a contêm
  // (palavra rara pesa mais, palavra comum pesa pouco).
  const pesoPalavra: Record<string, number> = {};
  for (const palavra of palavrasBusca) {
    const ocorrencias = nomesNormalizados.filter((n) => n.includes(palavra)).length;
    pesoPalavra[palavra] = ocorrencias > 0 ? 1 / ocorrencias : 0;
  }

  let melhorPontuacao = 0;
  const candidatosComMelhorPontuacao: any[] = [];
  for (let i = 0; i < produtos.length; i++) {
    const nomeNormalizado = nomesNormalizados[i];
    let pontuacao = 0;
    for (const palavra of palavrasBusca) {
      if (nomeNormalizado.includes(palavra)) pontuacao += pesoPalavra[palavra];
    }
    if (pontuacao <= 0) continue;
    if (pontuacao > melhorPontuacao + 1e-9) {
      melhorPontuacao = pontuacao;
      candidatosComMelhorPontuacao.length = 0;
      candidatosComMelhorPontuacao.push(produtos[i]);
    } else if (Math.abs(pontuacao - melhorPontuacao) <= 1e-9) {
      candidatosComMelhorPontuacao.push(produtos[i]);
    }
  }

  if (candidatosComMelhorPontuacao.length === 0) return { tipo: "nao_achado" };

  let melhor = candidatosComMelhorPontuacao[0];
  if (candidatosComMelhorPontuacao.length > 1) {
    const naoColecao = candidatosComMelhorPontuacao.filter(
      (p) => !normalizar(p.name || "").includes("colecao")
    );
    if (naoColecao.length === 1) {
      melhor = naoColecao[0];
    } else {
      return {
        tipo: "ambiguo",
        candidatos: candidatosComMelhorPontuacao.map((p) => p.name),
      };
    }
  }

  return {
    tipo: "achado",
    produto: {
      id: melhor.id,
      name: melhor.name,
      final_price: melhor.final_price != null ? Number(melhor.final_price) : null,
      selling_price: melhor.selling_price != null ? Number(melhor.selling_price) : null,
    },
  };
}

type ItemParaCriar = {
  name: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
  product_id?: string | null;
  description?: string | null;
  avulso?: boolean;
};

async function handleCriarPedidoBolha(body: any, token: string) {
  const texto: string = typeof body?.texto === "string" ? body.texto.trim() : "";
  if (!texto) {
    return jsonResponse({ erro: "Texto do pedido é obrigatório." }, 400);
  }

  const contextoRecente = await buscarContextoRecenteBolha();
  const { pedido, erro: erroExtracao } = await extrairPedidoDoTexto(texto, contextoRecente);
  if (!pedido) {
    return jsonResponse({ erro: erroExtracao || "Não consegui interpretar o pedido." });
  }

  // ----- Caminho 1: repetir o último pedido de um cliente -----
  if (pedido.repetir_pedido_de) {
    const clienteBusca = await chamarRestPrecy(
      "customers",
      `?company_id=eq.${PRECY_COMPANY_ID}&name=ilike.*${encodeURIComponent(pedido.repetir_pedido_de)}*&select=id,name&limit=5`,
      token
    );
    if (!clienteBusca.ok) {
      return jsonResponse({ erro: `Erro ao buscar cliente: ${clienteBusca.erro}` }, 500);
    }
    const clienteEncontrado = Array.isArray(clienteBusca.dados) ? clienteBusca.dados[0] : null;
    if (!clienteEncontrado) {
      const pergunta = `Não encontrei a cliente "${pedido.repetir_pedido_de}" cadastrada no Precy. Confirma o nome certinho?`;
      await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
      return jsonResponse({ ok: true, resposta: pergunta });
    }

    const ultimoPedidoBusca = await chamarRestPrecy(
      "orders",
      `?company_id=eq.${PRECY_COMPANY_ID}&customer_id=eq.${clienteEncontrado.id}&order=created_at.desc&limit=1&select=id,service_name`,
      token
    );
    if (!ultimoPedidoBusca.ok || !Array.isArray(ultimoPedidoBusca.dados) || ultimoPedidoBusca.dados.length === 0) {
      const pergunta = `Não achei nenhum pedido anterior de ${clienteEncontrado.name} pra repetir.`;
      await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
      return jsonResponse({ ok: true, resposta: pergunta });
    }
    const ultimoPedido = ultimoPedidoBusca.dados[0];

    const itensBusca = await chamarRestPrecy(
      "order_items",
      `?order_id=eq.${ultimoPedido.id}&select=name,quantity,unit_price,subtotal,product_id,description`,
      token
    );
    if (!itensBusca.ok || !Array.isArray(itensBusca.dados) || itensBusca.dados.length === 0) {
      return jsonResponse({ erro: `Erro ao buscar itens do pedido anterior: ${itensBusca.erro || "nenhum item encontrado"}` }, 500);
    }

    // Repetição mantém os itens exatamente como estavam, inclusive o
    // vínculo com o produto cadastrado (product_id), quando havia.
    const itensParaCriar: ItemParaCriar[] = itensBusca.dados.map((i: any) => ({
      name: i.name,
      quantity: Number(i.quantity),
      unit_price: Number(i.unit_price),
      subtotal: Number(i.subtotal),
      product_id: i.product_id ?? null,
      description: i.description ?? null,
    }));

    return await criarPedidoNoPrecy({
      token,
      texto,
      clienteId: clienteEncontrado.id,
      clienteNome: clienteEncontrado.name,
      itensParaCriar,
      pagamento: pedido.pagamento,
      prazoOuObs: pedido.prazo_ou_obs ? `${pedido.prazo_ou_obs} (repetição do pedido anterior)` : "Repetição do pedido anterior.",
    });
  }

  // ----- Caminho 2: pedido novo -----
  if (!pedido.cliente_nome) {
    const pergunta = "Pra quem é esse pedido? Me diga o nome do cliente.";
    await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
    return jsonResponse({ ok: true, resposta: pergunta });
  }

  const itensValidos = pedido.itens.filter((i) => i.produto_nome);
  if (itensValidos.length === 0) {
    const pergunta = "Qual produto é esse pedido? Não identifiquei nenhum item.";
    await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
    return jsonResponse({ ok: true, resposta: pergunta });
  }

  const itemSemQuantidade = itensValidos.find((i) => !i.quantidade);
  if (itemSemQuantidade) {
    const pergunta = `Quantos "${itemSemQuantidade.produto_nome}" você quer no pedido?`;
    await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
    return jsonResponse({ ok: true, resposta: pergunta });
  }

  const { produtos: produtosAtivos } = await buscarProdutosAtivos();

  const itensParaCriar: ItemParaCriar[] = [];
  for (const item of itensValidos) {
    const quantidade = item.quantidade as number;
    const termoBusca = `${item.produto_nome} ${item.variacao ?? ""}`.trim();

    // valor_total_falado cobre o pedido inteiro só quando há 1 item — pra
    // não ter que "adivinhar" rateio entre produtos diferentes. Quando ela
    // diz o valor explicitamente, ele sempre prevalece sobre o preço do
    // cadastro — mas o item continua linkado ao produto cadastrado (se achar
    // um), só o preço é o que ela falou.
    const valorFaladoPrevalece = pedido.valor_total_falado != null && itensValidos.length === 1;

    // 0) Material cadastrado "por metro" na base da assistente: tem prioridade
    // sobre o catálogo do Precy e sobre preço fixo — precisa de medida (área)
    // pra calcular o valor, e respeita o preço especial da cliente se houver.
    const produtoMetroDoItem = buscarProdutoPorMetro(termoBusca, produtosAtivos);
    if (produtoMetroDoItem && produtoMetroDoItem.id) {
      const medida = extrairMedidaQuantidade(texto);
      if (!medida) {
        const pergunta = `Qual a medida (largura x altura) de "${produtoMetroDoItem.nome}" pra esse pedido? Esse material é cobrado por metro quadrado.`;
        await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
        return jsonResponse({ ok: true, resposta: pergunta });
      }

      const { precoM2, especial } = await obterPrecoM2Efetivo(produtoMetroDoItem, pedido.cliente_nome);
      if (precoM2 == null) {
        const pergunta = `"${produtoMetroDoItem.nome}" não tem preço de m² cadastrado. Qual valor eu uso?`;
        await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
        return jsonResponse({ ok: true, resposta: pergunta });
      }

      const calculo = calcularPrecoPorMetro({
        larguraM: medida.larguraM,
        alturaM: medida.alturaM,
        quantidade: quantidade || medida.quantidade,
        precoM2,
        minimoValor: produtoMetroDoItem.minimo_valor != null ? Number(produtoMetroDoItem.minimo_valor) : null,
      });

      itensParaCriar.push({
        name: produtoMetroDoItem.nome,
        quantity: quantidade || medida.quantidade,
        unit_price: Math.round((calculo.valorFinal / (quantidade || medida.quantidade)) * 100) / 100,
        subtotal: calculo.valorFinal,
        description: `Medida ${medida.larguraM}m × ${medida.alturaM}m — área ${calculo.area} m²${especial ? " — preço especial da cliente" : ""}`,
      });
      continue;
    }

    // 1) Primeiro tenta casar com o catálogo REAL do Precy (produtos da
    // empresa, com id, nome oficial e preço de cadastro) — é esse cadastro
    // que vale pro pedido de verdade, nunca texto solto.
    const resultadoPrecy = await buscarProdutoPrecyPorNome(token, termoBusca);

    if (resultadoPrecy.tipo === "ambiguo") {
      const lista = resultadoPrecy.candidatos.map((n) => `"${n}"`).join(", ");
      const pergunta = `Encontrei mais de um produto cadastrado parecido com "${item.produto_nome}": ${lista}. Qual deles é?`;
      await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
      return jsonResponse({ ok: true, resposta: pergunta });
    }

    const produtoPrecy = resultadoPrecy.tipo === "achado" ? resultadoPrecy.produto : null;
    if (produtoPrecy) {
      const descricaoVariacao = item.variacao ? `Variação: ${item.variacao}` : null;

      if (valorFaladoPrevalece) {
        const valorFalado = pedido.valor_total_falado as number;
        itensParaCriar.push({
          name: produtoPrecy.name,
          quantity: quantidade,
          unit_price: Math.round((valorFalado / quantidade) * 100) / 100,
          subtotal: valorFalado,
          product_id: produtoPrecy.id,
          description: descricaoVariacao,
        });
        continue;
      }

      const precoBase =
        produtoPrecy.final_price && produtoPrecy.final_price > 0
          ? produtoPrecy.final_price
          : produtoPrecy.selling_price && produtoPrecy.selling_price > 0
          ? produtoPrecy.selling_price
          : null;

      if (precoBase == null) {
        const pergunta = `"${produtoPrecy.name}" está cadastrado no Precy mas sem preço base definido. Qual valor eu uso nesse pedido?`;
        await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
        return jsonResponse({ ok: true, resposta: pergunta });
      }

      itensParaCriar.push({
        name: produtoPrecy.name,
        quantity: quantidade,
        unit_price: precoBase,
        subtotal: Math.round(precoBase * quantidade * 100) / 100,
        product_id: produtoPrecy.id,
        description: descricaoVariacao,
      });
      continue;
    }

    // 2) Não achou no catálogo do Precy: tenta na base de produtos da
    // assistente (ainda é cadastro, só não tem id do catálogo real pra linkar).
    if (!valorFaladoPrevalece) {
      const [produtoAssistente] = selecionarPorPalavras(termoBusca, produtosAtivos, 1);
      if (produtoAssistente) {
        // Primeiro tenta achar a VARIAÇÃO EXATA (produto + quantidade) nos
        // níveis de preço por lote cadastrados (ex: "100un de R$35,00") —
        // esse valor já é o TOTAL, nunca multiplica de novo pela quantidade.
        const niveis = extrairNiveisPreco(produtoAssistente, termoBusca);
        if (niveis.length > 0) {
          const nivel = buscarNivelExato(niveis, quantidade);
          if (!nivel) {
            const pergunta = `"${produtoAssistente.nome}" não tem preço cadastrado pra ${quantidade} un. As quantidades cadastradas são: ${formatarNiveisPreco(niveis)}. Qual delas é, ou qual o valor certo pra essa quantidade?`;
            await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
            return jsonResponse({ ok: true, resposta: pergunta });
          }
          itensParaCriar.push({
            name: produtoAssistente.nome,
            quantity: quantidade,
            unit_price: Math.round((nivel.valorTotal / quantidade) * 100) / 100,
            subtotal: nivel.valorTotal,
          });
          continue;
        }

        const precoUnitario = extrairPrecoUnitario(produtoAssistente.preco);
        if (precoUnitario == null) {
          const pergunta = `"${produtoAssistente.nome}" não tem um preço fixo cadastrado (${produtoAssistente.preco ?? "sem preço"}). Qual valor eu uso nesse pedido?`;
          await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
          return jsonResponse({ ok: true, resposta: pergunta });
        }
        itensParaCriar.push({
          name: produtoAssistente.nome,
          quantity: quantidade,
          unit_price: precoUnitario,
          subtotal: Math.round(precoUnitario * quantidade * 100) / 100,
        });
        continue;
      }

      // 3) Não achou em lugar nenhum e ela não disse um valor: não dá pra
      // inventar preço — pergunta em vez de criar item avulso no escuro.
      const pergunta = `Não encontrei "${item.produto_nome}" cadastrado (nem no Precy nem na base da assistente). Qual é o produto certo (ou o valor dele, se for mesmo um item avulso)?`;
      await registrarComandoBolha({ texto, tipo: "pedido", resposta: pergunta });
      return jsonResponse({ ok: true, resposta: pergunta });
    }

    // Não achou em lugar nenhum, mas ela disse o valor explicitamente: vira
    // item avulso mesmo, com descrição limpa (nunca a frase crua) e a
    // confirmação final avisa que é item avulso.
    const valorFalado = pedido.valor_total_falado as number;
    const nomeLimpo = capitalizarFrase(item.produto_nome as string) + (item.variacao ? ` (${item.variacao})` : "");
    itensParaCriar.push({
      name: nomeLimpo,
      quantity: quantidade,
      unit_price: Math.round((valorFalado / quantidade) * 100) / 100,
      subtotal: valorFalado,
      avulso: true,
    });
  }

  const { id: clienteId, erro: erroCliente, pergunta: perguntaCliente } = await buscarOuCriarClientePrecy(token, pedido.cliente_nome);
  if (perguntaCliente) {
    await registrarComandoBolha({ texto, tipo: "pedido", resposta: perguntaCliente });
    return jsonResponse({ ok: true, resposta: perguntaCliente });
  }
  if (!clienteId) {
    return jsonResponse({ erro: erroCliente || "Erro ao localizar/cadastrar cliente no Precy+." }, 500);
  }

  return await criarPedidoNoPrecy({
    token,
    texto,
    clienteId,
    clienteNome: pedido.cliente_nome,
    itensParaCriar,
    pagamento: pedido.pagamento,
    prazoOuObs: pedido.prazo_ou_obs,
  });
}

async function criarPedidoNoPrecy(opcoes: {
  token: string;
  texto: string;
  clienteId: string;
  clienteNome: string;
  itensParaCriar: ItemParaCriar[];
  pagamento: string | null;
  prazoOuObs: string | null;
}) {
  const { token, texto, clienteId, clienteNome, itensParaCriar, pagamento, prazoOuObs } = opcoes;

  const subtotal = Math.round(itensParaCriar.reduce((soma, i) => soma + i.subtotal, 0) * 100) / 100;
  const { payment_status, paid_at } = mapearStatusPagamento(pagamento);

  const notasPartes = ["Pedido criado pela Lumi (Precy Assistente) via bolha"];
  if (pagamento) notasPartes.push(`Pagamento: ${pagamento}`);
  if (prazoOuObs) notasPartes.push(prazoOuObs);

  const criacaoPedido = await chamarRestPrecy("orders", "?select=id,order_number", token, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      company_id: PRECY_COMPANY_ID,
      customer_id: clienteId,
      order_number: "",
      status: "pending",
      payment_status,
      paid_at,
      subtotal,
      total: subtotal,
      service_name: itensParaCriar[0].name,
      notes: notasPartes.join(" · "),
      order_date: new Date().toISOString().slice(0, 10),
      payment_method: pagamento,
      source: "manual",
      art_status: "nao_enviada",
    }),
  });

  if (!criacaoPedido.ok) {
    return jsonResponse({ erro: `Erro ao criar pedido no Precy+: ${criacaoPedido.erro}` }, 500);
  }

  const pedidoCriado = Array.isArray(criacaoPedido.dados) ? criacaoPedido.dados[0] : criacaoPedido.dados;
  const pedidoId = pedidoCriado?.id;
  if (!pedidoId) {
    return jsonResponse({ erro: "Pedido criado, mas o Precy+ não devolveu o id." }, 500);
  }

  const criacaoItens = await chamarRestPrecy("order_items", "", token, {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(
      itensParaCriar.map((i) => ({
        order_id: pedidoId,
        name: i.name,
        quantity: i.quantity,
        unit_price: i.unit_price,
        subtotal: i.subtotal,
        product_id: i.product_id ?? null,
        description: i.description ?? null,
      }))
    ),
  });

  if (!criacaoItens.ok) {
    return jsonResponse({ erro: `Pedido criado (id ${pedidoId}), mas falhou ao registrar os itens: ${criacaoItens.erro}` }, 500);
  }

  const numeroPedido: string = pedidoCriado?.order_number || `#${String(pedidoId).slice(0, 8)}`;

  const resumoItens = itensParaCriar
    .map((i) => `${i.quantity} ${i.name}${i.avulso ? " (produto não cadastrado — item avulso)" : ""}`)
    .join(" + ");
  const resposta = `Pedido criado ✓ nº ${numeroPedido} — ${clienteNome} — ${resumoItens} — ${formatarReais(subtotal)}${pagamento ? ` — ${pagamento}` : ""}`;

  await registrarComandoBolha({ texto, tipo: "pedido", resposta, pedidoId, numeroPedido });

  return jsonResponse({ ok: true, resposta, pedido_id: pedidoId, numero_pedido: numeroPedido });
}

// ===== Orçamentos da bolha (Prioridade 2) =====
// Cria orçamento de verdade no módulo Orçamentos do Precy+ (budgets/budget_items)
// e converte orçamento aprovado em pedido, sem redigitar. Reaproveita a mesma
// extração (extrairPedidoDoTexto) e o mesmo pipeline de resolução de item
// (por metro / catálogo Precy / base da assistente / avulso) do pedido, mas
// como função separada — pra não arriscar quebrar o caminho de pedido, que já
// está provado em produção. Entrega link público real pra abrir/compartilhar
// no celular (não existe PDF de pedido reaproveitável: só o de orçamento).
const ORCAMENTO_PALAVRAS_REGEX = /\borcamento\b|\borcar\b|\borcamentos\b/;
const ORCAMENTO_CONVERSAO_REGEX = /\baprovad|\baprova\b|\bconverte|\bconverter\b|vira pedido|virou pedido/;

function pareceComandoOrcamento(texto: string): boolean {
  return ORCAMENTO_PALAVRAS_REGEX.test(normalizar(texto));
}

async function handleOrcamentoBolha(body: any, token: string) {
  const texto: string = typeof body?.texto === "string" ? body.texto.trim() : "";
  if (!texto) {
    return jsonResponse({ erro: "Texto do orçamento é obrigatório." }, 400);
  }

  if (ORCAMENTO_CONVERSAO_REGEX.test(normalizar(texto))) {
    return await converterOrcamentoEmPedido(texto, token);
  }
  return await criarOrcamentoBolha(texto, token);
}

async function criarOrcamentoBolha(texto: string, token: string) {
  const contextoRecente = await buscarContextoRecenteBolha();
  const { pedido, erro: erroExtracao } = await extrairPedidoDoTexto(texto, contextoRecente);
  if (!pedido) {
    return jsonResponse({ erro: erroExtracao || "Não consegui interpretar o orçamento." });
  }

  if (!pedido.cliente_nome) {
    const pergunta = "Pra quem é esse orçamento? Me diga o nome do cliente.";
    await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
    return jsonResponse({ ok: true, resposta: pergunta });
  }

  const itensValidos = pedido.itens.filter((i) => i.produto_nome);
  if (itensValidos.length === 0) {
    const pergunta = "Qual produto é esse orçamento? Não identifiquei nenhum item.";
    await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
    return jsonResponse({ ok: true, resposta: pergunta });
  }

  const itemSemQuantidade = itensValidos.find((i) => !i.quantidade);
  if (itemSemQuantidade) {
    const pergunta = `Quantos "${itemSemQuantidade.produto_nome}" nesse orçamento?`;
    await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
    return jsonResponse({ ok: true, resposta: pergunta });
  }

  const { produtos: produtosAtivos } = await buscarProdutosAtivos();
  const itensParaCriar: ItemParaCriar[] = [];

  for (const item of itensValidos) {
    const quantidade = item.quantidade as number;
    const termoBusca = `${item.produto_nome} ${item.variacao ?? ""}`.trim();
    const valorFaladoPrevalece = pedido.valor_total_falado != null && itensValidos.length === 1;

    const produtoMetroDoItem = buscarProdutoPorMetro(termoBusca, produtosAtivos);
    if (produtoMetroDoItem && produtoMetroDoItem.id) {
      const medida = extrairMedidaQuantidade(texto);
      if (!medida) {
        const pergunta = `Qual a medida (largura x altura) de "${produtoMetroDoItem.nome}" pra esse orçamento? Esse material é cobrado por metro quadrado.`;
        await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
        return jsonResponse({ ok: true, resposta: pergunta });
      }

      const { precoM2, especial } = await obterPrecoM2Efetivo(produtoMetroDoItem, pedido.cliente_nome);
      if (precoM2 == null) {
        const pergunta = `"${produtoMetroDoItem.nome}" não tem preço de m² cadastrado. Qual valor eu uso?`;
        await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
        return jsonResponse({ ok: true, resposta: pergunta });
      }

      const calculo = calcularPrecoPorMetro({
        larguraM: medida.larguraM,
        alturaM: medida.alturaM,
        quantidade: quantidade || medida.quantidade,
        precoM2,
        minimoValor: produtoMetroDoItem.minimo_valor != null ? Number(produtoMetroDoItem.minimo_valor) : null,
      });

      itensParaCriar.push({
        name: produtoMetroDoItem.nome,
        quantity: quantidade || medida.quantidade,
        unit_price: Math.round((calculo.valorFinal / (quantidade || medida.quantidade)) * 100) / 100,
        subtotal: calculo.valorFinal,
        description: `Medida ${medida.larguraM}m × ${medida.alturaM}m — área ${calculo.area} m²${especial ? " — preço especial da cliente" : ""}`,
      });
      continue;
    }

    const resultadoPrecy = await buscarProdutoPrecyPorNome(token, termoBusca);
    if (resultadoPrecy.tipo === "ambiguo") {
      const lista = resultadoPrecy.candidatos.map((n) => `"${n}"`).join(", ");
      const pergunta = `Encontrei mais de um produto cadastrado parecido com "${item.produto_nome}": ${lista}. Qual deles é?`;
      await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
      return jsonResponse({ ok: true, resposta: pergunta });
    }

    const produtoPrecy = resultadoPrecy.tipo === "achado" ? resultadoPrecy.produto : null;
    if (produtoPrecy) {
      const descricaoVariacao = item.variacao ? `Variação: ${item.variacao}` : null;

      if (valorFaladoPrevalece) {
        const valorFalado = pedido.valor_total_falado as number;
        itensParaCriar.push({
          name: produtoPrecy.name,
          quantity: quantidade,
          unit_price: Math.round((valorFalado / quantidade) * 100) / 100,
          subtotal: valorFalado,
          product_id: produtoPrecy.id,
          description: descricaoVariacao,
        });
        continue;
      }

      const precoBase =
        produtoPrecy.final_price && produtoPrecy.final_price > 0
          ? produtoPrecy.final_price
          : produtoPrecy.selling_price && produtoPrecy.selling_price > 0
          ? produtoPrecy.selling_price
          : null;

      if (precoBase == null) {
        const pergunta = `"${produtoPrecy.name}" está cadastrado no Precy mas sem preço base definido. Qual valor eu uso nesse orçamento?`;
        await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
        return jsonResponse({ ok: true, resposta: pergunta });
      }

      itensParaCriar.push({
        name: produtoPrecy.name,
        quantity: quantidade,
        unit_price: precoBase,
        subtotal: Math.round(precoBase * quantidade * 100) / 100,
        product_id: produtoPrecy.id,
        description: descricaoVariacao,
      });
      continue;
    }

    if (!valorFaladoPrevalece) {
      const [produtoAssistente] = selecionarPorPalavras(termoBusca, produtosAtivos, 1);
      if (produtoAssistente) {
        const niveis = extrairNiveisPreco(produtoAssistente, termoBusca);
        if (niveis.length > 0) {
          const nivel = buscarNivelExato(niveis, quantidade);
          if (!nivel) {
            const pergunta = `"${produtoAssistente.nome}" não tem preço cadastrado pra ${quantidade} un. As quantidades cadastradas são: ${formatarNiveisPreco(niveis)}. Qual delas é, ou qual o valor certo pra essa quantidade?`;
            await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
            return jsonResponse({ ok: true, resposta: pergunta });
          }
          itensParaCriar.push({
            name: produtoAssistente.nome,
            quantity: quantidade,
            unit_price: Math.round((nivel.valorTotal / quantidade) * 100) / 100,
            subtotal: nivel.valorTotal,
          });
          continue;
        }

        const precoUnitario = extrairPrecoUnitario(produtoAssistente.preco);
        if (precoUnitario == null) {
          const pergunta = `"${produtoAssistente.nome}" não tem um preço fixo cadastrado (${produtoAssistente.preco ?? "sem preço"}). Qual valor eu uso nesse orçamento?`;
          await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
          return jsonResponse({ ok: true, resposta: pergunta });
        }
        itensParaCriar.push({
          name: produtoAssistente.nome,
          quantity: quantidade,
          unit_price: precoUnitario,
          subtotal: Math.round(precoUnitario * quantidade * 100) / 100,
        });
        continue;
      }

      const pergunta = `Não encontrei "${item.produto_nome}" cadastrado (nem no Precy nem na base da assistente). Qual é o produto certo (ou o valor dele, se for mesmo um item avulso)?`;
      await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
      return jsonResponse({ ok: true, resposta: pergunta });
    }

    const valorFalado = pedido.valor_total_falado as number;
    const nomeLimpo = capitalizarFrase(item.produto_nome as string) + (item.variacao ? ` (${item.variacao})` : "");
    itensParaCriar.push({
      name: nomeLimpo,
      quantity: quantidade,
      unit_price: Math.round((valorFalado / quantidade) * 100) / 100,
      subtotal: valorFalado,
      avulso: true,
    });
  }

  const { id: clienteId, erro: erroCliente, pergunta: perguntaCliente } = await buscarOuCriarClientePrecy(token, pedido.cliente_nome);
  if (perguntaCliente) {
    await registrarComandoBolha({ texto, tipo: "orcamento", resposta: perguntaCliente });
    return jsonResponse({ ok: true, resposta: perguntaCliente });
  }
  if (!clienteId) {
    return jsonResponse({ erro: erroCliente || "Erro ao localizar/cadastrar cliente no Precy+." }, 500);
  }

  const subtotal = Math.round(itensParaCriar.reduce((soma, i) => soma + i.subtotal, 0) * 100) / 100;
  const notasPartes = ["Orçamento criado pela Lumi (Precy Assistente) via bolha"];
  if (pedido.prazo_ou_obs) notasPartes.push(pedido.prazo_ou_obs);

  const criacaoOrcamento = await chamarRestPrecy("budgets", "?select=id,budget_number,public_token", token, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      company_id: PRECY_COMPANY_ID,
      customer_id: clienteId,
      budget_number: "",
      status: "draft",
      payment_status: "pending",
      subtotal,
      total: subtotal,
      notes: notasPartes.join(" · "),
    }),
  });

  if (!criacaoOrcamento.ok) {
    return jsonResponse({ erro: `Erro ao criar orçamento no Precy+: ${criacaoOrcamento.erro}` }, 500);
  }

  const orcamentoCriado = Array.isArray(criacaoOrcamento.dados) ? criacaoOrcamento.dados[0] : criacaoOrcamento.dados;
  const orcamentoId = orcamentoCriado?.id;
  if (!orcamentoId || !orcamentoCriado?.public_token) {
    return jsonResponse({ erro: "Orçamento criado, mas o Precy+ não devolveu o id/link." }, 500);
  }

  const criacaoItens = await chamarRestPrecy("budget_items", "", token, {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(
      itensParaCriar.map((i) => ({
        budget_id: orcamentoId,
        name: i.name,
        quantity: i.quantity,
        unit_price: i.unit_price,
        subtotal: i.subtotal,
        product_id: i.product_id ?? null,
        description: i.description ?? null,
      }))
    ),
  });

  if (!criacaoItens.ok) {
    return jsonResponse({ erro: `Orçamento criado (id ${orcamentoId}), mas falhou ao registrar os itens: ${criacaoItens.erro}` }, 500);
  }

  const numeroOrcamento: string = orcamentoCriado?.budget_number || `#${String(orcamentoId).slice(0, 8)}`;
  const link = `https://www.precyplus.com.br/loja/orcamento/${orcamentoCriado.public_token}`;
  const resumoItens = itensParaCriar
    .map((i) => `${i.quantity} ${i.name}${i.avulso ? " (produto não cadastrado — item avulso)" : ""}`)
    .join(" + ");
  const resposta = `Orçamento criado ✓ nº ${numeroOrcamento} — ${pedido.cliente_nome} — ${resumoItens} — ${formatarReais(subtotal)}. Link pra abrir/compartilhar no celular: ${link}`;

  await registrarComandoBolha({ texto, tipo: "orcamento", resposta, pedidoId: orcamentoId, numeroPedido: numeroOrcamento });

  return jsonResponse({ ok: true, resposta, orcamento_id: orcamentoId, numero_orcamento: numeroOrcamento, link });
}

async function converterOrcamentoEmPedido(texto: string, token: string) {
  const contextoRecente = await buscarContextoRecenteBolha();
  const { pedido } = await extrairPedidoDoTexto(texto, contextoRecente);
  if (!pedido || !pedido.cliente_nome) {
    const pergunta = "De qual cliente é o orçamento que foi aprovado?";
    await registrarComandoBolha({ texto, tipo: "orcamento", resposta: pergunta });
    return jsonResponse({ ok: true, resposta: pergunta });
  }

  const clienteBusca = await chamarRestPrecy(
    "customers",
    `?company_id=eq.${PRECY_COMPANY_ID}&name=ilike.*${encodeURIComponent(pedido.cliente_nome)}*&select=id,name&limit=6`,
    token
  );
  if (!clienteBusca.ok || !Array.isArray(clienteBusca.dados) || clienteBusca.dados.length === 0) {
    const resposta = `Não encontrei a cliente "${pedido.cliente_nome}" cadastrada.`;
    await registrarComandoBolha({ texto, tipo: "orcamento", resposta });
    return jsonResponse({ ok: true, resposta });
  }
  if (clienteBusca.dados.length > 1) {
    const resposta = `Encontrei mais de uma cliente com esse nome: ${clienteBusca.dados.map((c: any) => c.name).join(", ")}. Qual delas?`;
    await registrarComandoBolha({ texto, tipo: "orcamento", resposta });
    return jsonResponse({ ok: true, resposta });
  }
  const cliente = clienteBusca.dados[0];

  const orcamentosBusca = await chamarRestPrecy(
    "budgets",
    `?company_id=eq.${PRECY_COMPANY_ID}&customer_id=eq.${cliente.id}&status=neq.converted&status=neq.rejected&select=id,budget_number,total,status&order=created_at.desc&limit=5`,
    token
  );
  if (!orcamentosBusca.ok || !Array.isArray(orcamentosBusca.dados) || orcamentosBusca.dados.length === 0) {
    const resposta = `${cliente.name} não tem orçamento em aberto pra converter.`;
    await registrarComandoBolha({ texto, tipo: "orcamento", resposta });
    return jsonResponse({ ok: true, resposta });
  }
  if (orcamentosBusca.dados.length > 1) {
    const lista = orcamentosBusca.dados.map((o: any) => `${o.budget_number} (${formatarReais(Number(o.total))})`).join(", ");
    const resposta = `${cliente.name} tem mais de um orçamento em aberto: ${lista}. Qual deles?`;
    await registrarComandoBolha({ texto, tipo: "orcamento", resposta });
    return jsonResponse({ ok: true, resposta });
  }
  const orcamento = orcamentosBusca.dados[0];

  const itensBusca = await chamarRestPrecy(
    "budget_items",
    `?budget_id=eq.${orcamento.id}&select=name,quantity,unit_price,subtotal,product_id,description,width,height,area,measurement_unit`,
    token
  );
  if (!itensBusca.ok || !Array.isArray(itensBusca.dados) || itensBusca.dados.length === 0) {
    return jsonResponse({ erro: `Erro ao buscar itens do orçamento: ${itensBusca.erro || "nenhum item encontrado"}` }, 500);
  }

  const subtotal = Math.round((itensBusca.dados as any[]).reduce((soma, i) => soma + Number(i.subtotal ?? 0), 0) * 100) / 100;

  const criacaoPedido = await chamarRestPrecy("orders", "?select=id,order_number", token, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      company_id: PRECY_COMPANY_ID,
      customer_id: cliente.id,
      order_number: "",
      status: "pending",
      payment_status: "pending",
      subtotal,
      total: subtotal,
      service_name: itensBusca.dados[0].name,
      notes: `Pedido gerado a partir do orçamento ${orcamento.budget_number} (aprovado via bolha)`,
      order_date: new Date().toISOString().slice(0, 10),
      source: "manual",
      art_status: "nao_enviada",
    }),
  });

  if (!criacaoPedido.ok) {
    return jsonResponse({ erro: `Erro ao criar pedido a partir do orçamento: ${criacaoPedido.erro}` }, 500);
  }

  const pedidoCriado = Array.isArray(criacaoPedido.dados) ? criacaoPedido.dados[0] : criacaoPedido.dados;
  const pedidoId = pedidoCriado?.id;
  if (!pedidoId) {
    return jsonResponse({ erro: "Pedido criado, mas o Precy+ não devolveu o id." }, 500);
  }

  const criacaoItens = await chamarRestPrecy("order_items", "", token, {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(
      (itensBusca.dados as any[]).map((i) => ({
        order_id: pedidoId,
        name: i.name,
        quantity: i.quantity,
        unit_price: i.unit_price,
        subtotal: i.subtotal,
        product_id: i.product_id ?? null,
        description: i.description ?? null,
        width: i.width ?? null,
        height: i.height ?? null,
        area: i.area ?? null,
        measurement_unit: i.measurement_unit ?? null,
      }))
    ),
  });

  if (!criacaoItens.ok) {
    return jsonResponse({ erro: `Pedido criado (id ${pedidoId}), mas falhou ao copiar os itens do orçamento: ${criacaoItens.erro}` }, 500);
  }

  const atualizacaoOrcamento = await chamarRestPrecy("budgets", `?id=eq.${orcamento.id}`, token, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ status: "converted", converted_to_order_id: pedidoId, approved_at: new Date().toISOString() }),
  });
  if (!atualizacaoOrcamento.ok) {
    console.error("Pedido criado a partir do orçamento, mas falhou ao marcar orçamento como convertido:", atualizacaoOrcamento.erro);
  }

  const numeroPedido: string = pedidoCriado?.order_number || `#${String(pedidoId).slice(0, 8)}`;
  const resposta = `Orçamento ${orcamento.budget_number} aprovado e virou pedido ✓ nº ${numeroPedido} — ${cliente.name} — ${formatarReais(subtotal)}.`;

  await registrarComandoBolha({ texto, tipo: "orcamento", resposta, pedidoId, numeroPedido });

  return jsonResponse({ ok: true, resposta, pedido_id: pedidoId, numero_pedido: numeroPedido });
}

// ===== Financeiro da bolha (Prioridade 1) =====
// Pagamentos, despesas e consultas de saldo/entrada ditados pela bolha.
// Reaproveita as mesmas funções (RPC) do Precy+ que o painel já usa pra
// "Registrar Recebimento": register_order_payment (pedido específico),
// register_customer_receipt (sem pedido indicado — distribui do mais antigo
// pro mais novo e vira crédito o que sobrar), reverse_customer_receipt e
// delete_order_payment (desfazer). Nada de dinheiro é gravado sem a dona
// confirmar antes na barra da bolha.

type ComandoFinanceiroExtraido = {
  intencao:
    | "pagamento"
    | "despesa"
    | "consulta_divida"
    | "consulta_quem_deve"
    | "consulta_entrada"
    | "outro";
  cliente_nome: string | null;
  valor: number | null;
  fracao: "metade" | "tudo" | null;
  forma_pagamento: string | null;
  pedido_referencia: string | null;
  despesa_descricao: string | null;
  periodo: "hoje" | "semana" | "mes" | null;
};

async function extrairComandoFinanceiro(
  texto: string,
  contextoRecente: string
): Promise<{ comando: ComandoFinanceiroExtraido | null; erro: string | null }> {
  if (!GROQ_API_KEY) return { comando: null, erro: "GROQ_API_KEY não configurada no projeto." };

  const blocoContexto = contextoRecente
    ? `Contexto recente da conversa dela com a Lumi pela bolha:\n${contextoRecente}\n\n`
    : "";

  const systemPrompt = `Você ajuda a dona de uma gráfica a registrar pagamentos/despesas ou consultar o financeiro, a partir de um comando falado/digitado.\n\n${blocoContexto}Extraia do TEXTO DE AGORA e responda SOMENTE com um JSON válido, neste formato exato:\n{"intencao": "pagamento"|"despesa"|"consulta_divida"|"consulta_quem_deve"|"consulta_entrada"|"outro", "cliente_nome": "..." ou null, "valor": numero ou null, "fracao": "metade"|"tudo" ou null, "forma_pagamento": "..." ou null, "pedido_referencia": "..." ou null, "despesa_descricao": "..." ou null, "periodo": "hoje"|"semana"|"mes" ou null}\n\nRegras:\n- "pagamento": cliente pagou algo (ex: "a Jessica da Sweet Cookies pagou R$ 100", "fulano pagou metade", "fulano pagou tudo", "pagou a entrada do pedido da Elaine", "pagou o pedido PED-1234").\n- "despesa": ela quer registrar um gasto (ex: "registra uma despesa de R$ 50 com material"). "despesa_descricao" é o motivo/fornecedor citado.\n- "consulta_divida": pergunta quanto UM cliente específico ainda deve.\n- "consulta_quem_deve": pergunta quem está devendo (sem citar um cliente específico).\n- "consulta_entrada": pergunta quanto entrou num período (hoje/semana/mês).\n- "cliente_nome": nome do cliente citado agora, ou puxado do contexto só se o texto de agora usar pronome sem repetir o nome. Nunca invente.\n- "valor": valor em reais explícito dito agora (só número, sem "R$"). Null se não foi dito um valor explícito (ex: quando ela diz "metade" ou "tudo" em vez de número).\n- "fracao": "metade" ou "tudo" se foi isso que ela disse em vez de um valor exato; null se ela disse um valor exato.\n- "forma_pagamento": "pix", "dinheiro", "cartao", "boleto" ou "transferencia" se foi dito; null se não foi dito.\n- "pedido_referencia": número do pedido (ex: "PED-1234") ou frase indicando que é sobre um pedido específico (ex: "a entrada do pedido dela", "o pedido PED-1234"); null se o comando não citar nenhum pedido específico.\n- "periodo": "hoje", "semana" ou "mes" se perguntado quanto entrou; null caso contrário.\n- Nunca invente valor, cliente ou período que não foram ditos. Na dúvida, null.\n\nO texto de agora vem a seguir, como mensagem do usuário. Não escreva nada antes ou depois do JSON.`;

  try {
    const resp = await fetch(GROQ_CHAT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: texto },
        ],
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return { comando: null, erro: `Erro na Groq (${resp.status}): ${errText.slice(0, 200)}` };
    }
    const data = await resp.json();
    const conteudo: string = data?.choices?.[0]?.message?.content ?? "{}";
    let extraido: any;
    try {
      extraido = JSON.parse(conteudo);
    } catch {
      return { comando: null, erro: "A IA não retornou um JSON válido." };
    }
    const intencoesValidas = ["pagamento", "despesa", "consulta_divida", "consulta_quem_deve", "consulta_entrada", "outro"];
    const comando: ComandoFinanceiroExtraido = {
      intencao: intencoesValidas.includes(extraido?.intencao) ? extraido.intencao : "outro",
      cliente_nome: typeof extraido?.cliente_nome === "string" && extraido.cliente_nome.trim() ? extraido.cliente_nome.trim() : null,
      valor: typeof extraido?.valor === "number" && Number.isFinite(extraido.valor) && extraido.valor > 0 ? extraido.valor : null,
      fracao: extraido?.fracao === "metade" || extraido?.fracao === "tudo" ? extraido.fracao : null,
      forma_pagamento: typeof extraido?.forma_pagamento === "string" && extraido.forma_pagamento.trim() ? normalizar(extraido.forma_pagamento.trim()) : null,
      pedido_referencia: typeof extraido?.pedido_referencia === "string" && extraido.pedido_referencia.trim() ? extraido.pedido_referencia.trim() : null,
      despesa_descricao: typeof extraido?.despesa_descricao === "string" && extraido.despesa_descricao.trim() ? extraido.despesa_descricao.trim() : null,
      periodo: extraido?.periodo === "hoje" || extraido?.periodo === "semana" || extraido?.periodo === "mes" ? extraido.periodo : null,
    };
    return { comando, erro: null };
  } catch (e) {
    return { comando: null, erro: `Falha ao extrair comando financeiro: ${e instanceof Error ? e.message : String(e)}` };
  }
}

function formaPagamentoValida(f: string | null): string {
  const mapa: Record<string, string> = {
    pix: "pix",
    dinheiro: "dinheiro",
    cartao: "cartao",
    "cartao de credito": "cartao",
    "cartao de debito": "cartao",
    boleto: "boleto",
    transferencia: "transferencia",
  };
  if (f && mapa[f]) return mapa[f];
  return "pix"; // padrão financeiro quando não foi dita a forma
}

function hojeISO(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }); // YYYY-MM-DD
}

// Busca clientes do Precy+ pelo nome — NUNCA cria (diferente de
// buscarOuCriarClientePrecy, usada só na criação de pedido). Em dinheiro,
// nome ambíguo ou não encontrado tem que perguntar, nunca chutar.
async function buscarClientesPrecyPorNome(
  token: string,
  nome: string
): Promise<{ id: string; name: string }[]> {
  const r = await chamarRestPrecy(
    "customers",
    `?company_id=eq.${PRECY_COMPANY_ID}&name=ilike.*${encodeURIComponent(nome)}*&select=id,name&limit=6`,
    token
  );
  if (!r.ok || !Array.isArray(r.dados)) return [];
  return r.dados;
}

type PedidoAberto = {
  id: string;
  order_number: string | null;
  service_name: string | null;
  total: number;
  remaining_amount: number;
};

// "em aberto" = não cancelado E (payment_status ainda não é "paid" OU sobra
// saldo de verdade) — alguns pedidos no Precy têm payment_status="paid" com
// remaining_amount > 0 (dado inconsistente de edição manual/antiga), então
// nunca confia só no payment_status pra não esconder dívida real.
// O campo remaining_amount gravado na tabela orders NÃO é confiável (achado
// em produção: pedidos com remaining_amount desatualizado nos dois sentidos
// — uns mostrando saldo que já foi pago, outros mostrando zero quando na
// verdade nada foi pago). Por isso o saldo real de cada pedido é sempre
// calculado AO VIVO aqui (total - soma de payment_history), igual o painel
// faz — nunca lido direto da coluna.
async function buscarPedidosAbertosCliente(token: string, clienteId: string): Promise<PedidoAberto[]> {
  const pedidosBusca = await chamarRestPrecy(
    "orders",
    `?company_id=eq.${PRECY_COMPANY_ID}&customer_id=eq.${clienteId}&status=neq.cancelled&select=id,order_number,service_name,total,order_date,created_at&order=order_date.asc.nullslast,created_at.asc`,
    token
  );
  if (!pedidosBusca.ok || !Array.isArray(pedidosBusca.dados) || pedidosBusca.dados.length === 0) return [];
  const pedidos = pedidosBusca.dados as any[];

  const filtroIds = pedidos.map((p) => `"${p.id}"`).join(",");
  const pagosBusca = await chamarRestPrecy("payment_history", `?order_id=in.(${filtroIds})&select=order_id,amount`, token);
  const pagoPorPedido: Record<string, number> = {};
  if (pagosBusca.ok && Array.isArray(pagosBusca.dados)) {
    for (const p of pagosBusca.dados as any[]) {
      pagoPorPedido[p.order_id] = (pagoPorPedido[p.order_id] || 0) + Number(p.amount ?? 0);
    }
  }

  return pedidos
    .map((o) => {
      const total = Number(o.total ?? 0);
      const pago = pagoPorPedido[o.id] || 0;
      const remaining_amount = Math.max(0, Math.round((total - pago) * 100) / 100);
      return { id: o.id, order_number: o.order_number ?? null, service_name: o.service_name ?? null, total, remaining_amount };
    })
    .filter((p) => p.remaining_amount > 0.009);
}

// Recalcula e grava remaining_amount/payment_status do pedido depois de um
// pagamento (nenhum trigger do Precy+ faz isso sozinho pra pagamento criado
// fora do painel) — mesma regra que o painel usa: saldo = total - soma dos
// recebimentos já lançados pra esse pedido.
async function recalcularSaldoPedido(token: string, pedidoId: string): Promise<void> {
  const pedidoBusca = await chamarRestPrecy("orders", `?id=eq.${pedidoId}&select=id,total`, token);
  if (!pedidoBusca.ok || !Array.isArray(pedidoBusca.dados) || pedidoBusca.dados.length === 0) return;
  const total = Number(pedidoBusca.dados[0].total ?? 0);

  const pagosBusca = await chamarRestPrecy("payment_history", `?order_id=eq.${pedidoId}&select=amount`, token);
  const pago = pagosBusca.ok && Array.isArray(pagosBusca.dados)
    ? pagosBusca.dados.reduce((soma: number, p: any) => soma + Number(p.amount ?? 0), 0)
    : 0;

  const saldo = Math.max(0, Math.round((total - pago) * 100) / 100);
  const status = saldo <= 0.009 ? "paid" : pago > 0 ? "partial" : "pending";

  await chamarRestPrecy("orders", `?id=eq.${pedidoId}`, token, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ remaining_amount: saldo, payment_status: status }),
  });
}

function formatarPlanoDistribuicao(pedidos: PedidoAberto[], valor: number): { linhas: string[]; aplicado: number; credito: number } {
  let restante = valor;
  const linhas: string[] = [];
  for (const p of pedidos) {
    if (restante <= 0) break;
    if (p.remaining_amount <= 0) continue;
    const parte = Math.min(p.remaining_amount, restante);
    const quitado = parte >= p.remaining_amount - 0.009;
    linhas.push(
      `${p.order_number || p.id.slice(0, 8)} (${p.service_name || "Serviço"}): ${formatarReais(parte)}${quitado ? " — quita o pedido" : ` — fica parcial (faltam ${formatarReais(p.remaining_amount - parte)})`}`
    );
    restante = Math.round((restante - parte) * 100) / 100;
  }
  const aplicado = Math.round((valor - Math.max(0, restante)) * 100) / 100;
  const credito = Math.max(0, restante);
  return { linhas, aplicado, credito };
}

async function buscarAcaoFinanceiraPendente(): Promise<{ id: string; texto: string; acao: any } | null> {
  const r = await chamarRestComandos(
    "?origem=eq.bolha&tipo=eq.financeiro&status=eq.aguardando_confirmacao&select=id,texto,acao_pendente,criado_em&order=criado_em.desc&limit=1"
  );
  if (!r.ok || !Array.isArray(r.dados) || r.dados.length === 0) return null;
  const linha = r.dados[0];
  const idadeMs = Date.now() - new Date(linha.criado_em).getTime();
  if (idadeMs > 20 * 60 * 1000) return null; // pendência velha (>20min) expira sozinha
  return { id: linha.id, texto: linha.texto, acao: linha.acao_pendente };
}

async function marcarComandoFinanceiro(id: string, status: string, resposta: string, acao: any) {
  await chamarRestComandos(`?id=eq.${id}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ status, resposta, acao_pendente: acao }),
  });
}

async function criarComandoFinanceiroPendente(texto: string, resposta: string, acao: any) {
  await chamarRestComandos("", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ texto, tipo: "financeiro", status: "aguardando_confirmacao", origem: "bolha", resposta, acao_pendente: acao }),
  });
}

async function buscarUltimaAcaoFinanceiraExecutada(): Promise<{ id: string; acao: any } | null> {
  const r = await chamarRestComandos(
    "?origem=eq.bolha&tipo=eq.financeiro&status=eq.respondido&select=id,acao_pendente&order=criado_em.desc&limit=1"
  );
  if (!r.ok || !Array.isArray(r.dados) || r.dados.length === 0) return null;
  const linha = r.dados[0];
  if (!linha.acao_pendente || !linha.acao_pendente.executada) return null;
  return { id: linha.id, acao: linha.acao_pendente };
}

// Detecta se um texto vindo de "perguntar_bolha" é na verdade um comando/
// pergunta financeira (pagamento, dívida, despesa, entrada) — só por regex,
// sem custo de LLM, pra decidir se delega pra handleFinanceiroBolha. Um
// "confirma"/"cancela"/"desfaz" solto só conta como financeiro se já existe
// uma ação financeira esperando confirmação (senão pode ser sobre outra
// coisa, ex. confirmar um pedido).
const FINANCEIRO_PALAVRAS_REGEX =
  /\bpagou\b|\bpagament|\brecebeu\b|\breceb[ie]|\bdespesa\b|\bgastei\b|\bgasto\b|\bdivida\b|\bdeve\b|\bdevendo\b|quem (ta |esta )?devendo|quanto entrou|quanto recebi|quanto (ela|ele) deve/;
// "confirmo"/"confirmado"/"confirmando" etc. — \bconfirma\b sozinho NUNCA
// batia com "confirmo" (letra final diferente), por isso ela falava
// "confirmo" e nada acontecia. \bconfirm\w*\b cobre qualquer flexão.
// "sim"/"pode"/"isso" soltos só entram aqui porque isso só conta como
// financeiro se já existir ação pendente (checado logo abaixo) — não é
// risco de disparar à toa numa frase qualquer sem confirmação em aberto.
const FINANCEIRO_CONFIRMA_CANCELA_DESFAZ_REGEX =
  /\bconfirm\w*\b|\bpode confirmar\b|\bisso mesmo\b|\bmanda ver\b|\bsim\b|\bpode\b|\bisso\b|\bcancela\b|\bnao\b|\bdeixa pra la\b|\besquece (isso|essa)\b|\bdesfaz|\bdesfazer|\bestorna|\bestornar\b/;

async function pareceComandoFinanceiro(texto: string): Promise<boolean> {
  const t = normalizar(texto);
  if (FINANCEIRO_PALAVRAS_REGEX.test(t)) return true;
  if (!FINANCEIRO_CONFIRMA_CANCELA_DESFAZ_REGEX.test(t)) return false;
  const pendente = await buscarAcaoFinanceiraPendente();
  return !!pendente;
}

async function handleFinanceiroBolha(body: any, token: string, userId: string | null) {
  const texto: string = typeof body?.texto === "string" ? body.texto.trim() : "";
  if (!texto) return jsonResponse({ erro: "Texto do comando é obrigatório." }, 400);

  const textoNormalizado = normalizar(texto);
  // Cancelamento tem prioridade: "não confirma" tem que cancelar, não
  // confirmar (senão a palavra "confirma" ali dentro confundiria os dois).
  const ehCancelamento = /\bcancela\b|\bnao\b|\bdeixa pra la\b|\besquece (isso|essa)\b/.test(textoNormalizado);
  const ehConfirmacao =
    !ehCancelamento &&
    /\bconfirm\w*\b|\bpode confirmar\b|\bisso mesmo\b|\bmanda ver\b|\bsim\b|\bpode\b|\bisso\b/.test(textoNormalizado);
  const ehDesfazer = /\bdesfaz|\bdesfazer|\bestorna|\bestornar\b/.test(textoNormalizado);

  // ----- Confirmação/cancelamento de uma ação que já estava esperando -----
  const pendente = await buscarAcaoFinanceiraPendente();
  if (pendente && ehCancelamento && !ehConfirmacao) {
    await marcarComandoFinanceiro(pendente.id, "cancelado", "Cancelado — não registrei nada.", pendente.acao);
    return jsonResponse({ ok: true, resposta: "Combinado, não registrei nada." });
  }
  if (pendente && ehConfirmacao) {
    return await executarAcaoFinanceiraPendente(pendente, token, userId, texto);
  }

  // ----- Desfazer o último lançamento -----
  if (ehDesfazer) {
    const ultima = await buscarUltimaAcaoFinanceiraExecutada();
    if (!ultima) {
      return jsonResponse({ ok: true, resposta: "Não achei nenhum lançamento financeiro recente da bolha pra desfazer." });
    }
    return await desfazerAcaoFinanceira(ultima, token);
  }

  // ----- Comando novo: extrai intenção -----
  const contextoRecente = await buscarContextoRecenteBolha();
  const { comando, erro } = await extrairComandoFinanceiro(texto, contextoRecente);
  if (!comando) return jsonResponse({ erro: erro || "Não consegui interpretar o comando financeiro." });

  if (comando.intencao === "consulta_divida") {
    return await responderConsultaDivida(texto, comando, token);
  }
  if (comando.intencao === "consulta_quem_deve") {
    return await responderConsultaQuemDeve(texto, token);
  }
  if (comando.intencao === "consulta_entrada") {
    return await responderConsultaEntrada(texto, comando, token);
  }
  if (comando.intencao === "despesa") {
    return await prepararDespesaPendente(texto, comando);
  }
  if (comando.intencao === "pagamento") {
    return await prepararPagamentoPendente(texto, comando, token);
  }

  return jsonResponse({ ok: true, resposta: "Não entendi isso como um comando financeiro. Pode repetir de outro jeito?" });
}

async function prepararDespesaPendente(texto: string, comando: ComandoFinanceiroExtraido) {
  if (!comando.valor) {
    return jsonResponse({ ok: true, resposta: "Qual o valor dessa despesa?" });
  }
  const descricao = comando.despesa_descricao || "Despesa lançada pela bolha";
  const resumo = `Vou registrar uma despesa de ${formatarReais(comando.valor)} (${descricao}), forma: ${formaPagamentoValida(comando.forma_pagamento)}. Confirma?`;
  await criarComandoFinanceiroPendente(texto, resumo, {
    kind: "despesa",
    valor: comando.valor,
    descricao,
    forma_pagamento: formaPagamentoValida(comando.forma_pagamento),
  });
  return jsonResponse({ ok: true, resposta: resumo, aguardando_confirmacao: true });
}

async function prepararPagamentoPendente(texto: string, comando: ComandoFinanceiroExtraido, token: string) {
  if (!comando.cliente_nome) {
    return jsonResponse({ ok: true, resposta: "De qual cliente é esse pagamento?" });
  }
  const candidatos = await buscarClientesPrecyPorNome(token, comando.cliente_nome);
  if (candidatos.length === 0) {
    return jsonResponse({ ok: true, resposta: `Não encontrei nenhuma cliente chamada "${comando.cliente_nome}" cadastrada. Confere o nome?` });
  }
  if (candidatos.length > 1) {
    return jsonResponse({ ok: true, resposta: `Encontrei mais de uma cliente com esse nome: ${candidatos.map((c) => c.name).join(", ")}. Qual delas?` });
  }
  const cliente = candidatos[0];

  const pedidosAbertos = await buscarPedidosAbertosCliente(token, cliente.id);
  const forma = formaPagamentoValida(comando.forma_pagamento);

  // ----- Pedido específico indicado -----
  if (comando.pedido_referencia) {
    const matchNumero = comando.pedido_referencia.match(/[A-Za-z]{2,}-?\d+/);
    let pedidoAlvo: PedidoAberto | null = null;
    if (matchNumero) {
      pedidoAlvo = pedidosAbertos.find((p) => (p.order_number || "").toUpperCase() === matchNumero[0].toUpperCase()) || null;
      if (!pedidoAlvo) {
        return jsonResponse({ ok: true, resposta: `Não achei o pedido "${matchNumero[0]}" em aberto de ${cliente.name}. Confere o número?` });
      }
    } else if (pedidosAbertos.length === 1) {
      pedidoAlvo = pedidosAbertos[0];
    } else if (pedidosAbertos.length > 1) {
      return jsonResponse({
        ok: true,
        resposta: `${cliente.name} tem mais de um pedido em aberto: ${pedidosAbertos.map((p) => `${p.order_number} (${formatarReais(p.remaining_amount)})`).join(", ")}. Qual deles?`,
      });
    } else {
      return jsonResponse({ ok: true, resposta: `${cliente.name} não tem nenhum pedido em aberto.` });
    }

    const valor = comando.valor ?? (comando.fracao === "tudo" ? pedidoAlvo.remaining_amount : comando.fracao === "metade" ? Math.round((pedidoAlvo.remaining_amount / 2) * 100) / 100 : null);
    if (!valor) return jsonResponse({ ok: true, resposta: "Qual o valor pago?" });

    const resumo = `${cliente.name} pagou ${formatarReais(valor)} do pedido ${pedidoAlvo.order_number} (saldo atual ${formatarReais(pedidoAlvo.remaining_amount)}), forma: ${forma}. Depois do pagamento o saldo fica em ${formatarReais(Math.max(0, pedidoAlvo.remaining_amount - valor))}. Confirma?`;
    await criarComandoFinanceiroPendente(texto, resumo, {
      kind: "pagamento_pedido",
      cliente_id: cliente.id,
      cliente_nome: cliente.name,
      pedido_id: pedidoAlvo.id,
      order_number: pedidoAlvo.order_number,
      service_name: pedidoAlvo.service_name,
      valor,
      forma_pagamento: forma,
    });
    return jsonResponse({ ok: true, resposta: resumo, aguardando_confirmacao: true });
  }

  // ----- Sem pedido indicado: distribui entre os pedidos em aberto -----
  const totalAberto = Math.round(pedidosAbertos.reduce((s, p) => s + p.remaining_amount, 0) * 100) / 100;
  const valor = comando.valor ?? (comando.fracao === "tudo" ? totalAberto : comando.fracao === "metade" ? Math.round((totalAberto / 2) * 100) / 100 : null);
  if (!valor) return jsonResponse({ ok: true, resposta: "Qual o valor pago?" });

  if (pedidosAbertos.length === 0) {
    const resumo = `${cliente.name} não tem pedido em aberto. Esse valor de ${formatarReais(valor)} vai virar crédito dela pra usar depois. Confirma?`;
    await criarComandoFinanceiroPendente(texto, resumo, {
      kind: "pagamento_cliente",
      cliente_id: cliente.id,
      cliente_nome: cliente.name,
      valor,
      forma_pagamento: forma,
    });
    return jsonResponse({ ok: true, resposta: resumo, aguardando_confirmacao: true });
  }

  const { linhas, aplicado, credito } = formatarPlanoDistribuicao(pedidosAbertos, valor);
  let resumo = `${cliente.name} pagou ${formatarReais(valor)}, forma: ${forma}. Vou distribuir do pedido mais antigo pro mais novo:\n${linhas.join("\n")}`;
  if (credito > 0) resumo += `\nSobra ${formatarReais(credito)}, que vira crédito dela.`;
  resumo += "\nConfirma?";

  await criarComandoFinanceiroPendente(texto, resumo, {
    kind: "pagamento_cliente",
    cliente_id: cliente.id,
    cliente_nome: cliente.name,
    valor,
    forma_pagamento: forma,
  });
  return jsonResponse({ ok: true, resposta: resumo, aguardando_confirmacao: true });
}

async function executarAcaoFinanceiraPendente(
  pendente: { id: string; texto: string; acao: any },
  token: string,
  userId: string | null,
  textoConfirmacao: string
) {
  const acao = pendente.acao;
  if (!acao || !acao.kind) {
    await marcarComandoFinanceiro(pendente.id, "cancelado", "Não achei o que confirmar.", acao);
    return jsonResponse({ ok: true, resposta: "Não achei o que confirmar." });
  }

  if (acao.kind === "despesa") {
    const criacao = await chamarRestPrecy("financial_transactions", "?select=id", token, {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        company_id: PRECY_COMPANY_ID,
        type: "expense",
        category: "despesa",
        amount: acao.valor,
        description: acao.descricao,
        date: hojeISO(),
        status: "paid",
        payment_method: acao.forma_pagamento,
      }),
    });
    if (!criacao.ok) {
      return jsonResponse({ erro: `Erro ao registrar despesa: ${criacao.erro}` }, 500);
    }
    const transacaoId = Array.isArray(criacao.dados) ? criacao.dados[0]?.id : criacao.dados?.id;
    const resposta = `Despesa registrada ✓ ${formatarReais(acao.valor)} — ${acao.descricao}`;
    await marcarComandoFinanceiro(pendente.id, "respondido", resposta, { ...acao, executada: true, transacao_id: transacaoId });
    return jsonResponse({ ok: true, resposta });
  }

  if (acao.kind === "pagamento_pedido") {
    const rpc = await chamarRpcPrecy(
      "register_order_payment",
      {
        p_order_id: acao.pedido_id,
        p_company_id: PRECY_COMPANY_ID,
        p_customer_id: acao.cliente_id,
        p_amount: acao.valor,
        p_payment_date: hojeISO(),
        p_payment_method: acao.forma_pagamento,
        p_observation: textoConfirmacao,
        p_percentage: null,
        p_order_number: acao.order_number,
        p_service_name: acao.service_name,
        p_client_name: acao.cliente_nome,
        p_created_by: userId,
        p_catalog_checkout_ref: null,
        p_schedule_id: null,
      },
      token
    );
    if (!rpc.ok) return jsonResponse({ erro: `Erro ao registrar pagamento: ${rpc.erro}` }, 500);
    await recalcularSaldoPedido(token, acao.pedido_id);
    const resposta = `Pagamento registrado ✓ ${acao.cliente_nome} — ${formatarReais(acao.valor)} no pedido ${acao.order_number}.`;
    await marcarComandoFinanceiro(pendente.id, "respondido", resposta, { ...acao, executada: true, payment_history_id: rpc.dados });
    return jsonResponse({ ok: true, resposta });
  }

  if (acao.kind === "pagamento_cliente") {
    const rpc = await chamarRpcPrecy(
      "register_customer_receipt",
      {
        p_company_id: PRECY_COMPANY_ID,
        p_customer_id: acao.cliente_id,
        p_amount: acao.valor,
        p_payment_date: hojeISO(),
        p_payment_method: acao.forma_pagamento,
        p_observation: textoConfirmacao,
        p_created_by: userId,
        p_source: "recebimento",
      },
      token
    );
    if (!rpc.ok) return jsonResponse({ erro: `Erro ao registrar recebimento: ${rpc.erro}` }, 500);
    const resultado = rpc.dados || {};
    const ordensAfetadas: string[] = Array.isArray(resultado.orders) ? resultado.orders : [];
    for (const pedidoId of ordensAfetadas) {
      await recalcularSaldoPedido(token, pedidoId);
    }
    let resposta = `Recebimento registrado ✓ ${acao.cliente_nome} — ${formatarReais(acao.valor)}.`;
    if (resultado.credit_generated > 0) resposta += ` ${formatarReais(resultado.credit_generated)} viraram crédito dela.`;
    await marcarComandoFinanceiro(pendente.id, "respondido", resposta, { ...acao, executada: true, receipt_id: resultado.receipt_id });
    return jsonResponse({ ok: true, resposta });
  }

  await marcarComandoFinanceiro(pendente.id, "cancelado", "Não reconheci essa ação pendente.", acao);
  return jsonResponse({ ok: true, resposta: "Não reconheci essa ação pendente." });
}

async function desfazerAcaoFinanceira(ultima: { id: string; acao: any }, token: string) {
  const acao = ultima.acao;

  if (acao.kind === "despesa" && acao.transacao_id) {
    const r = await chamarRestPrecy("financial_transactions", `?id=eq.${acao.transacao_id}`, token, { method: "DELETE" });
    if (!r.ok) return jsonResponse({ erro: `Erro ao desfazer despesa: ${r.erro}` }, 500);
    await marcarComandoFinanceiro(ultima.id, "desfeito", `Desfeito ✓ despesa de ${formatarReais(acao.valor)} removida.`, { ...acao, executada: false });
    return jsonResponse({ ok: true, resposta: `Pronto, desfiz a despesa de ${formatarReais(acao.valor)}.` });
  }

  if (acao.kind === "pagamento_pedido" && acao.payment_history_id) {
    const rpc = await chamarRpcPrecy("delete_order_payment", { p_payment_id: acao.payment_history_id }, token);
    if (!rpc.ok) return jsonResponse({ erro: `Erro ao desfazer pagamento: ${rpc.erro}` }, 500);
    await recalcularSaldoPedido(token, acao.pedido_id);
    await marcarComandoFinanceiro(ultima.id, "desfeito", `Desfeito ✓ pagamento de ${formatarReais(acao.valor)} removido.`, { ...acao, executada: false });
    return jsonResponse({ ok: true, resposta: `Pronto, desfiz o pagamento de ${formatarReais(acao.valor)} de ${acao.cliente_nome}.` });
  }

  if (acao.kind === "pagamento_cliente" && acao.receipt_id) {
    const rpc = await chamarRpcPrecy("reverse_customer_receipt", { p_receipt_id: acao.receipt_id, p_company_id: PRECY_COMPANY_ID, p_reversed_by: null }, token);
    if (!rpc.ok) return jsonResponse({ erro: `Erro ao desfazer recebimento: ${rpc.erro}` }, 500);
    const ordensAfetadas: string[] = Array.isArray(rpc.dados?.orders) ? rpc.dados.orders : [];
    for (const pedidoId of ordensAfetadas) {
      await recalcularSaldoPedido(token, pedidoId);
    }
    await marcarComandoFinanceiro(ultima.id, "desfeito", `Desfeito ✓ recebimento de ${formatarReais(acao.valor)} estornado.`, { ...acao, executada: false });
    return jsonResponse({ ok: true, resposta: `Pronto, desfiz o recebimento de ${formatarReais(acao.valor)} de ${acao.cliente_nome}.` });
  }

  return jsonResponse({ ok: true, resposta: "Não consegui identificar como desfazer esse lançamento." });
}

async function responderConsultaDivida(texto: string, comando: ComandoFinanceiroExtraido, token: string) {
  if (!comando.cliente_nome) return jsonResponse({ ok: true, resposta: "De qual cliente você quer saber?" });
  const candidatos = await buscarClientesPrecyPorNome(token, comando.cliente_nome);
  if (candidatos.length === 0) {
    const resposta = `Não encontrei nenhuma cliente chamada "${comando.cliente_nome}".`;
    await registrarComandoBolha({ texto, tipo: "pergunta", resposta });
    return jsonResponse({ ok: true, resposta });
  }
  if (candidatos.length > 1) {
    const resposta = `Encontrei mais de uma cliente com esse nome: ${candidatos.map((c) => c.name).join(", ")}. Qual delas?`;
    return jsonResponse({ ok: true, resposta });
  }
  const cliente = candidatos[0];
  const pedidosAbertos = await buscarPedidosAbertosCliente(token, cliente.id);
  const totalDevido = Math.round(pedidosAbertos.reduce((s, p) => s + p.remaining_amount, 0) * 100) / 100;
  const resposta = totalDevido > 0
    ? `${cliente.name} ainda deve ${formatarReais(totalDevido)} (${pedidosAbertos.map((p) => `${p.order_number}: ${formatarReais(p.remaining_amount)}`).join(", ")}).`
    : `${cliente.name} não deve nada no momento.`;
  await registrarComandoBolha({ texto, tipo: "pergunta", resposta });
  return jsonResponse({ ok: true, resposta });
}

async function responderConsultaQuemDeve(texto: string, token: string) {
  // Mesmo princípio de buscarPedidosAbertosCliente: calcula o saldo ao vivo
  // (total - soma de payment_history) em vez de confiar em remaining_amount/
  // payment_status gravados, que já se mostraram dessincronizados em produção.
  const pedidosBusca = await chamarRestPrecy(
    "orders",
    `?company_id=eq.${PRECY_COMPANY_ID}&status=neq.cancelled&select=id,total,customers(name)&limit=500`,
    token
  );
  if (!pedidosBusca.ok || !Array.isArray(pedidosBusca.dados) || pedidosBusca.dados.length === 0) {
    const resposta = "Ninguém está devendo no momento.";
    await registrarComandoBolha({ texto, tipo: "pergunta", resposta });
    return jsonResponse({ ok: true, resposta });
  }
  const pedidos = pedidosBusca.dados as any[];
  const filtroIds = pedidos.map((p) => `"${p.id}"`).join(",");
  const pagosBusca = await chamarRestPrecy("payment_history", `?order_id=in.(${filtroIds})&select=order_id,amount`, token);
  const pagoPorPedido: Record<string, number> = {};
  if (pagosBusca.ok && Array.isArray(pagosBusca.dados)) {
    for (const p of pagosBusca.dados as any[]) {
      pagoPorPedido[p.order_id] = (pagoPorPedido[p.order_id] || 0) + Number(p.amount ?? 0);
    }
  }

  const porCliente: Record<string, number> = {};
  for (const o of pedidos) {
    const total = Number(o.total ?? 0);
    const pago = pagoPorPedido[o.id] || 0;
    const saldo = Math.max(0, Math.round((total - pago) * 100) / 100);
    if (saldo <= 0.009) continue;
    const nome = o.customers?.name || "Cliente sem nome";
    porCliente[nome] = (porCliente[nome] || 0) + saldo;
  }

  const linhas = Object.entries(porCliente)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([nome, valor]) => `${nome}: ${formatarReais(valor)}`);

  const resposta = linhas.length > 0 ? `Quem está devendo: ${linhas.join(", ")}.` : "Ninguém está devendo no momento.";
  await registrarComandoBolha({ texto, tipo: "pergunta", resposta });
  return jsonResponse({ ok: true, resposta });
}

async function responderConsultaEntrada(texto: string, comando: ComandoFinanceiroExtraido, token: string) {
  const periodo = comando.periodo || "hoje";
  const hoje = new Date();
  const hojeSP = new Date(hoje.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  let inicio: Date;
  if (periodo === "hoje") {
    inicio = new Date(hojeSP.getFullYear(), hojeSP.getMonth(), hojeSP.getDate());
  } else if (periodo === "semana") {
    const diaSemana = hojeSP.getDay(); // 0=domingo
    inicio = new Date(hojeSP.getFullYear(), hojeSP.getMonth(), hojeSP.getDate() - diaSemana);
  } else {
    inicio = new Date(hojeSP.getFullYear(), hojeSP.getMonth(), 1);
  }
  const inicioISO = `${inicio.getFullYear()}-${String(inicio.getMonth() + 1).padStart(2, "0")}-${String(inicio.getDate()).padStart(2, "0")}`;

  const r = await chamarRestPrecy(
    "financial_transactions",
    `?company_id=eq.${PRECY_COMPANY_ID}&type=eq.income&status=eq.received&date=gte.${inicioISO}&select=amount`,
    token
  );
  const total = r.ok && Array.isArray(r.dados) ? r.dados.reduce((s: number, t: any) => s + Number(t.amount ?? 0), 0) : 0;
  const rotulo = periodo === "hoje" ? "hoje" : periodo === "semana" ? "essa semana" : "esse mês";
  const resposta = `Entrou ${formatarReais(total)} ${rotulo}.`;
  await registrarComandoBolha({ texto, tipo: "pergunta", resposta });
  return jsonResponse({ ok: true, resposta });
}
