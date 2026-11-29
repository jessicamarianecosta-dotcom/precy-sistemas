# PROMPT — Correção de sincronização de status + ajustes finais da nota avulsa (padrão Bling)

## Contexto

Este é o Precy+ (`jessicamarianecosta-dotcom/precy-sistemas`, branch `main`), um SaaS de
precificação/gestão para pequenos empreendedores. Tema visual: dark premium, marrom
escuro/preto quente/dourado-caramelo. NUNCA mude sidebar, tema, ou módulos não mencionados
aqui. Stack: Next.js 15 App Router + TypeScript, TailwindCSS, Supabase/PostgreSQL
(multi-tenant via RLS, `company_id = public.get_user_company_id()`), Vercel, React Query.

No commit `ea12ff8` (já em produção, confirmado via Vercel — deployment `READY`) foi
implementada uma correção grande na tela de emissão de **nota avulsa** (NF-e sem vínculo a
pedido, `app/(dashboard)/notas-fiscais/avulsa/nova/page.tsx`), trazendo:
- Seção "Pagamento" (`components/notasFiscais/NotaFiscalPagamentoForm.tsx`): condição de
  pagamento, "Gerar parcelas", forma de pagamento e categoria financeira por parcela (lidos
  ao vivo do cadastro do Bling via `/api/notas-fiscais/cadastros-bling`). Ao criar a nota,
  `lib/notasFiscais/pagamento.ts` cria uma conta a receber por parcela no Bling
  (`POST /contas/receber`), que é o que de fato gera boleto/Pix via Bling Conta.
- Seção "Transportador, volumes e intermediador"
  (`components/notasFiscais/NotaFiscalLogisticaForm.tsx`).
- Um aviso explicando, na própria tela, os campos do padrão visual do Bling que
  genuinamente **não existem** na API pública v3 de criação de NF-e (confirmado contra
  duas fontes independentes): "pessoas autorizadas a acessar o XML", "retenções", série,
  vendedor, indicador de presença, unidade de negócio, consumidor final, código do regime
  tributário. **Não reabra essa decisão** — não invente UI para esses campos; a API não
  aceita. Só mude isso se Jessica pedir explicitamente depois de ver a tela.

Jessica acabou de mandar os prints reais da tela do Bling (que faltavam na rodada
anterior) e os prints da tela atual do Precy. Comparando, a estrutura das seções
Pagamento/Transportador/Intermediador já implementada bate com o que o Bling mostra. Uma
diferença conhecida e aceitável: no Bling, "Condição de pagamento" é um autocomplete
contra um cadastro pré-existente de condições de pagamento (puxa sugestões tipo "Conta a
receber/pagar — Condição: 1"); no Precy, virou um campo simples (quantidade de parcelas a
gerar). Isso é uma simplificação deliberada — **não precisa mexer nisso agora**, a menos
que seja trivial e não arrisque nada já funcionando.

## O bug real que precisa ser corrigido (prioridade máxima)

Jessica relatou: emitiu uma nota avulsa pelo Precy, mas como na época a opção de boleto do
Bling ainda não existia no Precy, ela teve que **cancelar a nota manualmente dentro do
Bling**. Resultado: no Precy, essa nota continua aparecendo como enviada/autorizada,
mesmo estando cancelada de verdade no Bling.

Causa raiz, em `app/api/notas-fiscais/[id]/route.ts`:

```ts
const isFinalState = ['autorizada', 'rejeitada', 'cancelada'].includes(invoice.status)
if (!invoice.bling_invoice_id || isFinalState) {
  return NextResponse.json({ invoice })
}
```

Esse endpoint é chamado tanto ao abrir a tela de detalhe da nota quanto pelo botão
"Atualizar status" (`RefreshCw`, em `app/(dashboard)/notas-fiscais/avulsa/[invoiceId]/page.tsx`
e na tela equivalente por pedido). O problema: **`autorizada` está sendo tratado como
estado final e permanente**, então, uma vez que a nota foi autorizada no Precy, o endpoint
nunca mais consulta o Bling de novo — mesmo que o usuário clique em "Atualizar status".
Só `rejeitada` e `cancelada` são realmente terminais; uma NF-e `autorizada` pode muito bem
ser cancelada depois, diretamente no Bling, e isso precisa refletir no Precy.

### Correção

1. Em `app/api/notas-fiscais/[id]/route.ts`, troque a lista de estados finais para incluir
   apenas os que de fato nunca mudam de novo:
   ```ts
   const isFinalState = ['rejeitada', 'cancelada'].includes(invoice.status)
   ```
   (Reveja o comentário acima dessa função — ele já documenta a lógica de mapeamento de
   `situacao` pra status interno; `mapBlingSituacaoToInternalStatus` já trata `situacao 2`
   como `cancelada` corretamente, então nenhuma mudança é necessária ali.)
2. Confira que isso não quebra nada: uma nota `autorizada` vai voltar a consultar o Bling
   sempre que a tela de detalhe for aberta ou o botão "Atualizar status" for clicado, e
   só vai parar de consultar quando o Bling responder com um `situacao` que mapeia pra
   `rejeitada` ou `cancelada` (nesse ponto passa a ser de fato final).
3. Rode uma visinspeção manual (ou teste, se o projeto tiver suíte de testes pra essa
   rota) simulando: nota com `status = 'autorizada'` e `bling_invoice_id` preenchido →
   chamar o endpoint → confirmar que ele agora de fato chama `consultarNfeNoBling` em vez
   de devolver a nota sem consultar nada.

## Nova funcionalidade — sincronizar em lote na listagem de notas

A tela de listagem (`app/(dashboard)/notas-fiscais/page.tsx`) já tem um filtro de status
(dropdown `STATUS_FILTER_OPTIONS`) e já mostra `bling_status` como texto auxiliar abaixo do
badge — isso já existe, não precisa recriar. O que falta é uma forma de **corrigir em
massa** notas que ficaram desatualizadas sem a usuária precisar abrir uma por uma:

- Adicione um botão "Sincronizar com o Bling" (ícone `RefreshCw`, mesmo padrão visual dos
  outros botões secundários da tela) perto do filtro/busca, visível só quando
  `isConnected` e houver pelo menos uma nota com `bling_invoice_id` e status fora de
  `rejeitada`/`cancelada`.
- Ao clicar, percorra essas notas chamando `GET /api/notas-fiscais/${id}` (o endpoint já
  corrigido acima) para cada uma — pode ser sequencial ou com concorrência limitada (ex.
  3 por vez) pra não sobrecarregar a API do Bling/rate limit. Não crie um endpoint novo
  de "sincronizar tudo" no backend a menos que seja claramente mais simples; reaproveitar
  o endpoint por-id já existente é preferível (menos superfície nova pra validar).
  Depois, invalide a query `['fiscal_invoices']` e, se o detail já tiver,
  `['notas_fiscais_order_options', ...]`/afins, pra tabela atualizar sozinha.
- Mostre um estado de carregamento no botão (`Loader2`) e um toast ao final com um resumo
  (`toast('success', 'Status sincronizado: X atualizada(s) de Y')`), contando quantas
  notas tiveram o `status` mudado de fato.
- Trate erro de rede/Bling por nota individualmente (não deixe uma falha interromper o
  loop das demais), igual já é feito em `criarContasReceberDasParcelas`.

Isso resolve o caso relatado: depois de clicar em "Sincronizar com o Bling", a nota que
foi cancelada manualmente lá deve aparecer como "Cancelada" no Precy, e aí o filtro de
status que já existe na tela serve pra ela encontrar rapidamente o que realmente está
cancelado vs. o que está autorizado de verdade.

## Validação antes de finalizar

- `npx tsc --noEmit` (instale `node_modules` com `npm install` primeiro se necessário)
- `npx eslint` nos arquivos tocados
- Build real (`npm run build`) pode falhar no sandbox por causa de bloqueio de rede pra
  Google Fonts — isso é uma limitação de ambiente conhecida, não trate como regressão sua;
  `tsc`/`eslint` limpos são suficientes pra confiar no código.
- Responsividade: o botão novo de sincronizar precisa caber na faixa de busca/filtro em
  mobile sem quebrar linha de forma feia (`flex-wrap` já existe ali, use-o).
- Não toque em nenhum outro módulo do Precy+ nem no Precy Pro.

## Deploy em produção

1. Commit com mensagem clara em português, seguindo o padrão já usado no repo, incluindo
   no fim:
   ```
   Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
   Claude-Session: https://claude.ai/code/session_016r1D8rPsfdp5WCbBobpcnW
   ```
2. Push para `main`.
3. Confirme no Vercel (projeto `precy-sistemas`, team `team_5UNobMMwxNEYZFeNynwUyUNe`) que
   o deployment do commit novo chegou a `READY` antes de reportar como concluído.

## Lembretes que dependem só da Jessica (não é algo que você resolve no código)

- A migration `supabase/migrations/notas_fiscais_pagamento_logistica.sql` (do commit
  anterior) ainda pode não ter sido rodada manualmente no SQL Editor do Supabase — sem ela,
  a criação de `fiscal_invoice_installments` e `customers.bling_contact_id` falha
  silenciosamente (o código já trata isso sem derrubar a criação da nota, mas as parcelas
  não ficam registradas). Se for possível confirmar isso com uma leitura (SELECT) rápida
  no Supabase, vale confirmar; senão, só reforce esse lembrete pra ela no resumo final.
- Escopos OAuth novos no app cadastrado em developer.bling.com.br (Contatos, Formas de
  Pagamento, Categorias de Receitas e Despesas, Contas a Receber) — também responsabilidade
  dela, fora do seu alcance.
