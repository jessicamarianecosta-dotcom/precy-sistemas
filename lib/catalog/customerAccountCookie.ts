import { signState, verifyState } from '@/lib/catalog/payments/crypto'

/**
 * Cookie de acesso à área "Minha conta" da loja — mesmo padrão de
 * lib/montagem/accessCookie.ts (HMAC via signState/verifyState, sem
 * depender de JWT nem de uma tabela de sessões nova). Um cookie por loja
 * (nome inclui o slug) para não misturar a conta de lojas diferentes no
 * mesmo navegador.
 */
const COOKIE_PREFIX = 'precy_loja_conta_'
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000 // 30 dias

export function customerAccountCookieName(slug: string) {
  return `${COOKIE_PREFIX}${slug}`
}

export interface CustomerAccountPayload {
  customerId: string
  companyId: string
  slug: string
}

export function signCustomerAccount(payload: CustomerAccountPayload): string {
  return signState({ ...payload, ts: Date.now() })
}

export function verifyCustomerAccount(token: string, slug: string): CustomerAccountPayload | null {
  const parsed = verifyState(token, MAX_AGE_MS)
  if (!parsed) return null
  const { customerId, companyId, slug: tokenSlug } = parsed as Record<string, unknown>
  if (typeof customerId !== 'string' || typeof companyId !== 'string' || typeof tokenSlug !== 'string') return null
  if (tokenSlug !== slug) return null
  return { customerId, companyId, slug: tokenSlug }
}
