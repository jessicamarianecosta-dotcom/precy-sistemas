-- ══════════════════════════════════════════════════════════════════
-- 122: MÓDULO EQUIPE — exclusivo do Precy Pro
--
-- Visão geral:
--   • company_members  — colaboradores vinculados a uma empresa já
--     existente (sócio/gerente/colaborador). O proprietário NUNCA tem
--     linha aqui — ele continua identificado por companies.user_id,
--     como em todo o resto do sistema.
--   • company_roles + role_permissions — perfis editáveis por empresa
--     (4 perfis nascem automaticamente: Proprietário, Sócio, Gerente,
--     Colaborador) com permissões view/create/edit/delete por módulo
--     e escopo own/assigned/all.
--   • team_invites — convites com token hasheado (nunca texto puro),
--     validade e revogação.
--   • activity_log — auditoria central, alimentada por triggers nas
--     tabelas de negócio (nunca depende do frontend).
--
-- A alavanca que faz o resto do sistema (todas as ~115 migrations de
-- RLS anteriores, em todos os módulos) passar a reconhecer colaboradores
-- SEM precisar reescrever política por política: public.get_user_company_id()
-- passa a resolver também via company_members quando o usuário não é
-- dono de nenhuma empresa própria — e só retorna algo nesse caso quando
-- a empresa tem Precy Pro ativo (company_has_pro_access). Se a empresa
-- deixar de ser Pro, todo colaborador perde acesso a TUDO instantaneamente,
-- em qualquer tabela, sem precisar tocar em nenhuma outra política.
--
-- Para os módulos com escopo próprios/atribuídos/todos (produtos,
-- estoque, clientes, orçamentos, pedidos, financeiro) as antigas
-- políticas "_tenant" (FOR ALL, um só nível de acesso: dono vê tudo)
-- são substituídas por 4 políticas (select/insert/update/delete) que
-- preservam 100% o acesso do proprietário (member_is_owner sempre
-- retorna true pra ele) e adicionam a checagem de permissão+escopo
-- apenas para colaboradores.
-- ══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. TABELAS
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.company_roles (
  id         UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  name       TEXT NOT NULL,
  is_owner   BOOLEAN NOT NULL DEFAULT false,
  is_system  BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_roles_company_name
  ON public.company_roles(company_id, name);

CREATE TABLE IF NOT EXISTS public.role_permissions (
  id         UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  role_id    UUID REFERENCES public.company_roles(id) ON DELETE CASCADE NOT NULL,
  module     TEXT NOT NULL CHECK (module IN (
               'dashboard','produtos','catalogo','estoque','clientes',
               'orcamentos','pedidos','financeiro','configuracoes','equipe'
             )),
  can_view   BOOLEAN NOT NULL DEFAULT false,
  can_create BOOLEAN NOT NULL DEFAULT false,
  can_edit   BOOLEAN NOT NULL DEFAULT false,
  can_delete BOOLEAN NOT NULL DEFAULT false,
  scope      TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('own','assigned','all')),
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_role_permissions_role_module
  ON public.role_permissions(role_id, module);

CREATE TABLE IF NOT EXISTS public.company_members (
  id          UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id  UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  user_id     UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  email       TEXT NOT NULL,
  name        TEXT,
  role_id     UUID REFERENCES public.company_roles(id) ON DELETE SET NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','disabled','revoked')),
  invited_by  UUID REFERENCES auth.users(id),
  invited_at  TIMESTAMPTZ DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  disabled_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at  TIMESTAMPTZ DEFAULT NOW() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_members_company_email
  ON public.company_members(company_id, lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_members_company_user
  ON public.company_members(company_id, user_id) WHERE user_id IS NOT NULL;
-- Um mesmo usuário nunca é membro ATIVO de mais de uma empresa ao mesmo
-- tempo — mesma premissa de 1 conta = 1 empresa usada no resto do app.
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_members_active_user
  ON public.company_members(user_id) WHERE status = 'active' AND user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.team_invites (
  id          UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id  UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  member_id   UUID REFERENCES public.company_members(id) ON DELETE CASCADE NOT NULL,
  email       TEXT NOT NULL,
  role_id     UUID REFERENCES public.company_roles(id),
  token_hash  TEXT NOT NULL,
  invited_by  UUID REFERENCES auth.users(id),
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked','expired')),
  expires_at  TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at  TIMESTAMPTZ DEFAULT NOW() NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_invites_company ON public.team_invites(company_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_invites_token_hash ON public.team_invites(token_hash);

CREATE TABLE IF NOT EXISTS public.activity_log (
  id           UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id   UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  user_id      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  user_name    TEXT,
  module       TEXT NOT NULL,
  action       TEXT NOT NULL,
  record_id    TEXT,
  record_label TEXT,
  old_value    JSONB,
  new_value    JSONB,
  created_at   TIMESTAMPTZ DEFAULT NOW() NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_log_company_date ON public.activity_log(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_log_company_module ON public.activity_log(company_id, module);
CREATE INDEX IF NOT EXISTS idx_activity_log_company_user ON public.activity_log(company_id, user_id);

-- ──────────────────────────────────────────────────────────────────
-- 2. COLUNAS DE AUDITORIA/ESCOPO NOS MÓDULOS DE NEGÓCIO
--    (created_by/assigned_to habilitam "próprios"/"atribuídos")
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES auth.users(id);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id);

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES auth.users(id);
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id);

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES auth.users(id);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id);

ALTER TABLE public.budgets ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);
ALTER TABLE public.budgets ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES auth.users(id);
ALTER TABLE public.budgets ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id);

ALTER TABLE public.inventory ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);
ALTER TABLE public.inventory ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES auth.users(id);
ALTER TABLE public.inventory ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id);

ALTER TABLE public.financial_transactions ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);
ALTER TABLE public.financial_transactions ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES auth.users(id);
ALTER TABLE public.financial_transactions ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id);

-- Backfill: registros antigos (todos criados antes de existir Equipe)
-- pertencem ao próprio dono da empresa.
UPDATE public.products  p SET created_by = c.user_id FROM public.companies c WHERE c.id = p.company_id AND p.created_by IS NULL;
UPDATE public.customers p SET created_by = c.user_id FROM public.companies c WHERE c.id = p.company_id AND p.created_by IS NULL;
UPDATE public.orders    p SET created_by = c.user_id FROM public.companies c WHERE c.id = p.company_id AND p.created_by IS NULL;
UPDATE public.budgets   p SET created_by = c.user_id FROM public.companies c WHERE c.id = p.company_id AND p.created_by IS NULL;
UPDATE public.inventory p SET created_by = c.user_id FROM public.companies c WHERE c.id = p.company_id AND p.created_by IS NULL;
UPDATE public.financial_transactions p SET created_by = c.user_id FROM public.companies c WHERE c.id = p.company_id AND p.created_by IS NULL;

CREATE OR REPLACE FUNCTION public.set_audit_columns() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := COALESCE(NEW.created_by, auth.uid());
    NEW.updated_by := auth.uid();
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.created_by := OLD.created_by; -- nunca muda depois de criado
    NEW.updated_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_audit_products  ON public.products;
DROP TRIGGER IF EXISTS trg_audit_customers ON public.customers;
DROP TRIGGER IF EXISTS trg_audit_orders    ON public.orders;
DROP TRIGGER IF EXISTS trg_audit_budgets   ON public.budgets;
DROP TRIGGER IF EXISTS trg_audit_inventory ON public.inventory;
DROP TRIGGER IF EXISTS trg_audit_financial_transactions ON public.financial_transactions;

CREATE TRIGGER trg_audit_products  BEFORE INSERT OR UPDATE ON public.products  FOR EACH ROW EXECUTE FUNCTION public.set_audit_columns();
CREATE TRIGGER trg_audit_customers BEFORE INSERT OR UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION public.set_audit_columns();
CREATE TRIGGER trg_audit_orders    BEFORE INSERT OR UPDATE ON public.orders    FOR EACH ROW EXECUTE FUNCTION public.set_audit_columns();
CREATE TRIGGER trg_audit_budgets   BEFORE INSERT OR UPDATE ON public.budgets   FOR EACH ROW EXECUTE FUNCTION public.set_audit_columns();
CREATE TRIGGER trg_audit_inventory BEFORE INSERT OR UPDATE ON public.inventory FOR EACH ROW EXECUTE FUNCTION public.set_audit_columns();
CREATE TRIGGER trg_audit_financial_transactions BEFORE INSERT OR UPDATE ON public.financial_transactions FOR EACH ROW EXECUTE FUNCTION public.set_audit_columns();

-- ──────────────────────────────────────────────────────────────────
-- 3. get_user_company_id(): alavanca central — passa a reconhecer
--    colaboradores ativos de empresas Pro, sem tocar em nenhuma outra
--    política de RLS do sistema. Dono de empresa própria SEMPRE tem
--    prioridade (comportamento 100% preservado pra quem já usa o
--    sistema sozinho).
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_user_company_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT id FROM public.companies WHERE user_id = auth.uid() ORDER BY created_at ASC LIMIT 1),
    (SELECT cm.company_id
       FROM public.company_members cm
       WHERE cm.user_id = auth.uid()
         AND cm.status = 'active'
         AND public.company_has_pro_access(cm.company_id)
       LIMIT 1)
  );
$function$;

-- ──────────────────────────────────────────────────────────────────
-- 4. Funções de permissão/escopo
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.member_is_owner_for_user(p_user_id uuid, p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.companies c
    WHERE c.id = p_company_id AND (c.user_id = p_user_id OR c.role = 'developer')
  );
$function$;

CREATE OR REPLACE FUNCTION public.member_is_owner(p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT public.member_is_owner_for_user(auth.uid(), p_company_id);
$function$;

CREATE OR REPLACE FUNCTION public.member_can_for_user(p_user_id uuid, p_company_id uuid, p_module text, p_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT CASE
    WHEN public.member_is_owner_for_user(p_user_id, p_company_id) THEN true
    ELSE EXISTS (
      SELECT 1
      FROM public.company_members cm
      JOIN public.role_permissions rp ON rp.role_id = cm.role_id
      WHERE cm.company_id = p_company_id
        AND cm.user_id = p_user_id
        AND cm.status = 'active'
        AND rp.module = p_module
        AND (
          (p_action = 'view'   AND rp.can_view)   OR
          (p_action = 'create' AND rp.can_create) OR
          (p_action = 'edit'   AND rp.can_edit)   OR
          (p_action = 'delete' AND rp.can_delete)
        )
    )
  END;
$function$;

CREATE OR REPLACE FUNCTION public.member_can(p_company_id uuid, p_module text, p_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT public.member_can_for_user(auth.uid(), p_company_id, p_module, p_action);
$function$;

CREATE OR REPLACE FUNCTION public.member_scope_ok(p_company_id uuid, p_module text, p_created_by uuid, p_assigned_to uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT CASE
    WHEN public.member_is_owner(p_company_id) THEN true
    ELSE COALESCE((
      SELECT CASE rp.scope
        WHEN 'all'      THEN true
        WHEN 'own'      THEN p_created_by = auth.uid()
        WHEN 'assigned' THEN (p_assigned_to = auth.uid() OR p_created_by = auth.uid())
        ELSE false
      END
      FROM public.company_members cm
      JOIN public.role_permissions rp ON rp.role_id = cm.role_id
      WHERE cm.company_id = p_company_id AND cm.user_id = auth.uid() AND cm.status = 'active' AND rp.module = p_module
      LIMIT 1
    ), false)
  END;
$function$;

GRANT EXECUTE ON FUNCTION public.member_is_owner(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_can(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_scope_ok(uuid, text, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_is_owner_for_user(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.member_can_for_user(uuid, uuid, text, text) TO service_role;

-- ──────────────────────────────────────────────────────────────────
-- 5. Seed dos 4 perfis padrão por empresa (novas e já existentes)
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.seed_default_roles_for_company(p_company_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  r_owner   uuid; r_socio uuid; r_gerente uuid; r_colab uuid;
  m         text;
  modules   text[] := ARRAY['dashboard','produtos','catalogo','estoque','clientes','orcamentos','pedidos','financeiro','configuracoes','equipe'];
  scoped    text[] := ARRAY['clientes','orcamentos','pedidos'];
BEGIN
  IF EXISTS (SELECT 1 FROM public.company_roles WHERE company_id = p_company_id) THEN
    RETURN;
  END IF;

  INSERT INTO public.company_roles(company_id, name, is_owner, is_system) VALUES (p_company_id, 'Proprietário', true,  true) RETURNING id INTO r_owner;
  INSERT INTO public.company_roles(company_id, name, is_owner, is_system) VALUES (p_company_id, 'Sócio',        false, true) RETURNING id INTO r_socio;
  INSERT INTO public.company_roles(company_id, name, is_owner, is_system) VALUES (p_company_id, 'Gerente',      false, true) RETURNING id INTO r_gerente;
  INSERT INTO public.company_roles(company_id, name, is_owner, is_system) VALUES (p_company_id, 'Colaborador',  false, true) RETURNING id INTO r_colab;

  FOREACH m IN ARRAY modules LOOP
    INSERT INTO public.role_permissions(role_id, module, can_view, can_create, can_edit, can_delete, scope)
      VALUES (r_owner, m, true, true, true, true, 'all');

    INSERT INTO public.role_permissions(role_id, module, can_view, can_create, can_edit, can_delete, scope)
      VALUES (r_socio, m,
        true,
        m <> 'equipe',
        m NOT IN ('equipe','configuracoes'),
        m NOT IN ('equipe','configuracoes'),
        'all');

    INSERT INTO public.role_permissions(role_id, module, can_view, can_create, can_edit, can_delete, scope)
      VALUES (r_gerente, m,
        m <> 'configuracoes',
        m IN ('dashboard','produtos','catalogo','estoque','clientes','orcamentos','pedidos') OR m = 'financeiro',
        m IN ('produtos','catalogo','estoque','clientes','orcamentos','pedidos'),
        false,
        'all');

    INSERT INTO public.role_permissions(role_id, module, can_view, can_create, can_edit, can_delete, scope)
      VALUES (r_colab, m,
        m IN ('dashboard','produtos','catalogo','estoque','clientes','orcamentos','pedidos'),
        m IN ('clientes','orcamentos','pedidos'),
        m IN ('clientes','orcamentos','pedidos'),
        false,
        CASE WHEN m = ANY(scoped) THEN 'own' ELSE 'all' END);
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_seed_default_company_roles() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.seed_default_roles_for_company(NEW.id);
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_seed_company_roles ON public.companies;
CREATE TRIGGER trg_seed_company_roles AFTER INSERT ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.trg_seed_default_company_roles();

-- Backfill para empresas já existentes
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT id FROM public.companies LOOP
    PERFORM public.seed_default_roles_for_company(c.id);
  END LOOP;
END $$;

-- ──────────────────────────────────────────────────────────────────
-- 6. accept_team_invite(): único caminho para vincular um colaborador
--    convidado a uma empresa já existente — nunca cria empresa nova,
--    nunca aceita token sem o e-mail do convite bater com o e-mail
--    da sessão autenticada, nunca aceita se a empresa deixou de ser Pro.
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.accept_team_invite(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_invite     record;
  v_user_email text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  SELECT email INTO v_user_email FROM auth.users WHERE id = auth.uid();
  IF v_user_email IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  SELECT * INTO v_invite FROM public.team_invites
    WHERE token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    LIMIT 1;

  IF v_invite IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;

  IF v_invite.status = 'accepted' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_accepted');
  END IF;

  IF v_invite.status = 'revoked' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'revoked');
  END IF;

  IF v_invite.status <> 'pending' OR v_invite.expires_at < NOW() THEN
    UPDATE public.team_invites SET status = 'expired', updated_at = NOW() WHERE id = v_invite.id AND status = 'pending';
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;

  IF lower(v_user_email) <> lower(v_invite.email) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'email_mismatch', 'invited_email', v_invite.email);
  END IF;

  IF NOT public.company_has_pro_access(v_invite.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'company_not_pro');
  END IF;

  IF EXISTS (SELECT 1 FROM public.companies WHERE user_id = auth.uid()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_has_company');
  END IF;

  IF EXISTS (SELECT 1 FROM public.company_members WHERE user_id = auth.uid() AND status = 'active' AND company_id <> v_invite.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_member_elsewhere');
  END IF;

  UPDATE public.company_members
    SET user_id = auth.uid(), status = 'active', accepted_at = NOW(), updated_at = NOW(),
        name = COALESCE(name, split_part(v_user_email, '@', 1))
    WHERE id = v_invite.member_id;

  UPDATE public.team_invites SET status = 'accepted', accepted_at = NOW(), updated_at = NOW() WHERE id = v_invite.id;

  RETURN jsonb_build_object('ok', true, 'company_id', v_invite.company_id);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.accept_team_invite(text) TO authenticated;

-- ──────────────────────────────────────────────────────────────────
-- 7. log_activity(): RPC para eventos originados no cliente que não
--    correspondem a uma linha de tabela (login/logout). Resolve a
--    empresa pelo próprio uid — nunca aceita company_id vindo do
--    chamador, então não dá pra "logar" em nome de outra empresa.
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.log_activity(
  p_module text, p_action text, p_record_id text DEFAULT NULL,
  p_record_label text DEFAULT NULL, p_new_value jsonb DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_company uuid;
  v_name    text;
BEGIN
  v_company := public.get_user_company_id();
  IF v_company IS NULL THEN RETURN; END IF;

  SELECT name INTO v_name FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.activity_log(company_id, user_id, user_name, module, action, record_id, record_label, new_value)
  VALUES (v_company, auth.uid(), v_name, p_module, p_action, p_record_id, p_record_label, p_new_value);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.log_activity(text, text, text, text, jsonb) TO authenticated;

-- ──────────────────────────────────────────────────────────────────
-- 8. Trigger genérico de auditoria nas tabelas de negócio + equipe
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.log_table_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_module     text;
  v_record_id  text;
  v_label      text;
  v_old        jsonb;
  v_new        jsonb;
  v_company_id uuid;
  v_actor      uuid;
  v_actor_name text;
BEGIN
  v_actor := auth.uid();

  v_module := CASE TG_TABLE_NAME
    WHEN 'products'               THEN 'produtos'
    WHEN 'customers'               THEN 'clientes'
    WHEN 'orders'                  THEN 'pedidos'
    WHEN 'budgets'                 THEN 'orcamentos'
    WHEN 'inventory'               THEN 'estoque'
    WHEN 'financial_transactions'  THEN 'financeiro'
    ELSE 'equipe'
  END;

  v_old := CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN to_jsonb(OLD) - 'token_hash' ELSE NULL END;
  v_new := CASE WHEN TG_OP IN ('UPDATE','INSERT') THEN to_jsonb(NEW) - 'token_hash' ELSE NULL END;

  -- update sem mudança de negócio real (só updated_at) -> não loga
  IF TG_OP = 'UPDATE' AND (v_old - 'updated_at') = (v_new - 'updated_at') THEN
    RETURN NEW;
  END IF;

  v_record_id := COALESCE(v_new->>'id', v_old->>'id');

  v_company_id := CASE
    WHEN TG_TABLE_NAME = 'role_permissions' THEN
      (SELECT cr.company_id FROM public.company_roles cr
        WHERE cr.id = COALESCE((v_new->>'role_id')::uuid, (v_old->>'role_id')::uuid))
    ELSE COALESCE((v_new->>'company_id')::uuid, (v_old->>'company_id')::uuid)
  END;

  IF v_company_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_label := COALESCE(
    v_new->>'name', v_old->>'name',
    v_new->>'order_number', v_old->>'order_number',
    v_new->>'budget_number', v_old->>'budget_number',
    v_new->>'email', v_old->>'email',
    v_record_id
  );

  SELECT name INTO v_actor_name FROM public.profiles WHERE id = v_actor;

  INSERT INTO public.activity_log(company_id, user_id, user_name, module, action, record_id, record_label, old_value, new_value)
  VALUES (v_company_id, v_actor, v_actor_name, v_module, lower(TG_OP), v_record_id, v_label, v_old, v_new);

  RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS trg_log_products               ON public.products;
DROP TRIGGER IF EXISTS trg_log_customers               ON public.customers;
DROP TRIGGER IF EXISTS trg_log_orders                  ON public.orders;
DROP TRIGGER IF EXISTS trg_log_budgets                 ON public.budgets;
DROP TRIGGER IF EXISTS trg_log_inventory               ON public.inventory;
DROP TRIGGER IF EXISTS trg_log_financial_transactions  ON public.financial_transactions;
DROP TRIGGER IF EXISTS trg_log_company_members         ON public.company_members;
DROP TRIGGER IF EXISTS trg_log_company_roles           ON public.company_roles;
DROP TRIGGER IF EXISTS trg_log_role_permissions        ON public.role_permissions;
DROP TRIGGER IF EXISTS trg_log_team_invites            ON public.team_invites;

CREATE TRIGGER trg_log_products              AFTER INSERT OR UPDATE OR DELETE ON public.products              FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();
CREATE TRIGGER trg_log_customers             AFTER INSERT OR UPDATE OR DELETE ON public.customers             FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();
CREATE TRIGGER trg_log_orders                AFTER INSERT OR UPDATE OR DELETE ON public.orders                FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();
CREATE TRIGGER trg_log_budgets               AFTER INSERT OR UPDATE OR DELETE ON public.budgets               FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();
CREATE TRIGGER trg_log_inventory             AFTER INSERT OR UPDATE OR DELETE ON public.inventory             FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();
CREATE TRIGGER trg_log_financial_transactions AFTER INSERT OR UPDATE OR DELETE ON public.financial_transactions FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();
CREATE TRIGGER trg_log_company_members       AFTER INSERT OR UPDATE OR DELETE ON public.company_members       FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();
CREATE TRIGGER trg_log_company_roles         AFTER INSERT OR UPDATE OR DELETE ON public.company_roles         FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();
CREATE TRIGGER trg_log_role_permissions      AFTER INSERT OR UPDATE OR DELETE ON public.role_permissions      FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();
CREATE TRIGGER trg_log_team_invites          AFTER INSERT OR UPDATE OR DELETE ON public.team_invites          FOR EACH ROW EXECUTE FUNCTION public.log_table_activity();

-- ──────────────────────────────────────────────────────────────────
-- 9. RLS — tabelas novas do módulo Equipe
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.company_roles    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_members  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_invites     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_log     ENABLE ROW LEVEL SECURITY;

CREATE POLICY "company_roles_select" ON public.company_roles FOR SELECT
  USING (company_id = public.get_user_company_id());
CREATE POLICY "company_roles_write" ON public.company_roles FOR ALL
  USING      (public.member_is_owner(company_id))
  WITH CHECK (public.member_is_owner(company_id) AND public.company_has_pro_access(company_id));

CREATE POLICY "role_permissions_select" ON public.role_permissions FOR SELECT
  USING (role_id IN (SELECT id FROM public.company_roles WHERE company_id = public.get_user_company_id()));
CREATE POLICY "role_permissions_write" ON public.role_permissions FOR ALL
  USING (EXISTS (SELECT 1 FROM public.company_roles cr WHERE cr.id = role_id AND public.member_is_owner(cr.company_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.company_roles cr WHERE cr.id = role_id AND public.member_is_owner(cr.company_id) AND public.company_has_pro_access(cr.company_id)));

CREATE POLICY "company_members_select" ON public.company_members FOR SELECT
  USING (
    company_id = public.get_user_company_id()
    AND (public.member_can(company_id, 'equipe', 'view') OR user_id = auth.uid())
  );
CREATE POLICY "company_members_insert" ON public.company_members FOR INSERT
  WITH CHECK (public.member_is_owner(company_id) AND public.company_has_pro_access(company_id));
CREATE POLICY "company_members_update" ON public.company_members FOR UPDATE
  USING      (public.member_is_owner(company_id))
  WITH CHECK (public.member_is_owner(company_id));
CREATE POLICY "company_members_delete" ON public.company_members FOR DELETE
  USING (public.member_is_owner(company_id));

CREATE POLICY "team_invites_select" ON public.team_invites FOR SELECT
  USING (public.member_is_owner(company_id));
CREATE POLICY "team_invites_write" ON public.team_invites FOR ALL
  USING      (public.member_is_owner(company_id))
  WITH CHECK (public.member_is_owner(company_id) AND public.company_has_pro_access(company_id));

CREATE POLICY "activity_log_select" ON public.activity_log FOR SELECT
  USING (company_id = public.get_user_company_id() AND public.member_can(company_id, 'equipe', 'view'));
-- Sem política de INSERT/UPDATE/DELETE para "authenticated": o histórico só é
-- escrito pelos triggers/RPCs acima (SECURITY DEFINER, dono da tabela) e
-- nunca pode ser editado ou apagado por usuários comuns.

-- ──────────────────────────────────────────────────────────────────
-- 10. RLS — módulos de negócio: divide as antigas políticas "_tenant"
--     (FOR ALL) em select/insert/update/delete com permissão+escopo.
--     member_is_owner()/member_can()/member_scope_ok() sempre retornam
--     true para o proprietário, então o comportamento dele não muda.
-- ──────────────────────────────────────────────────────────────────

-- products ───────────────────────────────────────────────────────
DROP POLICY IF EXISTS "products_tenant"             ON public.products;
DROP POLICY IF EXISTS "Users can manage own products" ON public.products;
CREATE POLICY "products_select" ON public.products FOR SELECT
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'produtos','view')
         AND public.member_scope_ok(company_id,'produtos',created_by,assigned_to));
CREATE POLICY "products_insert" ON public.products FOR INSERT
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'produtos','create'));
CREATE POLICY "products_update" ON public.products FOR UPDATE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'produtos','edit')
         AND public.member_scope_ok(company_id,'produtos',created_by,assigned_to))
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id));
CREATE POLICY "products_delete" ON public.products FOR DELETE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'produtos','delete')
         AND public.member_scope_ok(company_id,'produtos',created_by,assigned_to));

-- customers ──────────────────────────────────────────────────────
DROP POLICY IF EXISTS "customers_tenant"             ON public.customers;
DROP POLICY IF EXISTS "Users can manage own customers" ON public.customers;
CREATE POLICY "customers_select" ON public.customers FOR SELECT
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'clientes','view')
         AND public.member_scope_ok(company_id,'clientes',created_by,assigned_to));
CREATE POLICY "customers_insert" ON public.customers FOR INSERT
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'clientes','create'));
CREATE POLICY "customers_update" ON public.customers FOR UPDATE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'clientes','edit')
         AND public.member_scope_ok(company_id,'clientes',created_by,assigned_to))
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id));
CREATE POLICY "customers_delete" ON public.customers FOR DELETE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'clientes','delete')
         AND public.member_scope_ok(company_id,'clientes',created_by,assigned_to));

-- orders ─────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "orders_tenant"             ON public.orders;
DROP POLICY IF EXISTS "Users can manage own orders" ON public.orders;
CREATE POLICY "orders_select" ON public.orders FOR SELECT
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'pedidos','view')
         AND public.member_scope_ok(company_id,'pedidos',created_by,assigned_to));
CREATE POLICY "orders_insert" ON public.orders FOR INSERT
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'pedidos','create'));
CREATE POLICY "orders_update" ON public.orders FOR UPDATE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'pedidos','edit')
         AND public.member_scope_ok(company_id,'pedidos',created_by,assigned_to))
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id));
CREATE POLICY "orders_delete" ON public.orders FOR DELETE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'pedidos','delete')
         AND public.member_scope_ok(company_id,'pedidos',created_by,assigned_to));

-- budgets ────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "budgets_tenant"             ON public.budgets;
DROP POLICY IF EXISTS "Users can manage own budgets" ON public.budgets;
CREATE POLICY "budgets_select" ON public.budgets FOR SELECT
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'orcamentos','view')
         AND public.member_scope_ok(company_id,'orcamentos',created_by,assigned_to));
CREATE POLICY "budgets_insert" ON public.budgets FOR INSERT
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'orcamentos','create'));
CREATE POLICY "budgets_update" ON public.budgets FOR UPDATE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'orcamentos','edit')
         AND public.member_scope_ok(company_id,'orcamentos',created_by,assigned_to))
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id));
CREATE POLICY "budgets_delete" ON public.budgets FOR DELETE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'orcamentos','delete')
         AND public.member_scope_ok(company_id,'orcamentos',created_by,assigned_to));

-- inventory ──────────────────────────────────────────────────────
DROP POLICY IF EXISTS "inventory_tenant"             ON public.inventory;
DROP POLICY IF EXISTS "Users can manage own inventory" ON public.inventory;
CREATE POLICY "inventory_select" ON public.inventory FOR SELECT
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'estoque','view')
         AND public.member_scope_ok(company_id,'estoque',created_by,assigned_to));
CREATE POLICY "inventory_insert" ON public.inventory FOR INSERT
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'estoque','create'));
CREATE POLICY "inventory_update" ON public.inventory FOR UPDATE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'estoque','edit')
         AND public.member_scope_ok(company_id,'estoque',created_by,assigned_to))
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id));
CREATE POLICY "inventory_delete" ON public.inventory FOR DELETE
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id)
         AND public.member_can(company_id,'estoque','delete')
         AND public.member_scope_ok(company_id,'estoque',created_by,assigned_to));

-- financial_transactions ────────────────────────────────────────
DROP POLICY IF EXISTS "financial_transactions_tenant" ON public.financial_transactions;
DROP POLICY IF EXISTS "Users can manage own financial transactions" ON public.financial_transactions;
CREATE POLICY "financial_transactions_select" ON public.financial_transactions FOR SELECT
  USING (company_id = public.get_user_company_id()
         AND public.member_can(company_id,'financeiro','view')
         AND public.member_scope_ok(company_id,'financeiro',created_by,assigned_to));
CREATE POLICY "financial_transactions_insert" ON public.financial_transactions FOR INSERT
  WITH CHECK (company_id = public.get_user_company_id()
         AND public.member_can(company_id,'financeiro','create'));
CREATE POLICY "financial_transactions_update" ON public.financial_transactions FOR UPDATE
  USING (company_id = public.get_user_company_id()
         AND public.member_can(company_id,'financeiro','edit')
         AND public.member_scope_ok(company_id,'financeiro',created_by,assigned_to))
  WITH CHECK (company_id = public.get_user_company_id());
CREATE POLICY "financial_transactions_delete" ON public.financial_transactions FOR DELETE
  USING (company_id = public.get_user_company_id()
         AND public.member_can(company_id,'financeiro','delete')
         AND public.member_scope_ok(company_id,'financeiro',created_by,assigned_to));

-- ──────────────────────────────────────────────────────────────────
-- 11. companies: só o proprietário edita (Configurações é dele),
--     colaboradores continuam sem nenhum acesso de escrita na empresa
--     em si — apenas leitura do necessário pra UI (nome, plano…).
-- ──────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "companies_member_select" ON public.companies;
CREATE POLICY "companies_member_select" ON public.companies FOR SELECT
  USING (id = public.get_user_company_id());
