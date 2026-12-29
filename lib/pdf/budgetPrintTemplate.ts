/* ============================================================
   PRECY+ — Template de impressão do orçamento (HTML/CSS)

   Extraído de generateBudgetPDF para ser compartilhado entre:
   - o "Baixar PDF" do painel (generateBudgetPDF.ts)
   - o botão "Imprimir" do orçamento público (generatePublicBudgetPDF.ts)

   Os dois lados só precisam montar um BudgetPrintVM com dados já
   resolvidos (sem distinção de onde vieram) — o HTML/CSS gerado é
   idêntico nos dois casos.
   ============================================================ */

import { formatCurrency } from '@/lib/utils/format'
import { formatDimDisplay } from '@/lib/utils/dimensions'
import { getFileKind, getDownloadUrl } from '@/lib/utils/fileIcons'
import { formatBudgetTitle } from '@/lib/pdf/budgetTitle'
import { pixTypeLabel } from '@/lib/company/pix'

export const R = (v: unknown) => formatCurrency(Number(v) || 0)

export const D = (iso?: string | null) => {
  if (!iso) return ''
  try { return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) }
  catch { return '' }
}

export const X = (s: unknown) =>
  String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\n/g,'<br>')

export interface BudgetPrintItemVariation {
  id: unknown
  label: unknown
  quantity: unknown
  total_price: unknown
}

export interface BudgetPrintItem {
  name: unknown
  description?: unknown
  quantity: unknown
  unit_price: unknown
  subtotal: unknown
  width?: unknown
  height?: unknown
  measurement_unit?: unknown
  finishings?: unknown[] | null
  finishing_type?: unknown
  technical_notes?: unknown
  variations?: BudgetPrintItemVariation[] | null
  selected_variation_id?: unknown
}

export interface BudgetPrintArtFile {
  file_name: string
  file_url: string
}

export interface BudgetPrintVM {
  company: {
    name: unknown
    email?: unknown
    phone?: unknown
    cnpj?: unknown
    address?: unknown
    instagram?: unknown
    website?: unknown
    logoUrl?: string | null
    primaryColor?: unknown
    pickupLines: string[]
  }
  budget: {
    number: unknown
    createdAt?: unknown
    validUntil?: unknown
    notes?: unknown
    status?: unknown
    paymentMethod?: unknown
    payCondition?: unknown
    installments?: unknown
    signalAmount?: unknown
    deliveryType?: unknown
    deliveryFee?: unknown
    deliveryAddr?: unknown
    deliveryDays?: unknown
    productionDays?: unknown
    prazoType?: unknown
    prazoDias?: unknown
    prazoDueDate?: unknown
    subtotal?: unknown
    discount?: unknown
    additionalCharges?: unknown
    total?: unknown
    pixKey?: unknown
    pixType?: unknown
    pixLabel?: unknown
    /** Data URL do QR Code Pix já gerado pelo chamador (evita recomputar). */
    pixQrCodeDataUrl?: string
    /** Condições de pagamento (PIX à vista com desconto / Cartão parcelado) — null quando nenhuma modalidade está ativa neste orçamento. */
    paymentConditions?: {
      pix_enabled: boolean
      card_enabled: boolean
      original_value: number
      card_total: number
      pix_total: number
      rates: { card_surcharge_percent: number; pix_discount_percent: number }
      installment_options: { count: number; installment_amount: number }[]
    } | null
  }
  customer: {
    name?: unknown
    phone?: unknown
    email?: unknown
    cpfCnpj?: unknown
    city?: unknown
    state?: unknown
    address?: unknown
  }
  items: BudgetPrintItem[]
  artFiles: BudgetPrintArtFile[]
  /** Sobrescreve o <title> do documento (nome sugerido no "Salvar como PDF"). */
  fileName?: string
}

const STATUS: Record<string,{label:string;bg:string;fg:string}> = {
  draft:     { label:'Rascunho',   bg:'#f0ece6', fg:'#7a6855'  },
  sent:      { label:'Enviado',    bg:'#dbeafe', fg:'#1d4ed8'  },
  viewed:    { label:'Enviado',    bg:'#dbeafe', fg:'#1d4ed8'  },
  approved:  { label:'Aprovado',   bg:'#dcfce7', fg:'#15803d'  },
  rejected:  { label:'Recusado',  bg:'#fee2e2', fg:'#b91c1c'  },
  converted: { label:'Convertido', bg:'#fef9c3', fg:'#a16207'  },
}
const PAY_BADGE = { label:'AGUARDANDO PAGAMENTO', bg:'#f0ece6', fg:'#7a6855' }

export function renderBudgetPrintHTML(vm: BudgetPrintVM): string {
  const co = vm.company
  const b  = vm.budget
  const cust = vm.customer

  /* ── Empresa ── */
  const coName   = X(co.name    ?? 'Precy+')
  const coEmail  = X(co.email   ?? '')
  const coPhone  = X(co.phone   ?? '')
  const coCnpj   = X(co.cnpj    ?? '')
  const coAddr   = X(co.address ?? '')
  const coInst   = X(co.instagram ?? '')
  const coSite   = X(co.website  ?? '')
  const logoUrl  = co.logoUrl ?? undefined
  const primary  = String(co.primaryColor ?? '#1a1208')
  const pickupLines = co.pickupLines ?? []

  /* ── Orçamento ── */
  const bNum    = X(b.number ?? 'ORC-0001')
  const bDate   = D(b.createdAt as string | undefined)
  const bValid  = D(b.validUntil as string | undefined)
  const bNotes  = X(b.notes ?? '')
  const bStatus = String(b.status ?? 'draft')
  const bPay        = X(b.paymentMethod ?? '')
  const bPayCond    = X(b.payCondition  ?? '')
  const bInstall    = Number(b.installments) || 0
  const bSig        = Number(b.signalAmount) || 0
  const bDelTyp = X(b.deliveryType   ?? '')
  const bDelFee = Number(b.deliveryFee)  || 0
  const bDelAdr = X(b.deliveryAddr   ?? '')
  const bDelDay = X(b.deliveryDays   ?? '')
  const bPrdDay = X(b.productionDays ?? '')
  const bPrazoType = X(b.prazoType    ?? '')
  const bPrazoDias = Number(b.prazoDias) || 0
  const bPrazoDue  = D(b.prazoDueDate as string | undefined)

  /* ── Título de exibição: "Orçamento #1067 — Sipal" (nunca o nome da empresa) ── */
  const docTitle = formatBudgetTitle(b.number as string | undefined, cust.name as string | undefined)

  /* ── PIX (snapshot gravado no orçamento) ── */
  const bPixKey  = X(b.pixKey ?? '')
  const bPixType = pixTypeLabel(b.pixType as string | undefined)
  const bPixLbl  = X(b.pixLabel ?? '')
  const bPixQrCode = b.pixQrCodeDataUrl ?? ''
  const bPayCondSnapshot = b.paymentConditions ?? null

  /* ── Financeiro ── */
  const bSub  = Number(b.subtotal) || vm.items.reduce((s,i) => s + (Number(i.subtotal)||0), 0)
  const bDisc = Number(b.discount) || 0
  const bFee  = bDelFee
  const bAdd  = Number(b.additionalCharges) || 0
  const bTot  = Number(b.total) || Math.max(0, bSub + bFee + bAdd - bDisc)
  const bRem  = Math.max(0, bTot - bSig)

  /* ── Exibição ao cliente quando "Cartão de crédito" está ativo neste orçamento ──
     O valor de referência (catálogo/custos/margens) nunca muda no banco — aqui é
     só apresentação: quando o cartão está habilitado, o preço "principal" que o
     cliente vê (itens, subtotal, total) passa a ser o valor já com o acréscimo do
     cartão, e o PIX aparece como desconto em relação a esse valor. Quando só o
     PIX está habilitado (sem cartão), não há valor de referência mais alto para
     comparar — o total exibido continua sendo o valor normal do orçamento. */
  const payScale = (bPayCondSnapshot?.card_enabled && Number(bPayCondSnapshot.original_value) > 0)
    ? Number(bPayCondSnapshot.card_total) / Number(bPayCondSnapshot.original_value)
    : 1
  const bSubDisp = bSub * payScale
  const bFeeDisp = bFee * payScale
  const bAddDisp = bAdd * payScale
  const bDiscDisp = bDisc * payScale
  const bTotDisp = payScale !== 1 ? Number(bPayCondSnapshot!.card_total) : bTot
  const bSigDisp = bSig * payScale
  const bRemDisp = Math.max(0, bTotDisp - bSigDisp)

  /* ── Base de cálculo da condição clássica (Forma/Entrada/Saldo) ──
     Quando a "Forma de pagamento" já diz explicitamente PIX ou Cartão, a
     entrada/saldo (e o parcelamento clássico) devem ser calculados em cima
     do valor DAQUELE método (PIX com desconto ou cartão com acréscimo), e
     não do valor "vitrine" (cartão) usado no painel financeiro acima. */
  const bPayLower = String(bPay ?? '').toLowerCase()
  const classicBasisTotal = bPayCondSnapshot && bPayLower.includes('pix') && bPayCondSnapshot.pix_enabled
    ? Number(bPayCondSnapshot.pix_total)
    : bPayCondSnapshot && bPayLower.includes('cart') && bPayCondSnapshot.card_enabled
    ? Number(bPayCondSnapshot.card_total)
    : bTotDisp
  const sigPctRaw = bTot > 0 ? bSig / bTot : 0
  const classicSigValue = classicBasisTotal * sigPctRaw
  const classicRemValue = Math.max(0, classicBasisTotal - classicSigValue)

  /* ── Cliente ── */
  const cName  = X(cust.name     ?? '—')
  const cPhone = X(cust.phone    ?? '')
  const cEmail = X(cust.email    ?? '')
  const cCpf   = X(cust.cpfCnpj  ?? '')
  const cCity  = X(cust.city     ?? '')
  const cState = X(cust.state    ?? '')
  const cAddr  = X(cust.address  ?? '')
  const cLoc   = [cCity, cState].filter(Boolean).join(' — ')

  const statusInfo = STATUS[bStatus] ?? STATUS.draft
  const payBadge = PAY_BADGE

  /* ── Logo ── */
  const logoHTML = logoUrl
    ? `<img src="${logoUrl}" alt="${coName}" style="max-height:60px;max-width:160px;object-fit:contain;display:block;">`
    : `<div style="width:54px;height:54px;background:${primary};border-radius:12px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:24px;font-weight:700;">${String(co.name??'P').charAt(0).toUpperCase()}</div>`

  /* ── Itens ── */
  const fmtDim = (item: BudgetPrintItem) => {
    const w = Number(item.width)
    const h = Number(item.height)
    const u = (item.measurement_unit as string) ?? 'm'
    if (!w || !h) return ''
    return formatDimDisplay(w, h, u)
  }

  const rowsHTML = vm.items.length === 0
    ? `<tr><td colspan="5" style="text-align:center;padding:28px;color:#bbb;font-size:12px;font-style:italic;">Nenhum item cadastrado</td></tr>`
    : vm.items.map((item,idx) => {
        const nm   = X(item.name)
        const desc = X(item.description)
        const qty  = Number(item.quantity) || 1
        const up   = (Number(item.unit_price) || 0) * payScale
        const sub  = (Number(item.subtotal)   || 0) * payScale
        const bg   = idx % 2 === 0 ? '#ffffff' : '#faf8f5'
        const dim  = fmtDim(item)
        const fins = (item.finishings ?? []).filter(Boolean)
        const finT = String(item.finishing_type ?? '')
        const obs  = item.technical_notes ?? ''
        const finTHTML = finT.startsWith('Outros: ')
          ? `Outros: <span style="font-style:italic;">${X(finT.slice(8))}</span>`
          : X(finT)
        /* Variações de quantidade/valor — aparecem sempre abertas (sem clique) para o cliente comparar */
        const variations = Array.isArray(item.variations) ? item.variations : []
        const selectedVarId = item.selected_variation_id != null ? String(item.selected_variation_id) : null
        const variationsHTML = variations.length > 0 ? `
            <div style="margin-top:7px;border:1px solid #ede9e3;border-radius:6px;overflow:hidden;">
              ${variations.map(v => {
                const vLabel = X(v.label || `${Number(v.quantity) || 1} un.`)
                const vQty   = Number(v.quantity) || 1
                const vSub   = (Number(v.total_price) || 0) * payScale
                const isSel  = selectedVarId != null && String(v.id) === selectedVarId
                return `
                <div style="display:table;width:100%;padding:5px 10px;font-size:11px;${isSel ? `background:${primary}14;` : ''}border-bottom:1px solid #f2efe9;">
                  <span style="display:table-cell;color:${isSel ? '#1a1208' : '#555'};font-weight:${isSel ? '700' : '500'};">
                    ${isSel ? '✓ ' : ''}${vLabel} <span style="color:#999;font-weight:400;">(${vQty} un.)</span>
                  </span>
                  <span style="display:table-cell;text-align:right;font-weight:700;color:${isSel ? primary : '#555'};">${R(vSub)}</span>
                </div>`
              }).join('')}
            </div>
            ${selectedVarId ? '' : `<div style="font-size:9.5px;color:#aaa;margin-top:2px;font-style:italic;">O cliente escolhe uma opção ao aprovar pelo link do orçamento.</div>`}` : ''
        return `
        <tr style="background:${bg};page-break-inside:avoid;">
          <td style="padding:11px 10px;border-bottom:1px solid #ede9e3;color:#aaa;font-size:11px;text-align:center;width:28px;vertical-align:top;">${idx+1}</td>
          <td style="padding:11px 14px;border-bottom:1px solid #ede9e3;vertical-align:top;">
            <div style="font-size:13px;font-weight:600;color:#1a1208;line-height:1.35;">${nm}</div>
            ${desc ? `<div style="font-size:11px;color:#9a8a7a;margin-top:3px;line-height:1.5;">${X(desc)}</div>` : ''}
            ${dim ? `<div style="font-size:10.5px;color:#6b7280;margin-top:4px;">📐 Medidas: ${X(dim)}</div>` : ''}
            ${fins.length > 0 ? `<div style="font-size:10.5px;color:#6b7280;margin-top:3px;">✂ Acabamento: ${fins.map(X).join(' · ')}</div>` : ''}
            ${finT ? `<div style="font-size:10.5px;color:#6b7280;margin-top:2px;">📦 Finalização: ${finTHTML}</div>` : ''}
            ${obs ? `<div style="font-size:10px;color:#9a8a7a;margin-top:3px;font-style:italic;">ℹ ${X(obs)}</div>` : ''}
            ${variationsHTML}
          </td>
          <td style="padding:11px 10px;border-bottom:1px solid #ede9e3;text-align:center;font-size:12.5px;color:#333;width:52px;vertical-align:top;">${qty}</td>
          <td style="padding:11px 10px;border-bottom:1px solid #ede9e3;text-align:right;font-size:12.5px;color:#555;width:92px;vertical-align:top;">${R(up)}</td>
          <td style="padding:11px 14px;border-bottom:1px solid #ede9e3;text-align:right;font-size:13px;font-weight:700;color:#1a1208;width:92px;vertical-align:top;">${R(sub)}</td>
        </tr>`
      }).join('')

  /* ── Arte enviada pelo cliente ── */
  const artFilesList = (vm.artFiles ?? []).filter(f => f?.file_url)
  const artCardsHTML = artFilesList.map(f => {
    const kind = getFileKind(f.file_name)
    const dl   = getDownloadUrl(f.file_url, f.file_name)
    if (kind.isImage) {
      return `
      <a href="${f.file_url}" target="_blank" class="art-card" title="Abrir em tamanho original">
        <img src="${f.file_url}" alt="${X(f.file_name)}">
        <div class="art-name">${X(f.file_name)}</div>
      </a>`
    }
    return `
      <a href="${dl}" target="_blank" class="art-card art-file">
        <div class="art-file-icon">${kind.label}</div>
        <div class="art-name">${X(f.file_name)}</div>
      </a>`
  }).join('')
  const artBlockHTML = artFilesList.length > 0 ? `
<div class="slbl">Arte enviada pelo cliente</div>
<div class="art-w">
  <div class="art-grid">${artCardsHTML}</div>
</div>` : ''

  const fileName = vm.fileName

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<title>${fileName ? X(fileName) : X(docTitle)}</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box;}
  @page{size:A4 portrait;margin:13mm 11mm 15mm 11mm;}
  @media print{
    html,body{background:#fff;}
    .no-print{display:none!important;}
    .page{margin:0!important;box-shadow:none!important;width:100%!important;}
  }
  html,body{
    font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;
    background:#ddd;color:#1a1208;font-size:13px;
    -webkit-print-color-adjust:exact;print-color-adjust:exact;
  }
  .toolbar{
    background:#1a1208;padding:11px 20px;position:sticky;top:0;z-index:99;
    display:flex;align-items:center;gap:10px;
  }
  .tb-title{color:rgba(255,255,255,.5);font-size:11.5px;margin-left:auto;}
  .btn{padding:8px 18px;border:none;border-radius:6px;font-size:12.5px;
    font-weight:600;cursor:pointer;font-family:inherit;}
  .btn-p{background:#fff;color:#1a1208;}
  .btn-c{background:transparent;color:rgba(255,255,255,.5);
    border:1px solid rgba(255,255,255,.2)!important;}
  .page{
    background:#fff;width:210mm;min-height:297mm;
    margin:20px auto;box-shadow:0 4px 40px rgba(0,0,0,.18);overflow:visible;
  }
  /* stripe */
  .stripe{height:4px;background:${primary};}
  /* header */
  .hdr{display:table;width:100%;padding:20px 26px 16px;
    border-bottom:1px solid #ede9e3;}
  .hdr-l{display:table-cell;vertical-align:middle;width:60%;}
  .hdr-r{display:table-cell;vertical-align:top;text-align:right;}
  .co-row{display:table;}
  .co-logo{display:table-cell;vertical-align:middle;padding-right:14px;}
  .co-info{display:table-cell;vertical-align:middle;}
  .co-name{font-size:16px;font-weight:700;color:#1a1208;
    letter-spacing:-.3px;margin-bottom:4px;}
  .co-detail{font-size:10.5px;color:#888;line-height:1.85;}
  /* budget card */
  .bcard{
    display:inline-block;border:2px solid #1a1208;
    border-radius:8px;padding:12px 16px 10px;min-width:148px;
  }
  .bc-type{font-size:8px;font-weight:700;letter-spacing:3px;
    text-transform:uppercase;color:#999;display:block;margin-bottom:2px;}
  .bc-num{font-size:19px;font-weight:700;color:#1a1208;
    font-family:'Courier New',monospace;display:block;
    letter-spacing:-.5px;margin-bottom:8px;}
  .bc-row{font-size:10px;color:#888;margin-top:2.5px;}
  .bc-row b{color:#1a1208;font-weight:600;}
  .badge{
    display:inline-block;padding:3px 9px;border-radius:20px;
    font-size:9px;font-weight:700;letter-spacing:.5px;
    text-transform:uppercase;margin-top:8px;
  }
  /* section label */
  .slbl{
    font-size:8px;font-weight:700;letter-spacing:3px;
    text-transform:uppercase;color:#bbb;
    padding:12px 26px 5px;
    display:flex;align-items:center;gap:8px;
  }
  .slbl::after{content:'';flex:1;height:1px;background:#ede9e3;}
  /* client */
  .cl{padding:0 26px 14px;}
  .cl-grid{display:table;width:100%;
    border:1px solid #ede9e3;border-radius:8px;
    overflow:hidden;border-collapse:separate;}
  .cl-cell{display:table-cell;padding:12px 14px;
    border-right:1px solid #ede9e3;vertical-align:top;width:33.33%;
    background:#fff;}
  .cl-cell:last-child{border-right:none;}
  .lbl{font-size:8px;font-weight:700;letter-spacing:2px;
    text-transform:uppercase;color:#ccc;display:block;margin-bottom:3px;}
  .val{font-size:12.5px;font-weight:500;color:#1a1208;line-height:1.4;}
  .sub{font-size:10.5px;color:#999;margin-top:2px;line-height:1.6;}
  /* table */
  .tw{padding:0 26px 4px;}
  table{width:100%;border-collapse:collapse;
    border:1px solid #ddd;border-radius:8px;overflow:hidden;}
  thead{display:table-header-group;}
  thead tr{background:${primary};}
  thead th{padding:9px 10px;font-size:8.5px;font-weight:700;
    letter-spacing:1.5px;text-transform:uppercase;
    color:rgba(255,255,255,.9);text-align:left;}
  .th-c{text-align:center!important;}
  .th-r{text-align:right!important;}
  tbody tr{page-break-inside:avoid;}
  /* bottom */
  .bot{display:table;width:100%;padding:6px 26px 18px;}
  .bot-l{display:table-cell;vertical-align:top;padding-right:18px;}
  .bot-r{display:table-cell;vertical-align:top;width:230px;}
  /* cond block */
  .cblock{background:#faf8f5;border:1px solid #ede9e3;
    border-radius:8px;padding:13px 15px;margin-bottom:10px;}
  .cblock-title{font-size:9px;font-weight:700;letter-spacing:1.8px;
    text-transform:uppercase;color:#bbb;margin-bottom:8px;}
  .crow{display:table;width:100%;padding:4.5px 0;
    border-bottom:1px solid #f0ece6;font-size:11.5px;}
  .crow:last-child{border-bottom:none;}
  .ck{display:table-cell;color:#aaa;width:108px;vertical-align:top;
    padding-top:1px;}
  .cv{display:table-cell;color:#333;font-weight:500;}
  /* financial panel */
  .fin{border:2px solid #1a1208;border-radius:8px;overflow:hidden;}
  .frow{display:table;width:100%;padding:8.5px 14px;
    border-bottom:1px solid #ede9e3;}
  .frow:last-child{border-bottom:none;}
  .fl{display:table-cell;font-size:12px;color:#888;}
  .fv{display:table-cell;text-align:right;font-size:12px;
    font-weight:600;color:#1a1208;}
  .frow.disc .fv{color:#166534;}
  .frow.fee  .fv{color:#555;}
  .ftot{background:#1a1208;padding:11px 14px;display:table;width:100%;}
  .ftl{display:table-cell;font-size:10px;font-weight:700;
    letter-spacing:.8px;text-transform:uppercase;color:rgba(255,255,255,.7);}
  .ftv{display:table-cell;text-align:right;font-size:15px;
    font-weight:700;color:#fff;}
  .fsep{background:#f5f2ee;padding:9px 14px;display:table;
    width:100%;border-top:1px solid #ede9e3;}
  .fsl{display:table-cell;font-size:11px;color:#aaa;}
  .fsv{display:table-cell;text-align:right;font-size:12px;
    font-weight:600;color:#333;}
  .fsv.rem{color:#b91c1c;}
  .pay-status{padding:8px 14px;text-align:center;}
  /* sign */
  .sign{margin-top:16px;padding-top:12px;border-top:1px solid #ede9e3;
    display:table;width:100%;}
  .sc{display:table-cell;text-align:center;padding:0 10px;}
  .sc:first-child{padding-left:0;}
  .sc:last-child{padding-right:0;}
  .sl{border-top:1.5px solid #1a1208;padding-top:5px;
    font-size:9px;color:#bbb;letter-spacing:.3px;}
  /* forma de pagamento — PIX */
  .pix-w{padding:0 26px 14px;}
  .pix-box{background:#faf8f5;border:1px solid #ede9e3;border-left:3px solid ${primary};
    border-radius:0 8px 8px 0;padding:13px 16px;
    display:flex;align-items:center;gap:16px;page-break-inside:avoid;}
  .pix-info{flex:1;min-width:0;}
  .pix-qr{flex-shrink:0;width:92px;height:92px;border-radius:6px;border:1px solid #ede9e3;background:#fff;}
  .pix-badge{display:inline-block;background:${primary};color:#fff;font-size:9px;
    font-weight:700;letter-spacing:1.5px;text-transform:uppercase;
    padding:3px 10px;border-radius:20px;margin-bottom:8px;}
  .pix-row{display:table;width:100%;padding:3px 0;font-size:11.5px;}
  /* arte do cliente — imagem inteira, proporção preservada (sem object-fit:cover) */
  .art-w{padding:0 26px 14px;}
  .art-grid{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px;}
  .art-card{display:block;width:auto;max-width:220px;text-decoration:none;
    border:1px solid #ede9e3;border-radius:8px;overflow:hidden;
    background:#fff;page-break-inside:avoid;}
  .art-card img{display:block;margin:0 auto;
    max-width:220px;max-height:170px;width:auto;height:auto;object-fit:contain;
    background:#f5f2ee;}
  .art-file{display:flex;flex-direction:column;align-items:center;
    justify-content:center;width:140px;height:140px;background:#f5f2ee;}
  .art-file-icon{font-size:10px;font-weight:700;letter-spacing:1px;
    color:${primary};text-transform:uppercase;}
  .art-name{font-size:9.5px;color:#888;padding:6px 8px;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
    border-top:1px solid #ede9e3;}
  /* obs */
  .obs-w{padding:0 26px 14px;}
  .obs-box{background:#fffdf7;border:1px solid #e0d8c0;
    border-left:3px solid #c8b060;
    border-radius:0 6px 6px 0;padding:12px 16px;}
  .obs-txt{font-size:11.5px;color:#666;line-height:1.8;}
  /* footer */
  .footer{border-top:1px solid #ede9e3;padding:12px 26px;
    display:table;width:100%;background:#faf8f5;}
  .fl2{display:table-cell;font-size:9.5px;color:#bbb;vertical-align:middle;}
  .fr2{display:table-cell;text-align:right;font-size:9.5px;
    color:#bbb;vertical-align:middle;}
  .fr2 b{color:#999;}
</style>
</head>
<body>

<div class="toolbar no-print">
  <button class="btn btn-p" onclick="window.print()">⬇ Baixar / Imprimir PDF</button>
  <button class="btn btn-c" onclick="window.close()">Fechar</button>
  <span class="tb-title">${X(docTitle)}</span>
</div>

<div class="page">
<div class="stripe"></div>

<!-- ── HEADER ── -->
<div class="hdr">
  <div class="hdr-l">
    <div class="co-row">
      <div class="co-logo">${logoHTML}</div>
      <div class="co-info">
        <div class="co-name">${coName}</div>
        <div class="co-detail">
          ${coCnpj  ? `CNPJ: ${coCnpj}<br>`          : ''}
          ${coPhone ? `📞 ${coPhone}<br>`              : ''}
          ${coEmail ? `✉ ${coEmail}<br>`               : ''}
          ${coInst  ? `@${coInst.replace('@','')}<br>` : ''}
          ${coAddr  ? coAddr                            : ''}
        </div>
      </div>
    </div>
  </div>
  <div class="hdr-r">
    <div class="bcard">
      <span class="bc-type">Orçamento</span>
      <span class="bc-num">${bNum}</span>
      ${bDate  ? `<div class="bc-row">Emissão: <b>${bDate}</b></div>`    : ''}
      ${bValid ? `<div class="bc-row">Válido até: <b>${bValid}</b></div>` : ''}
      <div>
        <span class="badge" style="background:${statusInfo.bg};color:${statusInfo.fg};">
          ${statusInfo.label}
        </span>
      </div>
    </div>
  </div>
</div>

<!-- ── CLIENTE ── -->
<div class="slbl">Dados do Cliente</div>
<div class="cl">
  <div class="cl-grid">
    <div class="cl-cell">
      <span class="lbl">Cliente</span>
      <div class="val">${cName}</div>
      ${cCpf  ? `<div class="sub">CPF/CNPJ: ${cCpf}</div>` : ''}
      ${cAddr ? `<div class="sub">${cAddr}</div>`           : ''}
    </div>
    <div class="cl-cell">
      <span class="lbl">Contato</span>
      <div class="val">${cPhone || '—'}</div>
      ${cEmail ? `<div class="sub">${cEmail}</div>` : ''}
    </div>
    <div class="cl-cell">
      <span class="lbl">Localidade</span>
      <div class="val">${cLoc || '—'}</div>
      ${bDate ? `<div class="sub">Emitido em ${bDate}</div>` : ''}
    </div>
  </div>
</div>

<!-- ── ITENS ── -->
<div class="slbl">Itens do Orçamento</div>
<div class="tw">
  <table>
    <thead>
      <tr>
        <th class="th-c" style="width:28px;">#</th>
        <th>Produto / Descrição</th>
        <th class="th-c" style="width:52px;">Qtd</th>
        <th class="th-r" style="width:92px;">Vlr. Unit.</th>
        <th class="th-r" style="width:92px;">Subtotal</th>
      </tr>
    </thead>
    <tbody>${rowsHTML}</tbody>
  </table>
</div>

<!-- ── BOTTOM: ENTREGA/PRAZOS + FINANCEIRO ── -->
<div class="bot">

  <!-- Esquerda: entrega/prazos + assinatura -->
  <div class="bot-l">
    ${(bDelTyp || bDelDay || bPrdDay || bValid) ? `
    <div class="cblock">
      <div class="cblock-title">Entrega e Prazos</div>
      ${bDelTyp === 'pickup' ? `
      <div class="crow">
        <span class="ck">Entrega</span>
        <span class="cv">Retirada</span>
      </div>
      <div class="crow">
        <span class="ck">Local de retirada</span>
        <span class="cv">${pickupLines.length > 0
          ? X(pickupLines.join('\n'))
          : '<span style="color:#b91c1c;">Endereço da empresa não cadastrado (Configurações)</span>'}</span>
      </div>` : bDelTyp ? `
      <div class="crow">
        <span class="ck">Entrega</span>
        <span class="cv">${
          bDelTyp==='delivery' ? 'Entrega'              :
          bDelTyp==='motoboy'  ? 'Motoboy'              :
          bDelTyp==='correios' ? 'Correios'             :
          bDelTyp==='carrier'  ? 'Transportadora'       : bDelTyp
        }${bDelAdr ? ' — '+bDelAdr : ''}${bDelFee > 0 ? ' · frete '+R(bDelFee*payScale) : ''}</span>
      </div>` : ''}
      ${bPrdDay ? `
      <div class="crow">
        <span class="ck">Produção</span>
        <span class="cv">${bPrdDay}</span>
      </div>` : ''}
      ${bDelDay ? `
      <div class="crow">
        <span class="ck">Prazo entrega</span>
        <span class="cv">${bDelDay}</span>
      </div>` : ''}
      ${bValid ? `
      <div class="crow">
        <span class="ck">Validade proposta</span>
        <span class="cv">${bValid}</span>
      </div>` : ''}
    </div>` : ''}

    <div class="sign">
      <div class="sc"><div class="sl">Assinatura do cliente</div></div>
      <div class="sc"><div class="sl">Data de aprovação</div></div>
      <div class="sc"><div class="sl">Carimbo / CNPJ</div></div>
    </div>
  </div>

  <!-- Direita: painel financeiro -->
  <div class="bot-r">
    <div class="fin">
      <div class="frow">
        <span class="fl">Subtotal</span>
        <span class="fv">${R(bSubDisp)}</span>
      </div>
      ${bFeeDisp > 0 ? `
      <div class="frow fee">
        <span class="fl">Frete</span>
        <span class="fv">+ ${R(bFeeDisp)}</span>
      </div>` : ''}
      ${bAddDisp > 0 ? `
      <div class="frow fee">
        <span class="fl">Acréscimos</span>
        <span class="fv">+ ${R(bAddDisp)}</span>
      </div>` : ''}
      ${bDiscDisp > 0 ? `
      <div class="frow disc">
        <span class="fl">Desconto</span>
        <span class="fv">− ${R(bDiscDisp)}</span>
      </div>` : ''}
      <div class="ftot">
        <span class="ftl">Total</span>
        <span class="ftv">${R(bTotDisp)}</span>
      </div>
      ${bSig > 0 ? (() => {
        const pct = bTotDisp > 0 ? Math.round((bSigDisp/bTotDisp)*100*10)/10 : 0
        const remPct = Math.round((100-pct)*10)/10
        return `
      <div class="fsep">
        <span class="fsl" style="font-weight:600;">Entrada a pagar (${pct}%)</span>
        <span class="fsv">${R(bSigDisp)}</span>
      </div>
      <div class="fsep">
        <span class="fsl" style="font-weight:600;">Saldo a pagar (${remPct}%)</span>
        <span class="fsv rem">${R(bRemDisp)}</span>
      </div>`
      })() : ''}
      <div class="pay-status">
        <span class="badge" style="background:${payBadge.bg};color:${payBadge.fg};font-size:9.5px;padding:4px 12px;">
          ${payBadge.label}
        </span>
      </div>
    </div>
  </div>

</div>

<!-- ── PAGAMENTO (condição + PIX + cartão/pix) ── -->
${(bPay || bPayCond || bPixKey || (bPayCondSnapshot && bPayCondSnapshot.card_enabled)) ? `
<div class="slbl">Pagamento</div>
<div class="pix-w">
  ${(bPay || bPayCond) ? `
  <div class="cblock">
    <div class="crow">
      <span class="ck">Forma</span>
      <span class="cv">${(() => {
        const base = bPay || ''
        if (bPayCond === 'avista')
          return (base ? base + ' — ' : '') + 'À vista'
        if (bPayCond === 'parcelado' && bInstall > 1)
          return (base ? base + ' — ' : '') + bInstall + 'x de ' + R(classicBasisTotal / bInstall)
        if (bPayCond === 'entrada' && bSig > 0) {
          const pct = Math.round(sigPctRaw*100*10)/10
          return (base ? base + ' — ' : '') + 'Entrada de ' + R(classicSigValue) + ' (' + pct + '%)'
        }
        if (bPayCond === 'prazo') {
          if (bPrazoType === 'data' && bPrazoDue) return 'Até ' + bPrazoDue
          if (bPrazoDias > 0) return bPrazoDias + ' dias'
          return 'A prazo'
        }
        return base || bPayCond
      })()}</span>
    </div>
    ${(bPayCond === 'prazo' && bPrazoType !== 'data' && bPrazoDue) ? `
    <div class="crow">
      <span class="ck">Vencimento</span>
      <span class="cv">${bPrazoDue}</span>
    </div>` : ''}
    ${bSig > 0 ? (() => {
      const pct = Math.round(sigPctRaw*100*10)/10
      const remPct = Math.round((100-pct)*10)/10
      return `
    <div class="crow">
      <span class="ck">Entrada a pagar (${pct}%)</span>
      <span class="cv" style="font-weight:600;">${R(classicSigValue)}</span>
    </div>
    <div class="crow">
      <span class="ck">Saldo a pagar (${remPct}%)</span>
      <span class="cv" style="font-weight:600;">${R(classicRemValue)}</span>
    </div>`
    })() : ''}
  </div>` : ''}
  ${bPixKey ? `
  <div class="pix-box"${(bPay || bPayCond) ? ' style="margin-top:10px;"' : ''}>
    <div class="pix-info">
      <span class="pix-badge">PIX</span>
      <div class="pix-row"><span class="ck">Chave</span><span class="cv" style="font-weight:600;">${bPixKey}</span></div>
      ${bPixType ? `<div class="pix-row"><span class="ck">Tipo</span><span class="cv">${bPixType}</span></div>` : ''}
      ${bPixLbl  ? `<div class="pix-row"><span class="ck">Titular</span><span class="cv">${bPixLbl}</span></div>` : ''}
    </div>
    ${bPixQrCode ? `<img class="pix-qr" src="${bPixQrCode}" alt="QR Code Pix">` : ''}
  </div>` : ''}
  ${(bPayCondSnapshot && bPayCondSnapshot.card_enabled) ? `
  <div class="cblock" style="margin-top:10px;">
    <div class="crow">
      <span class="ck">Cartão de crédito</span>
      <span class="cv" style="font-weight:700;">${R(bPayCondSnapshot.card_total)}</span>
    </div>
    ${bPayCondSnapshot.installment_options.length > 0 ? `
    <div class="crow">
      <span class="ck">Parcelamento</span>
      <span class="cv">${bPayCondSnapshot.installment_options.map(o => `${o.count}x de ${R(o.installment_amount)}`).join(' · ')}</span>
    </div>` : ''}
    ${bPayCondSnapshot.pix_enabled ? `
    <div class="crow">
      <span class="ck">PIX à vista</span>
      <span class="cv" style="font-weight:700;color:#15803d;">${R(bPayCondSnapshot.pix_total)} <span style="font-weight:500;color:#4d7c0f;">(${bPayCondSnapshot.rates.pix_discount_percent}% de desconto)</span></span>
    </div>` : ''}
  </div>` : ''}
</div>` : ''}

<!-- ── ARTE ENVIADA PELO CLIENTE ── -->
${artBlockHTML}

<!-- ── OBSERVAÇÕES ── -->
${bNotes ? `
<div class="slbl">Observações</div>
<div class="obs-w">
  <div class="obs-box">
    <div class="obs-txt">${bNotes}</div>
  </div>
</div>` : ''}

<!-- ── FOOTER ── -->
<div class="footer">
  <div class="fl2">
    ${coName}
    ${coInst ? ` · @${coInst.replace('@','')}` : ''}
    ${coSite ? ` · ${coSite}` : ''}
    &nbsp;·&nbsp;
    Orçamento válido ${bValid ? 'até '+bValid : 'conforme condições acima'}
  </div>
  <div class="fr2">
    Gerado em ${new Date().toLocaleDateString('pt-BR')} &nbsp;·&nbsp; <b>Precy+</b>
  </div>
</div>

</div><!-- .page -->
</body>
</html>`
}

/** Abre o HTML gerado numa nova janela/aba, pronta para imprimir/salvar como PDF. */
export function openBudgetPrintWindow(html: string): void {
  const win = window.open('', '_blank', 'width=980,height=760')
  if (win) { win.document.write(html); win.document.close(); win.focus() }
}
