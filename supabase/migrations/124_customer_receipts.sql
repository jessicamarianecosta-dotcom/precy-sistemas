-- ============================================================
-- PRECY+ — Migration 124: Recebimento com Distribuição Automática por Cliente
-- ============================================================
-- Hoje o recebimento é sempre por PEDIDO (register_order_payment). Esta
-- migration acrescenta um recebimento por CLIENTE: um único valor pago
-- é distribuído automaticamente entre os pedidos em aberto do cliente,
-- do mais antigo para o mais novo (FIFO), parcela a parcela
-- (payment_schedule) e depois, se sobrar, direto no saldo de pedidos
-- legados sem parcela — mesma regra de fallback que ReceberModal já usa
-- no lado do cliente para quitação total de um pedido.
--
-- Se o valor pago exceder a dívida total do cliente, a diferença vira
-- crédito disponível (customer_credit_movements), que pode depois ser
-- aplicado em pedidos futuros pela mesma função (p_source='credito').
--
-- customer_receipts   — cabeçalho de cada evento (1 por clique em
--                        "Registrar recebimento" ou "Usar crédito").
-- customer_receipt_allocations — o que esse evento aplicou em cada
--                        pedido/parcela (preserva o histórico mesmo
--                        após estorno, via ON DELETE SET NULL).
-- customer_credit_movements    — ledger assinado do crédito do cliente
--                        (saldo = SUM(amount)); nunca um campo
--                        congelado, para nunca divergir.
--
-- Tudo roda dentro de UMA função plpgsql por evento (INSERT/UPDATE
-- atômicos, linhas de payment_schedule/orders travadas com FOR UPDATE),
-- então um recebimento parcialmente aplicado nunca fica pela metade.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.customer_receipts (
  id               UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id       UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  customer_id      UUID REFERENCES public.customers(id) ON DELETE CASCADE NOT NULL,
  amount           NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  payment_date     DATE NOT NULL,
  payment_method   TEXT NOT NULL DEFAULT 'outro',
  observation      TEXT,
  -- 'recebimento': dinheiro novo entrando (pode gerar crédito se sobrar).
  -- 'credito':     usa crédito já existente do cliente (não gera novo
  --                lançamento de caixa — o caixa já entrou quando o
  --                crédito foi gerado).
  source           TEXT NOT NULL DEFAULT 'recebimento' CHECK (source IN ('recebimento', 'credito')),
  credit_generated NUMERIC(12,2) NOT NULL DEFAULT 0,
  credit_used      NUMERIC(12,2) NOT NULL DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'estornado')),
  created_by       UUID,
  reversed_by      UUID,
  reversed_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.customer_receipts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "customer_receipts_tenant" ON public.customer_receipts;
CREATE POLICY "customer_receipts_tenant" ON public.customer_receipts FOR ALL
  USING      (company_id = public.get_user_company_id())
  WITH CHECK (company_id = public.get_user_company_id());

CREATE INDEX IF NOT EXISTS idx_customer_receipts_customer ON public.customer_receipts(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_receipts_company  ON public.customer_receipts(company_id, created_at DESC);

-- ==============================
-- O que cada recebimento aplicou, pedido a pedido / parcela a parcela.
-- ==============================
CREATE TABLE IF NOT EXISTS public.customer_receipt_allocations (
  id                 UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  receipt_id         UUID REFERENCES public.customer_receipts(id) ON DELETE CASCADE NOT NULL,
  company_id         UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  order_id           UUID REFERENCES public.orders(id) ON DELETE CASCADE NOT NULL,
  schedule_id        UUID REFERENCES public.payment_schedule(id) ON DELETE SET NULL,
  -- NULL após um estorno (a linha de payment_history é removida) — a
  -- alocação em si permanece, como registro histórico do que foi feito.
  payment_history_id UUID REFERENCES public.payment_history(id) ON DELETE SET NULL,
  amount             NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.customer_receipt_allocations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "customer_receipt_allocations_tenant" ON public.customer_receipt_allocations;
CREATE POLICY "customer_receipt_allocations_tenant" ON public.customer_receipt_allocations FOR ALL
  USING      (company_id = public.get_user_company_id())
  WITH CHECK (company_id = public.get_user_company_id());

CREATE INDEX IF NOT EXISTS idx_cra_receipt ON public.customer_receipt_allocations(receipt_id);
CREATE INDEX IF NOT EXISTS idx_cra_order   ON public.customer_receipt_allocations(order_id);

-- ==============================
-- Ledger de crédito do cliente — saldo é sempre SUM(amount), nunca um
-- total congelado em customers (mesma filosofia de payment_history vs.
-- orders.remaining_amount que já existe no projeto).
-- ==============================
CREATE TABLE IF NOT EXISTS public.customer_credit_movements (
  id          UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id  UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE NOT NULL,
  receipt_id  UUID REFERENCES public.customer_receipts(id) ON DELETE SET NULL,
  type        TEXT NOT NULL CHECK (type IN ('gerado', 'usado', 'estornado')),
  -- Assinado: positivo aumenta o crédito disponível, negativo reduz.
  amount      NUMERIC(12,2) NOT NULL,
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.customer_credit_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "customer_credit_movements_tenant" ON public.customer_credit_movements;
CREATE POLICY "customer_credit_movements_tenant" ON public.customer_credit_movements FOR ALL
  USING      (company_id = public.get_user_company_id())
  WITH CHECK (company_id = public.get_user_company_id());

CREATE INDEX IF NOT EXISTS idx_ccm_customer ON public.customer_credit_movements(customer_id, created_at DESC);

-- ==============================
-- Rastreia qual recebimento-por-cliente gerou cada payment_history /
-- financial_transactions — permite um estorno limpo (DELETE por
-- receipt_id) sem precisar casar valores/descrições. NULL em todo o
-- resto do sistema (recebimento normal por pedido continua igual).
-- ==============================
ALTER TABLE public.payment_history
  ADD COLUMN IF NOT EXISTS receipt_id UUID REFERENCES public.customer_receipts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_payment_history_receipt ON public.payment_history(receipt_id);

ALTER TABLE public.financial_transactions
  ADD COLUMN IF NOT EXISTS receipt_id UUID REFERENCES public.customer_receipts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_financial_transactions_receipt ON public.financial_transactions(receipt_id);

-- ============================================================
-- register_customer_receipt — núcleo da distribuição automática.
--
-- p_source = 'recebimento': dinheiro novo. Distribui FIFO pelas
--   parcelas em aberto (payment_schedule) e, no que sobrar, pelos
--   pedidos legados sem parcela. O que sobrar depois de quitar tudo
--   vira crédito disponível (financial_transactions sem order_id +
--   customer_credit_movements 'gerado').
--
-- p_source = 'credito': aplica crédito já existente (validado contra
--   o saldo em customer_credit_movements) nos mesmos pedidos em aberto,
--   sem gerar novo lançamento de caixa (ele já foi reconhecido quando
--   o crédito nasceu). Se o cliente não tiver nenhum pedido em aberto,
--   a função falha — não há onde aplicar.
-- ============================================================
CREATE OR REPLACE FUNCTION public.register_customer_receipt(
  p_company_id     uuid,
  p_customer_id    uuid,
  p_amount         numeric,
  p_payment_date   date,
  p_payment_method text,
  p_observation    text,
  p_created_by     uuid,
  p_source         text DEFAULT 'recebimento'
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_customer_name  text;
  v_credit_balance numeric;
  v_remaining      numeric;
  v_applied        numeric;
  v_receipt_id     uuid;
  v_payment_id     uuid;
  v_part           numeric;
  v_free           numeric;
  v_new_received   numeric;
  v_new_status     text;
  v_orders         uuid[] := ARRAY[]::uuid[];
  r                RECORD;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor do recebimento deve ser maior que zero.';
  END IF;
  IF p_source NOT IN ('recebimento', 'credito') THEN
    RAISE EXCEPTION 'Origem inválida.';
  END IF;

  SELECT name INTO v_customer_name
    FROM public.customers
    WHERE id = p_customer_id AND company_id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cliente não encontrado.';
  END IF;

  IF p_source = 'credito' THEN
    SELECT COALESCE(SUM(amount), 0) INTO v_credit_balance
      FROM public.customer_credit_movements
      WHERE company_id = p_company_id AND customer_id = p_customer_id;
    IF p_amount > v_credit_balance THEN
      RAISE EXCEPTION 'Crédito disponível insuficiente (saldo: %).',
        to_char(v_credit_balance, 'FM999G999G990D00');
    END IF;
  END IF;

  INSERT INTO public.customer_receipts (
    company_id, customer_id, amount, payment_date, payment_method, observation,
    source, created_by
  ) VALUES (
    p_company_id, p_customer_id, p_amount, p_payment_date,
    COALESCE(p_payment_method, 'outro'), p_observation, p_source, p_created_by
  ) RETURNING id INTO v_receipt_id;

  v_remaining := p_amount;

  -- Fase 1: parcelas em aberto (payment_schedule), FIFO por vencimento.
  FOR r IN
    SELECT ps.id AS schedule_id, ps.order_id, ps.amount AS sched_amount, ps.received_amount,
           o.order_number, o.service_name
    FROM public.payment_schedule ps
    JOIN public.orders o ON o.id = ps.order_id
    WHERE ps.company_id = p_company_id
      AND ps.customer_id = p_customer_id
      AND o.status <> 'cancelled'
      AND ps.status NOT IN ('cancelado', 'recebido')
    ORDER BY ps.due_date ASC, o.order_date ASC NULLS LAST, o.created_at ASC, ps.installment_number ASC
    FOR UPDATE OF ps
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_free := round(r.sched_amount - COALESCE(r.received_amount, 0), 2);
    IF v_free <= 0 THEN CONTINUE; END IF;
    v_part := LEAST(v_free, v_remaining);

    INSERT INTO public.payment_history (
      order_id, customer_id, company_id, amount, payment_date, payment_method,
      observation, created_by, schedule_id, receipt_id
    ) VALUES (
      r.order_id, p_customer_id, p_company_id, v_part, p_payment_date, p_payment_method,
      CASE WHEN p_source = 'credito' THEN 'Aplicação de crédito disponível — distribuição automática por cliente'
           ELSE COALESCE(NULLIF(p_observation, ''), 'Recebimento com distribuição automática por cliente') END,
      p_created_by, r.schedule_id, v_receipt_id
    ) RETURNING id INTO v_payment_id;

    IF p_source = 'recebimento' THEN
      INSERT INTO public.financial_transactions (
        company_id, order_id, payment_history_id, type, category, amount,
        description, date, status, client_name, receipt_id
      ) VALUES (
        p_company_id, r.order_id, v_payment_id, 'income', 'vendas', v_part,
        'Recebimento — Pedido ' || COALESCE(r.order_number, '') || ' · ' || COALESCE(r.service_name, 'Serviço') ||
          ' · Distribuição automática por cliente',
        p_payment_date, 'received', v_customer_name, v_receipt_id
      );
    END IF;

    INSERT INTO public.customer_receipt_allocations (
      receipt_id, company_id, order_id, schedule_id, payment_history_id, amount
    ) VALUES (
      v_receipt_id, p_company_id, r.order_id, r.schedule_id, v_payment_id, v_part
    );

    v_new_received := COALESCE(r.received_amount, 0) + v_part;
    v_new_status := CASE
      WHEN v_new_received >= r.sched_amount THEN 'recebido'
      WHEN v_new_received > 0               THEN 'parcial'
      ELSE 'a_receber'
    END;
    UPDATE public.payment_schedule
      SET received_amount = v_new_received, status = v_new_status,
          paid_at = CASE WHEN v_new_status = 'recebido' THEN p_payment_date::timestamptz ELSE paid_at END,
          updated_at = NOW()
      WHERE id = r.schedule_id;

    IF NOT (r.order_id = ANY(v_orders)) THEN v_orders := array_append(v_orders, r.order_id); END IF;
    v_remaining := round(v_remaining - v_part, 2);
  END LOOP;

  -- Fase 2: pedidos legados sem nenhuma parcela (payment_schedule vazio).
  IF v_remaining > 0 THEN
    FOR r IN
      SELECT o.id AS order_id, o.order_number, o.service_name,
             round(o.total - COALESCE((SELECT SUM(ph.amount) FROM public.payment_history ph WHERE ph.order_id = o.id), 0), 2) AS balance
      FROM public.orders o
      WHERE o.company_id = p_company_id AND o.customer_id = p_customer_id AND o.status <> 'cancelled'
        AND NOT EXISTS (SELECT 1 FROM public.payment_schedule ps2 WHERE ps2.order_id = o.id)
      ORDER BY COALESCE(o.order_date, o.created_at::date) ASC, o.created_at ASC
      FOR UPDATE OF o
    LOOP
      EXIT WHEN v_remaining <= 0;
      IF r.balance <= 0 THEN CONTINUE; END IF;
      v_part := LEAST(r.balance, v_remaining);

      INSERT INTO public.payment_history (
        order_id, customer_id, company_id, amount, payment_date, payment_method,
        observation, created_by, receipt_id
      ) VALUES (
        r.order_id, p_customer_id, p_company_id, v_part, p_payment_date, p_payment_method,
        CASE WHEN p_source = 'credito' THEN 'Aplicação de crédito disponível — distribuição automática por cliente'
             ELSE COALESCE(NULLIF(p_observation, ''), 'Recebimento com distribuição automática por cliente') END,
        p_created_by, v_receipt_id
      ) RETURNING id INTO v_payment_id;

      IF p_source = 'recebimento' THEN
        INSERT INTO public.financial_transactions (
          company_id, order_id, payment_history_id, type, category, amount,
          description, date, status, client_name, receipt_id
        ) VALUES (
          p_company_id, r.order_id, v_payment_id, 'income', 'vendas', v_part,
          'Recebimento — Pedido ' || COALESCE(r.order_number, '') || ' · ' || COALESCE(r.service_name, 'Serviço') ||
            ' · Distribuição automática por cliente',
          p_payment_date, 'received', v_customer_name, v_receipt_id
        );
      END IF;

      INSERT INTO public.customer_receipt_allocations (
        receipt_id, company_id, order_id, schedule_id, payment_history_id, amount
      ) VALUES (
        v_receipt_id, p_company_id, r.order_id, NULL, v_payment_id, v_part
      );

      IF NOT (r.order_id = ANY(v_orders)) THEN v_orders := array_append(v_orders, r.order_id); END IF;
      v_remaining := round(v_remaining - v_part, 2);
    END LOOP;
  END IF;

  v_applied := round(p_amount - v_remaining, 2);

  IF p_source = 'credito' THEN
    IF v_applied <= 0 THEN
      RAISE EXCEPTION 'Nenhum pedido em aberto para aplicar o crédito deste cliente.';
    END IF;
    UPDATE public.customer_receipts SET amount = v_applied, credit_used = v_applied WHERE id = v_receipt_id;
    INSERT INTO public.customer_credit_movements (
      company_id, customer_id, receipt_id, type, amount, description
    ) VALUES (
      p_company_id, p_customer_id, v_receipt_id, 'usado', -v_applied, 'Crédito aplicado em pedido(s) em aberto'
    );
  ELSIF v_remaining > 0 THEN
    INSERT INTO public.financial_transactions (
      company_id, order_id, payment_history_id, type, category, amount,
      description, date, status, client_name, receipt_id
    ) VALUES (
      p_company_id, NULL, NULL, 'income', 'vendas', v_remaining,
      'Crédito gerado — recebimento de ' || v_customer_name || ' acima do saldo devedor',
      p_payment_date, 'received', v_customer_name, v_receipt_id
    );
    UPDATE public.customer_receipts SET credit_generated = v_remaining WHERE id = v_receipt_id;
    INSERT INTO public.customer_credit_movements (
      company_id, customer_id, receipt_id, type, amount, description
    ) VALUES (
      p_company_id, p_customer_id, v_receipt_id, 'gerado', v_remaining, 'Crédito gerado por recebimento acima do saldo devedor'
    );
  END IF;

  RETURN jsonb_build_object(
    'receipt_id', v_receipt_id,
    'orders', to_jsonb(v_orders),
    'applied', v_applied,
    'credit_generated', CASE WHEN p_source = 'recebimento' THEN v_remaining ELSE 0 END,
    'credit_used', CASE WHEN p_source = 'credito' THEN v_applied ELSE 0 END
  );
END;
$function$;

-- ============================================================
-- reverse_customer_receipt — estorno: desfaz exatamente o que o
-- recebimento aplicou (reverte payment_schedule, apaga payment_history
-- + financial_transactions daquele evento) e devolve/retira crédito
-- conforme o caso. As linhas de customer_receipts e
-- customer_receipt_allocations nunca são apagadas — ficam marcadas
-- 'estornado', preservando o histórico financeiro.
-- ============================================================
CREATE OR REPLACE FUNCTION public.reverse_customer_receipt(
  p_receipt_id  uuid,
  p_company_id  uuid,
  p_reversed_by uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_status           text;
  v_credit_generated numeric;
  v_credit_used      numeric;
  v_orders           uuid[] := ARRAY[]::uuid[];
  a                  RECORD;
  v_sched_amount     numeric;
  v_sched_received   numeric;
  v_new_received     numeric;
  v_new_status       text;
BEGIN
  SELECT status, credit_generated, credit_used
    INTO v_status, v_credit_generated, v_credit_used
    FROM public.customer_receipts
    WHERE id = p_receipt_id AND company_id = p_company_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recebimento não encontrado.';
  END IF;
  IF v_status = 'estornado' THEN
    RAISE EXCEPTION 'Este recebimento já foi estornado.';
  END IF;

  FOR a IN
    SELECT cra.order_id, cra.schedule_id, cra.amount
    FROM public.customer_receipt_allocations cra
    WHERE cra.receipt_id = p_receipt_id
    FOR UPDATE OF cra
  LOOP
    IF a.schedule_id IS NOT NULL THEN
      SELECT amount, received_amount INTO v_sched_amount, v_sched_received
        FROM public.payment_schedule WHERE id = a.schedule_id FOR UPDATE;
      IF FOUND THEN
        v_new_received := GREATEST(0, round(COALESCE(v_sched_received, 0) - a.amount, 2));
        v_new_status := CASE
          WHEN v_new_received >= v_sched_amount THEN 'recebido'
          WHEN v_new_received > 0               THEN 'parcial'
          ELSE 'a_receber'
        END;
        UPDATE public.payment_schedule
          SET received_amount = v_new_received, status = v_new_status,
              paid_at = CASE WHEN v_new_status = 'recebido' THEN paid_at ELSE NULL END,
              updated_at = NOW()
          WHERE id = a.schedule_id;
      END IF;
    END IF;

    IF NOT (a.order_id = ANY(v_orders)) THEN v_orders := array_append(v_orders, a.order_id); END IF;
  END LOOP;

  -- Apaga os lançamentos reais deste evento de uma vez (ligados por
  -- receipt_id) — as alocações em si permanecem, como histórico.
  DELETE FROM public.financial_transactions WHERE receipt_id = p_receipt_id;
  DELETE FROM public.payment_history        WHERE receipt_id = p_receipt_id;

  IF v_credit_generated > 0 THEN
    INSERT INTO public.customer_credit_movements (
      company_id, customer_id, receipt_id, type, amount, description
    )
    SELECT company_id, customer_id, id, 'estornado', -v_credit_generated, 'Estorno do crédito gerado por este recebimento'
    FROM public.customer_receipts WHERE id = p_receipt_id;
  END IF;
  IF v_credit_used > 0 THEN
    INSERT INTO public.customer_credit_movements (
      company_id, customer_id, receipt_id, type, amount, description
    )
    SELECT company_id, customer_id, id, 'estornado', v_credit_used, 'Estorno da aplicação de crédito'
    FROM public.customer_receipts WHERE id = p_receipt_id;
  END IF;

  UPDATE public.customer_receipts
    SET status = 'estornado', reversed_at = NOW(), reversed_by = p_reversed_by
    WHERE id = p_receipt_id;

  RETURN jsonb_build_object('orders', to_jsonb(v_orders));
END;
$function$;
