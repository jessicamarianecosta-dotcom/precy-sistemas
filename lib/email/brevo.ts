/**
 * Envio de e-mail transacional via API REST da Brevo (sem SDK — só fetch,
 * mesmo padrão de lib/email/resend.ts). Usa o remetente autenticado
 * contato@precyplus.com.br (domínio verificado via DKIM/DMARC na Brevo).
 *
 * Requer BREVO_API_KEY no ambiente (já configurada na Vercel). Sem a chave,
 * falha de forma silenciosa/best-effort — nunca derruba o fluxo que chamou,
 * seguindo o mesmo contrato de sendTransactionalEmail() do Resend.
 *
 * NOTA: para e-mails de autenticação (confirmação de cadastro, recuperação
 * de senha), não usar esta função para gerar links — esses fluxos já usam
 * os tokens/URLs seguros gerados pelo próprio Supabase Auth. A forma correta
 * de rotear esses e-mails pela Brevo é configurar o SMTP customizado do
 * Supabase Auth (Dashboard → Authentication → Emails → SMTP Settings) para
 * usar o relay da Brevo (smtp-relay.brevo.com:587) — não há mudança de
 * código necessária para isso.
 */
export async function sendTransactionalEmail(params: {
  to: string
  subject: string
  html: string
  from?: string
  fromName?: string
}): Promise<{ ok: boolean; error?: string; messageId?: string }> {
  const apiKey = process.env.BREVO_API_KEY
  if (!apiKey) return { ok: false, error: 'BREVO_API_KEY não configurada' }

  const senderEmail = params.from ?? process.env.BREVO_SENDER_EMAIL ?? 'contato@precyplus.com.br'
  const senderName = params.fromName ?? 'Precy+'

  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: params.to }],
        subject: params.subject,
        htmlContent: params.html,
      }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      return { ok: false, error: `Brevo respondeu ${res.status}: ${body}` }
    }
    const data = await res.json().catch(() => ({}))
    return { ok: true, messageId: data?.messageId }
  } catch (err: any) {
    return { ok: false, error: err?.message ?? 'Erro ao enviar e-mail' }
  }
}
