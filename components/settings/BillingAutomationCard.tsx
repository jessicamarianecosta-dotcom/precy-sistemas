'use client'

import { useEffect, useState } from 'react'
import { Loader2, CheckCircle, MessageCircle, Landmark, AlertCircle } from 'lucide-react'
import { useToast } from '@/components/ui/Toaster'

/**
 * Parte 3 — "Cobrança e baixa automática": campos de configuração da API
 * oficial do WhatsApp e do Open Finance (Pluggy), hoje DESLIGADOS por
 * padrão. Enquanto os toggles abaixo estiverem desligados, nada muda no
 * fluxo atual (link da cobrança + "Enviar pelo WhatsApp" manual +
 * "Registrar Recebimento" manual). Ligar aqui é o único passo necessário
 * depois que as credenciais forem obtidas — nenhum outro lugar do sistema
 * precisa mudar.
 */

interface Settings {
  whatsapp_enabled: boolean
  whatsapp_phone_number_id: string | null
  whatsapp_waba_id: string | null
  whatsapp_template_name: string | null
  whatsapp_access_token_configured: boolean
  openfinance_enabled: boolean
  openfinance_account_id: string | null
  openfinance_account_label: string | null
  openfinance_item_id: string | null
  openfinance_client_id_configured: boolean
  openfinance_client_secret_configured: boolean
  openfinance_webhook_secret_configured: boolean
}

const EMPTY: Settings = {
  whatsapp_enabled: false, whatsapp_phone_number_id: '', whatsapp_waba_id: '', whatsapp_template_name: 'cobranca_padrao',
  whatsapp_access_token_configured: false,
  openfinance_enabled: false, openfinance_account_id: '', openfinance_account_label: '', openfinance_item_id: '',
  openfinance_client_id_configured: false, openfinance_client_secret_configured: false, openfinance_webhook_secret_configured: false,
}

export function BillingAutomationCard() {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<'whatsapp' | 'openfinance' | null>(null)
  const [settings, setSettings] = useState<Settings>(EMPTY)
  const [waToken, setWaToken] = useState('')
  const [ofClientId, setOfClientId] = useState('')
  const [ofClientSecret, setOfClientSecret] = useState('')
  const [ofWebhookSecret, setOfWebhookSecret] = useState('')

  useEffect(() => {
    fetch('/api/configuracoes/cobranca-automacao')
      .then(r => r.json())
      .then(json => { if (json.settings) setSettings({ ...EMPTY, ...json.settings }) })
      .finally(() => setLoading(false))
  }, [])

  async function save(which: 'whatsapp' | 'openfinance', patch: Record<string, any>) {
    setSaving(which)
    try {
      const res = await fetch('/api/configuracoes/cobranca-automacao', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Erro ao salvar')
      setSettings({ ...EMPTY, ...json.settings })
      if (which === 'whatsapp') setWaToken('')
      if (which === 'openfinance') { setOfClientId(''); setOfClientSecret(''); setOfWebhookSecret('') }
      toast('success', 'Configuração salva.')
    } catch (err: any) {
      toast('error', err.message)
    } finally {
      setSaving(null)
    }
  }

  if (loading) {
    return <div className="card flex items-center justify-center py-10"><Loader2 size={18} className="animate-spin text-text-muted" /></div>
  }

  return (
    <div className="space-y-5">
      {/* ── WhatsApp API (oficial/coexistência) ── */}
      <div className="card">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-green-100 dark:bg-green-900/20 flex items-center justify-center flex-shrink-0">
              <MessageCircle size={16} className="text-green-600 dark:text-green-400" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Envio automático da cobrança (WhatsApp API)</h3>
              <p className="text-xs text-text-muted dark:text-stone-500">Opcional — hoje o envio é manual (link + "Enviar pelo WhatsApp")</p>
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer flex-shrink-0">
            <span className="text-[11px] font-medium text-text-secondary dark:text-stone-400">{settings.whatsapp_enabled ? 'Ligado' : 'Desligado'}</span>
            <input
              type="checkbox"
              className="sr-only peer"
              checked={settings.whatsapp_enabled}
              onChange={e => setSettings(s => ({ ...s, whatsapp_enabled: e.target.checked }))}
            />
            <span className="w-9 h-5 rounded-full bg-stone-300 dark:bg-stone-700 peer-checked:bg-primary relative transition-colors">
              <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${settings.whatsapp_enabled ? 'translate-x-4' : ''}`} />
            </span>
          </label>
        </div>

        <div className={`space-y-3 ${settings.whatsapp_enabled ? '' : 'opacity-50'}`}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">Phone number ID (Meta)</label>
              <input className="input mt-1" disabled={!settings.whatsapp_enabled} value={settings.whatsapp_phone_number_id ?? ''}
                onChange={e => setSettings(s => ({ ...s, whatsapp_phone_number_id: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">WABA ID</label>
              <input className="input mt-1" disabled={!settings.whatsapp_enabled} value={settings.whatsapp_waba_id ?? ''}
                onChange={e => setSettings(s => ({ ...s, whatsapp_waba_id: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">Template aprovado</label>
              <input className="input mt-1" disabled={!settings.whatsapp_enabled} value={settings.whatsapp_template_name ?? ''}
                onChange={e => setSettings(s => ({ ...s, whatsapp_template_name: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">
                Access token {settings.whatsapp_access_token_configured ? <span className="text-green-600 dark:text-green-400">(configurado)</span> : <span className="text-text-muted">(não configurado)</span>}
              </label>
              <input type="password" className="input mt-1" placeholder="Cole aqui para substituir" disabled={!settings.whatsapp_enabled}
                value={waToken} onChange={e => setWaToken(e.target.value)} />
            </div>
          </div>
          <button type="button" disabled={saving === 'whatsapp'}
            onClick={() => save('whatsapp', {
              whatsapp_enabled: settings.whatsapp_enabled,
              whatsapp_phone_number_id: settings.whatsapp_phone_number_id,
              whatsapp_waba_id: settings.whatsapp_waba_id,
              whatsapp_template_name: settings.whatsapp_template_name,
              ...(waToken ? { whatsapp_access_token: waToken } : {}),
            })}
            className="btn-primary flex items-center gap-2">
            {saving === 'whatsapp' ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />} Salvar WhatsApp API
          </button>
        </div>
        <div className="mt-3 flex items-start gap-2 p-3 rounded-xl bg-info-light dark:bg-info/10 border border-info/20">
          <AlertCircle size={13} className="text-info flex-shrink-0 mt-0.5" />
          <p className="text-xs text-info-dark dark:text-info">
            Desligado: nada muda — a cobrança continua sendo enviada manualmente, com 1 toque, pelo link do WhatsApp.
            Ligado: ao gerar uma cobrança (pelo painel ou pela Lumi), a mensagem padrão é enviada sozinha pro telefone da cliente.
          </p>
        </div>
      </div>

      {/* ── Open Finance / baixa automática ── */}
      <div className="card">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Landmark size={16} className="text-primary" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Baixa automática de Pix (Open Finance)</h3>
              <p className="text-xs text-text-muted dark:text-stone-500">Opcional — hoje você registra o recebimento manualmente</p>
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer flex-shrink-0">
            <span className="text-[11px] font-medium text-text-secondary dark:text-stone-400">{settings.openfinance_enabled ? 'Ligado' : 'Desligado'}</span>
            <input
              type="checkbox"
              className="sr-only peer"
              checked={settings.openfinance_enabled}
              onChange={e => setSettings(s => ({ ...s, openfinance_enabled: e.target.checked }))}
            />
            <span className="w-9 h-5 rounded-full bg-stone-300 dark:bg-stone-700 peer-checked:bg-primary relative transition-colors">
              <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${settings.openfinance_enabled ? 'translate-x-4' : ''}`} />
            </span>
          </label>
        </div>

        <div className={`space-y-3 ${settings.openfinance_enabled ? '' : 'opacity-50'}`}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">Conta recebedora (ex.: C6 Empresas — mesma do Pix da chave CNPJ)</label>
              <input className="input mt-1" disabled={!settings.openfinance_enabled} value={settings.openfinance_account_label ?? ''}
                placeholder="Ex: C6 Bank — Empresas · conta 1234-5"
                onChange={e => setSettings(s => ({ ...s, openfinance_account_label: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">Account ID (Pluggy)</label>
              <input className="input mt-1" disabled={!settings.openfinance_enabled} value={settings.openfinance_account_id ?? ''}
                onChange={e => setSettings(s => ({ ...s, openfinance_account_id: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">Item ID (Pluggy)</label>
              <input className="input mt-1" disabled={!settings.openfinance_enabled} value={settings.openfinance_item_id ?? ''}
                onChange={e => setSettings(s => ({ ...s, openfinance_item_id: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">
                Client ID {settings.openfinance_client_id_configured ? <span className="text-green-600 dark:text-green-400">(configurado)</span> : <span className="text-text-muted">(não configurado)</span>}
              </label>
              <input type="password" className="input mt-1" placeholder="Cole aqui para substituir" disabled={!settings.openfinance_enabled}
                value={ofClientId} onChange={e => setOfClientId(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">
                Client secret {settings.openfinance_client_secret_configured ? <span className="text-green-600 dark:text-green-400">(configurado)</span> : <span className="text-text-muted">(não configurado)</span>}
              </label>
              <input type="password" className="input mt-1" placeholder="Cole aqui para substituir" disabled={!settings.openfinance_enabled}
                value={ofClientSecret} onChange={e => setOfClientSecret(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-secondary dark:text-stone-400">
                Webhook secret {settings.openfinance_webhook_secret_configured ? <span className="text-green-600 dark:text-green-400">(configurado)</span> : <span className="text-text-muted">(não configurado)</span>}
              </label>
              <input type="password" className="input mt-1" placeholder="Cole aqui para substituir" disabled={!settings.openfinance_enabled}
                value={ofWebhookSecret} onChange={e => setOfWebhookSecret(e.target.value)} />
            </div>
          </div>
          <button type="button" disabled={saving === 'openfinance'}
            onClick={() => save('openfinance', {
              openfinance_enabled: settings.openfinance_enabled,
              openfinance_account_id: settings.openfinance_account_id,
              openfinance_account_label: settings.openfinance_account_label,
              openfinance_item_id: settings.openfinance_item_id,
              ...(ofClientId ? { openfinance_client_id: ofClientId } : {}),
              ...(ofClientSecret ? { openfinance_client_secret: ofClientSecret } : {}),
              ...(ofWebhookSecret ? { openfinance_webhook_secret: ofWebhookSecret } : {}),
            })}
            className="btn-primary flex items-center gap-2">
            {saving === 'openfinance' ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />} Salvar Open Finance
          </button>
        </div>
        <div className="mt-3 flex items-start gap-2 p-3 rounded-xl bg-info-light dark:bg-info/10 border border-info/20">
          <AlertCircle size={13} className="text-info flex-shrink-0 mt-0.5" />
          <p className="text-xs text-info-dark dark:text-info">
            Desligado: nada muda — você continua clicando em "Registrar Recebimento".
            Ligado: um Pix recebido na conta acima só dá baixa sozinho quando casar com segurança (mesmo valor + pagador compatível com a cliente,
            a partir da data da cobrança). Caso contrário, cai na fila "Pagamentos não identificados" pra você resolver com 1 toque — nunca baixa por chute.
          </p>
        </div>
      </div>
    </div>
  )
}
