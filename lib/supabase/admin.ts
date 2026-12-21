import { createClient } from '@supabase/supabase-js'
import { Database } from '@/types/database'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

if (!supabaseUrl) {
  throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL')
}

/**
 * A integração nativa Supabase↔Vercel grava/rotaciona a service key do
 * projeto numa var prefixada com a ref (ex.: "<ref>_SUPABASE_SECRET_KEY" /
 * "<ref>_SUPABASE_SERVICE_ROLE_KEY"), mantida em sincronia automaticamente.
 * Depois da rotação de chave de 19/12/2026 a var solta
 * SUPABASE_SERVICE_ROLE_KEY ficou presa no valor antigo — na prática, a
 * publishable key — então toda query feita por este client servia como
 * anônimo e caía na RLS (nenhuma linha de companies/company_members volta
 * para ninguém). Preferimos as vars sincronizadas pela integração e só
 * caímos para a var solta como último recurso/compatibilidade.
 */
const projectRef = new URL(supabaseUrl).hostname.split('.')[0]
const serviceRoleKey =
  process.env[`${projectRef}_SUPABASE_SECRET_KEY`] ||
  process.env[`${projectRef}_SUPABASE_SERVICE_ROLE_KEY`] ||
  process.env.SUPABASE_SERVICE_ROLE_KEY

if (!serviceRoleKey) {
  throw new Error('Missing Supabase service role key')
}

export const supabaseAdmin = createClient<Database>(
  supabaseUrl,
  serviceRoleKey,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
)
