/**
 * Constantes compartilhadas (servidor e cliente) para a página/arquivo de
 * teste de um produto — bucket PÚBLICO, diferente do bucket de arquivos
 * digitais comprados (product-digital-files, privado): é feito pra ser
 * compartilhado livremente por link, sem exigir compra.
 */
export const SAMPLE_FILE_BUCKET = 'product-sample-files'

// Página de teste é sempre pequena (1 PDF/imagem) — bem menor que o limite
// de corpo de requisição da Vercel (~4.5MB), então o upload passa direto
// pela rota serverless, sem precisar de signed upload URL.
export const SAMPLE_FILE_MAX_SIZE = 4 * 1024 * 1024

export const SAMPLE_FILE_ALLOWED_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}
