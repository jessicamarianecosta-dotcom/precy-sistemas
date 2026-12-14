import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { sendTransactionalEmail } from '@/lib/email/brevo'

function generateToken() {
  return randomBytes(16).toString('base64url')
}

/**
 * Libera os arquivos digitais de um pedido já confirmado como pago —
 * chamado a partir de applyCatalogPaymentConfirmed (best-effort: nunca
 * derruba a cascata de pagamento se algo aqui falhar, o pagamento em si já
 * foi registrado com sucesso antes).
 *
 * NUNCA libera arquivo pelo retorno do checkout — só é chamado depois que o
 * pagamento já foi confirmado via webhook (register_order_payment).
 */
export async function grantDigitalDeliveries(orderId: string, companyId: string): Promise<void> {
  const db = supabaseAdmin as any

  const { data: items } = await db
    .from('order_items')
    .select('id, product_id, quantity')
    .eq('order_id', orderId)

  if (!items || items.length === 0) return

  const productIds = [...new Set(items.map((i: any) => i.product_id).filter(Boolean))]
  if (productIds.length === 0) return

  const { data: products } = await db
    .from('products')
    .select('id, name, delivery_type')
    .in('id', productIds)
    .eq('company_id', companyId)
    .in('delivery_type', ['digital', 'hibrido'])

  if (!products || products.length === 0) return
  const digitalProductIds = products.map((p: any) => p.id)

  const { data: files } = await db
    .from('product_digital_files')
    .select('id, product_id, file_name')
    .in('product_id', digitalProductIds)
    .eq('company_id', companyId)

  if (!files || files.length === 0) return

  const filesByProduct = new Map<string, any[]>()
  for (const f of files) {
    const arr = filesByProduct.get(f.product_id) ?? []
    arr.push(f)
    filesByProduct.set(f.product_id, arr)
  }

  const rows: any[] = []
  for (const item of items) {
    const productFiles = filesByProduct.get(item.product_id)
    if (!productFiles) continue
    for (const file of productFiles) {
      rows.push({
        company_id: companyId,
        order_id: orderId,
        order_item_id: item.id,
        product_id: item.product_id,
        file_id: file.id,
      })
    }
  }
  if (rows.length === 0) return

  // UNIQUE(order_item_id, file_id) evita duplicar se o webhook reenviar
  // (idempotência do passo de pagamento já barra isso antes, mas esta é uma
  // segunda trava independente, caso esta função seja chamada de novo).
  const { error: insertError } = await db.from('digital_deliveries').upsert(rows, {
    onConflict: 'order_item_id,file_id',
    ignoreDuplicates: true,
  })
  if (insertError) {
    console.error('[digitalDelivery] falha ao gravar digital_deliveries:', insertError.message)
    return
  }

  // Token de acesso público do pedido (página "Meus arquivos") — gerado uma
  // única vez, reaproveitado em reenvios do webhook.
  const { data: order } = await db
    .from('orders')
    .select('digital_access_token, delivery_email, order_number, customers(email, name, phone), companies(name, logo_url, primary_color)')
    .eq('id', orderId)
    .single()
  if (!order) return

  let token = order.digital_access_token as string | null
  if (!token) {
    token = generateToken()
    for (let attempt = 0; attempt < 3; attempt++) {
      const { error } = await db.from('orders').update({ digital_access_token: token }).eq('id', orderId)
      if (!error) break
      if (error.code !== '23505') { console.error('[digitalDelivery] falha ao gravar digital_access_token:', error.message); return }
      token = generateToken()
    }
  }

  // Aviso por e-mail é best-effort — a liberação em si (digital_deliveries)
  // já aconteceu acima; sem e-mail configurado/verificado, o cliente ainda
  // acessa os arquivos pela página de "Meus arquivos"/recibo.
  const email = order.delivery_email || order.customers?.email
  if (email && token) {
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')
    const link = `${appUrl}/loja/meus-arquivos/${token}`
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const customerName = esc(order.customers?.name ?? 'cliente')
    const orderNumber = esc(order.order_number || '')
    // A loja (tenant) é quem vendeu de verdade — o e-mail tem que ter a cara
    // dela (nome/logo/cor cadastrados), não do Precy+. O Precy+ aparece só
    // como rodapé discreto ("entrega via..."), nunca como remetente principal.
    const storeName = esc(order.companies?.name ?? 'Sua loja')
    const storeLogo = order.companies?.logo_url as string | null
    const storeColor = (order.companies?.primary_color as string | null) || '#8B6C4F'
    await sendTransactionalEmail({
      to: email,
      from: 'contato@precyplus.com.br',
      fromName: storeName,
      subject: `🎉 Seus arquivos do pedido ${order.order_number || ''} estão liberados`,
      html: `
<!DOCTYPE html>
<html lang="pt-br">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:24px 0;">
<tr><td align="center">
<table role="presentation" width="100%" style="max-width:480px;background-color:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td style="background-color:#1C1714;padding:28px 32px;">
${storeLogo
  ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background-color:#ffffff;border-radius:8px;padding:6px 10px;"><img src="${storeLogo}" alt="${storeName}" width="44" height="44" style="width:44px;height:44px;max-width:44px;max-height:44px;display:block;border-radius:4px;object-fit:cover;"></td></tr></table>`
  : `<span style="color:#ffffff;font-size:20px;font-weight:700;letter-spacing:-0.3px;">${storeName}</span>`
}
</td></tr>
<tr><td style="padding:32px;">
<h1 style="margin:0 0 16px 0;font-size:22px;color:#1a1a1a;">Oba, ${customerName}! Seu pedido chegou 🎉</h1>
<p style="margin:0 0 14px 0;font-size:16px;line-height:1.6;color:#333333;">Seu pagamento do pedido <strong>${orderNumber}</strong> na <strong>${storeName}</strong> foi confirmado e seus arquivos já estão prontos pra baixar.</p>
<p style="margin:0 0 20px 0;font-size:16px;line-height:1.6;color:#333333;">Muito obrigada por comprar com a gente! 💛</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
<tr><td style="background-color:${storeColor};border-radius:8px;">
<a href="${link}" style="display:inline-block;padding:14px 28px;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;">Acessar meus arquivos</a>
</td></tr>
</table>
</td></tr>
<tr><td style="padding:20px 32px;border-top:1px solid #eeeeee;">
<p style="margin:0 0 8px 0;font-size:13px;color:#999999;">Guarde este e-mail — você pode baixar os arquivos de novo quando quiser pelo mesmo link.</p>
<p style="margin:0;font-size:11px;color:#bbbbbb;">Entrega digital via <a href="https://precyplus.com.br" style="color:#bbbbbb;">Precy+</a> — o sistema de precificação e vendas que a ${storeName} usa.</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`,
    }).catch(err => console.error('[digitalDelivery] falha ao enviar e-mail (entrega já liberada):', err))
  }
}
