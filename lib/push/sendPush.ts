import * as webpushModule from 'web-push'
import { supabaseAdmin } from '@/lib/supabase/admin'

// O pacote web-push é CommonJS puro (module.exports = WebPush). Dependendo de
// como o bundler do Next empacota isso no servidor, `import webpush from` pode
// resolver pro objeto errado (undefined.setVapidDetails) — pegando os dois
// formatos possíveis aqui a gente nunca fica na mão.
const webpush: typeof webpushModule =
  (webpushModule as any).default ?? webpushModule

const VAPID_PUBLIC  = process.env.VAPID_PUBLIC_KEY
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY
const VAPID_SUBJECT  = process.env.VAPID_SUBJECT || 'mailto:contato@precyplus.com.br'

let configured = false
function ensureConfigured() {
  if (configured) return true
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return false
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE)
  configured = true
  return true
}

interface PushPayload {
  title: string
  body:  string
  url?:  string
  tag?:  string
}

/**
 * Envia um Web Push para todos os dispositivos (celular/desktop)
 * inscritos de uma empresa. Best-effort: nunca lança — uma falha de
 * push não pode derrubar o fluxo (ex.: a resposta do cliente na
 * aprovação de arte) que disparou o aviso. Remove sozinha inscrições
 * mortas (404/410, o navegador cancelou a inscrição).
 */
export async function sendPushToCompany(companyId: string, payload: PushPayload) {
  if (!ensureConfigured()) {
    console.warn('[push] VAPID não configurado — pulando envio')
    return
  }
  try {
    const db = supabaseAdmin as any
    const { data: subs, error } = await db
      .from('push_subscriptions')
      .select('id,endpoint,p256dh,auth')
      .eq('company_id', companyId)
    if (error) throw error
    if (!subs?.length) return

    const body = JSON.stringify(payload)
    await Promise.all(subs.map(async (s: any) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          body
        )
        await db.from('push_subscriptions').update({ last_used_at: new Date().toISOString() }).eq('id', s.id)
      } catch (err: any) {
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          await db.from('push_subscriptions').delete().eq('id', s.id)
        } else {
          console.error('[push] falha ao enviar para', s.id, err?.message || err)
        }
      }
    }))
  } catch (e) {
    console.error('[push] sendPushToCompany falhou', e)
  }
}
