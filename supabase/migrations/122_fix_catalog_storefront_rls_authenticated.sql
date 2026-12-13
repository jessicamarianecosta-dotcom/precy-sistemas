-- ============================================================
-- PRECY+ — Migration 122: Corrige "Loja não encontrada" para quem está logado
-- ============================================================
-- BUG: todas as policies públicas de leitura da loja (catalog_settings,
-- catalog_categories, products, product_images, product_variation_groups,
-- product_variation_options, product_variants, product_variant_option_values,
-- product_variation_dependencies) eram `TO anon` — só o papel anônimo do
-- Supabase. Qualquer visitante com uma sessão ativa no Precy+ (dono de
-- QUALQUER empresa logado no painel, inclusive em outra aba) usa o papel
-- `authenticated`, que não tinha nenhuma policy de leitura pública nessas
-- tabelas — só a policy "_tenant" (restrita à própria empresa). Resultado:
-- abrir o link da loja (inclusive o link direto, que reaproveita estas
-- mesmas tabelas) com uma sessão logada em QUALQUER navegador devolvia RLS
-- vazio → "Loja não encontrada" / produtos sumindo / carrinho não
-- conseguindo revalidar preço no checkout. Funcionava "em outro navegador
-- ou sessão sem login" só porque ali o Supabase usa o papel anon de fato.
--
-- Corrige adicionando `authenticated` em todas elas — as policies de
-- leitura pública continuam checando company_has_catalog_access()/
-- is_published_catalog como antes; só o papel que pode usá-las muda.
-- ============================================================

DROP POLICY IF EXISTS "catalog_categories_public_read" ON public.catalog_categories;
CREATE POLICY "catalog_categories_public_read" ON public.catalog_categories FOR SELECT
  TO anon, authenticated
  USING (public.company_has_catalog_access(company_id));

DROP POLICY IF EXISTS "catalog_settings_public_read" ON public.catalog_settings;
CREATE POLICY "catalog_settings_public_read" ON public.catalog_settings FOR SELECT
  TO anon, authenticated
  USING (public.company_has_catalog_access(company_id));

DROP POLICY IF EXISTS "products_catalog_public_read" ON public.products;
CREATE POLICY "products_catalog_public_read" ON public.products FOR SELECT
  TO anon, authenticated
  USING (is_published_catalog = true AND public.company_has_catalog_access(company_id));

DROP POLICY IF EXISTS "product_images_public_read" ON public.product_images;
CREATE POLICY "product_images_public_read" ON public.product_images FOR SELECT
  TO anon, authenticated
  USING (
    public.company_has_catalog_access(company_id)
    AND EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_id AND p.is_published_catalog = true
    )
  );

DROP POLICY IF EXISTS "product_variation_groups_public_read" ON public.product_variation_groups;
CREATE POLICY "product_variation_groups_public_read" ON public.product_variation_groups FOR SELECT
  TO anon, authenticated
  USING (
    public.company_has_catalog_access(company_id)
    AND EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_id AND p.is_published_catalog = true
    )
  );

DROP POLICY IF EXISTS "product_variation_options_public_read" ON public.product_variation_options;
CREATE POLICY "product_variation_options_public_read" ON public.product_variation_options FOR SELECT
  TO anon, authenticated
  USING (
    public.company_has_catalog_access(company_id)
    AND EXISTS (
      SELECT 1 FROM public.product_variation_groups g
      JOIN public.products p ON p.id = g.product_id
      WHERE g.id = group_id AND p.is_published_catalog = true
    )
  );

DROP POLICY IF EXISTS "product_variants_public_read" ON public.product_variants;
CREATE POLICY "product_variants_public_read" ON public.product_variants FOR SELECT
  TO anon, authenticated
  USING (
    is_active = true
    AND public.company_has_catalog_access(company_id)
    AND EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_id AND p.is_published_catalog = true
    )
  );

DROP POLICY IF EXISTS "product_variant_option_values_public_read" ON public.product_variant_option_values;
CREATE POLICY "product_variant_option_values_public_read" ON public.product_variant_option_values FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.product_variants v
      JOIN public.products p ON p.id = v.product_id
      WHERE v.id = variant_id
        AND v.is_active = true
        AND p.is_published_catalog = true
        AND public.company_has_catalog_access(v.company_id)
    )
  );

DROP POLICY IF EXISTS "product_variation_dependencies_public_read" ON public.product_variation_dependencies;
CREATE POLICY "product_variation_dependencies_public_read" ON public.product_variation_dependencies FOR SELECT
  TO anon, authenticated
  USING (
    public.company_has_catalog_access(company_id)
    AND EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_id AND p.is_published_catalog = true
    )
  );
