/**
 * Envio de e-mail transacional via API REST do Resend (sem SDK — só fetch,
 * evita dependência nova). Usado hoje só pela Loja Digital (liberação de
 * arquivos digitais pós-pagamento) — ver lib/orders/digitalDelivery.ts.
 *
 * Requer RESEND_API_KEY no ambiente. Sem a chave, ou se o domínio do
 * remetente ainda não estiver verificado no Resend, falha de forma
 * silenciosa/best-effort (nunca derruba o fluxo que chamou — a entrega
 * digital em si já aconteceu antes do e-mail, só o aviso por e-mail é
 * best-effort).
 */
export async function sendTransactionalEmail(params: {
  to: string
  subject: string
  html: string
  from?: string
}): Promise<{ ok: boolean; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return { ok: false, error: 'RESEND_API_KEY não configurada' }

  const from = params.from ?? 'Precy+ <entrega@precyplus.com.br>'

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.subject,
        html: params.html,
      }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      return { ok: false, error: `Resend respondeu ${res.status}: ${body}` }
    }
    return { ok: true }
  } catch (err: any) {
    return { ok: false, error: err?.message ?? 'Erro ao enviar e-mail' }
  }
}
