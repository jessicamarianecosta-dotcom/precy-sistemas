import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { sendTransactionalEmail } from '@/lib/email/resend'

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
    .select('digital_access_token, delivery_email, order_number, customers(email, name, phone)')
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
    await sendTransactionalEmail({
      to: email,
      subject: `Seus arquivos do pedido ${order.order_number || ''} estão liberados`,
      html: `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
          <p>Olá, ${order.customers?.name ?? ''}!</p>
          <p>O pagamento do seu pedido <strong>${order.order_number || ''}</strong> foi confirmado e seus arquivos já estão disponíveis para download.</p>
          <p><a href="${link}" style="display:inline-block;background:#8B6C4F;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;">Acessar meus arquivos</a></p>
          <p style="font-size:12px;color:#666;">Guarde este e-mail — você pode baixar os arquivos novamente quando quiser pelo mesmo link.</p>
        </div>
      `,
    }).catch(err => console.error('[digitalDelivery] falha ao enviar e-mail (entrega já liberada):', err))
  }
}
