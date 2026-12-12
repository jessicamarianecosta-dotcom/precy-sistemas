-- ──────────────────────────────────────────────────────────────────
-- Follow-up do módulo Equipe: várias tabelas ligadas a pedidos,
-- orçamentos, fornecedores e declarações de conteúdo ainda tinham RLS
-- escrita como "company_id IN (SELECT id FROM companies WHERE
-- user_id = auth.uid())" — um padrão antigo, anterior ao
-- get_user_company_id() central, que só reconhece o DONO da empresa.
-- Um colaborador de equipe (Sócio/Gerente/Colaborador) nunca aparece
-- como user_id em companies, então essas políticas sempre devolviam
-- zero linhas pra ele — por exemplo order_items (itens de cada
-- pedido) ficava 100% vazio pra um colaborador, mesmo pedidos e
-- financeiro já funcionando certo.
--
-- Esta migration só ADICIONA uma política permissiva nova por tabela
-- (nunca remove/substitui as existentes) espelhando exatamente o
-- padrão já usado em budget_items_tenant: baseada em
-- get_user_company_id(), que resolve dono primeiro e colaborador
-- ativo só como fallback — então o comportamento do dono fica 100%
-- inalterado (a política antiga dele já cobria, esta é só uma OR
-- adicional) e colaboradores passam a ver os dados corretamente.
-- ──────────────────────────────────────────────────────────────────

-- order_items (itens de pedidos) ──────────────────────────────────
DROP POLICY IF EXISTS "order_items_team_member" ON public.order_items;
CREATE POLICY "order_items_team_member" ON public.order_items FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = order_items.order_id AND o.company_id = public.get_user_company_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = order_items.order_id AND o.company_id = public.get_user_company_id()
  ));

-- suppliers (fornecedores) ────────────────────────────────────────
DROP POLICY IF EXISTS "suppliers_team_member" ON public.suppliers;
CREATE POLICY "suppliers_team_member" ON public.suppliers FOR ALL
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id))
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id));

-- supplier_materials ───────────────────────────────────────────────
DROP POLICY IF EXISTS "supplier_materials_team_member" ON public.supplier_materials;
CREATE POLICY "supplier_materials_team_member" ON public.supplier_materials FOR ALL
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id))
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id));

-- supplier_purchases ───────────────────────────────────────────────
DROP POLICY IF EXISTS "supplier_purchases_team_member" ON public.supplier_purchases;
CREATE POLICY "supplier_purchases_team_member" ON public.supplier_purchases FOR ALL
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id))
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id));

-- supplier_purchase_items (via supplier_purchases) ─────────────────
DROP POLICY IF EXISTS "supplier_purchase_items_team_member" ON public.supplier_purchase_items;
CREATE POLICY "supplier_purchase_items_team_member" ON public.supplier_purchase_items FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.supplier_purchases sp
    WHERE sp.id = supplier_purchase_items.purchase_id AND sp.company_id = public.get_user_company_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.supplier_purchases sp
    WHERE sp.id = supplier_purchase_items.purchase_id AND sp.company_id = public.get_user_company_id()
  ));

-- payment_history ──────────────────────────────────────────────────
DROP POLICY IF EXISTS "payment_history_team_member" ON public.payment_history;
CREATE POLICY "payment_history_team_member" ON public.payment_history FOR ALL
  USING (company_id = public.get_user_company_id())
  WITH CHECK (company_id = public.get_user_company_id());

-- payment_history_audit (somente leitura, igual à política original) ─
DROP POLICY IF EXISTS "payment_history_audit_team_member" ON public.payment_history_audit;
CREATE POLICY "payment_history_audit_team_member" ON public.payment_history_audit FOR SELECT
  USING (company_id = public.get_user_company_id());

-- material_price_history ───────────────────────────────────────────
DROP POLICY IF EXISTS "material_price_history_team_member" ON public.material_price_history;
CREATE POLICY "material_price_history_team_member" ON public.material_price_history FOR ALL
  USING (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id))
  WITH CHECK (company_id = public.get_user_company_id() AND public.company_has_basic_access(company_id));

-- content_declarations ────────────────────────────────────────────
DROP POLICY IF EXISTS "content_declarations_team_member" ON public.content_declarations;
CREATE POLICY "content_declarations_team_member" ON public.content_declarations FOR ALL
  USING (company_id = public.get_user_company_id())
  WITH CHECK (company_id = public.get_user_company_id());

-- content_declaration_items (via content_declarations) ─────────────
DROP POLICY IF EXISTS "content_declaration_items_team_member" ON public.content_declaration_items;
CREATE POLICY "content_declaration_items_team_member" ON public.content_declaration_items FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.content_declarations cd
    WHERE cd.id = content_declaration_items.declaration_id AND cd.company_id = public.get_user_company_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.content_declarations cd
    WHERE cd.id = content_declaration_items.declaration_id AND cd.company_id = public.get_user_company_id()
  ));
