/**
 * Constantes compartilhadas entre servidor (rotas de upload) e cliente
 * (DigitalFilesManager) para arquivos digitais de produto (Loja Digital).
 */
export const DIGITAL_FILES_BUCKET = 'product-digital-files'

// 50MB: limite global de tamanho de arquivo do plano Free do Supabase (não dá
// pra passar disso sem upgrade de plano — supabase.com/docs/guides/platform/
// storage, tabela "Max File Size Limit").
export const DIGITAL_FILES_MAX_SIZE = 50 * 1024 * 1024

export const DIGITAL_FILES_ALLOWED_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  zip: 'application/zip',
  psd: 'image/vnd.adobe.photoshop',
  ai: 'application/postscript',
  eps: 'application/postscript',
  indd: 'application/x-indesign',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
