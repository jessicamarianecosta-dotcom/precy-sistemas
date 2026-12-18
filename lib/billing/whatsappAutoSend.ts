import { supabaseAdmin } from '@/lib/supabase/admin'
import { buildChargeMessage } from '@/lib/orders/whatsapp'

/**
 * Envio automático da cobrança pela API oficial do WhatsApp (Cloud
 * API/coexistência) — CONSTRUÍDO e DESLIGADO por padrão (Parte 3, item 2).
 *
 * Enquanto `whatsapp_enabled` for false em company_billing_integrations
 * (padrão), esta função não faz nada — o fluxo manual (link + mensagem
 * padrão + botão "Enviar pelo WhatsApp") continua exatamente como hoje,
 * tanto no painel quanto na bolha. Quando a dona conectar a API oficial e
 * ligar o toggle em Configurações, o envio passa a ser automático sem
 * precisar mudar mais nada em quem chama esta função.
 *
 * Único lugar que efetivamente fala com a Graph API do WhatsApp — tanto
 * o painel (app/api/pedidos/[id]/cobrancas) quanto a bolha da Lumi
 * (via app/api/integrations/bolha/gerar-cobranca) passam por aqui, pra
 * não duplicar essa integração em dois lugares.
 */

const APP_BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://precyplus.com.br'

export interface ChargeWhatsappAutoSendParams {
  companyId: string
  chargeId: string
  customerName: string | null
  customerPhone: string | null
  orderNumber: string | null
  amountDue: number
  dueDate: string
  /** Caminho relativo, ex.: "/loja/cobranca/<token>". */
  publicUrl: string
}

export async function triggerChargeWhatsappAutoSend(params: ChargeWhatsappAutoSendParams): Promise<void> {
  const db = supabaseAdmin as any
  const { data: config } = await db
    .from('company_billing_integrations')
    .select('whatsapp_enabled, whatsapp_phone_number_id, whatsapp_access_token, whatsapp_template_name')
    .eq('company_id', params.companyId)
    .maybeSingle()

  if (!config?.whatsapp_enabled) return // desligado — não faz nada (padrão atual)
  if (!config.whatsapp_phone_number_id || !config.whatsapp_access_token) return // configuração incompleta: não tenta enviar
  if (!params.customerPhone) return

  const message = buildChargeMessage({
    customerName: params.customerName || 'Cliente',
    orderNumber: params.orderNumber,
    amountDue: params.amountDue,
    dueDate: params.dueDate,
    publicUrl: `${APP_BASE_URL}${params.publicUrl}`,
  })

  const phoneDigits = params.customerPhone.replace(/\D/g, '')
  if (!phoneDigits) return

  // Graph API do WhatsApp Cloud (Meta) — texto livre; troca pra template
  // aprovado (config.whatsapp_template_name) se a conta exigir por estar
  // fora da janela de 24h de atendimento.
  await fetch(`https://graph.facebook.com/v21.0/${config.whatsapp_phone_number_id}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.whatsapp_access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: phoneDigits,
      type: 'text',
      text: { body: message },
    }),
  })
}
