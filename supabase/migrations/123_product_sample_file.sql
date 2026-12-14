-- ============================================================
-- PRECY+ — Migration 123: Página/arquivo de teste do produto
-- ============================================================
-- Permite anexar UM arquivo de amostra (PDF ou imagem) a um produto —
-- ex.: uma página de teste de um livro de colorir digital — que a
-- lojista pode compartilhar livremente por link, sem exigir compra.
-- Fica num bucket PÚBLICO (diferente do bucket de arquivos digitais
-- comprados, que é privado/assinado): é justamente pra ser compartilhável.
-- ============================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sample_file_url  TEXT,
  ADD COLUMN IF NOT EXISTS sample_file_name TEXT;
