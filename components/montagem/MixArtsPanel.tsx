'use client'

import { useState } from 'react'
import { Layers, Plus, Trash2, Loader2 } from 'lucide-react'
import { useMontagemStore } from '@/lib/montagem/store'
import { NumberInput } from '@/components/ui/NumberInput'
import { QualityBadge } from '@/components/montagem/QualityBadge'

/**
 * Painel para misturar mais de uma arte diferente na mesma folha/bobina
 * (ver `extraArts` na store). A arte principal, ainda editada nos painéis
 * acima, é sempre a que preenche o espaço que sobrar na folha; cada arte
 * adicionada aqui é congelada com a quantidade exata pedida.
 */
export function MixArtsPanel() {
  const art = useMontagemStore((s) => s.art)
  const mode = useMontagemStore((s) => s.mode)
  const extraArts = useMontagemStore((s) => s.extraArts)
  const addCurrentArtToMix = useMontagemStore((s) => s.addCurrentArtToMix)
  const removeFromMix = useMontagemStore((s) => s.removeFromMix)
  const updateMixQty = useMontagemStore((s) => s.updateMixQty)
  const loading = useMontagemStore((s) => s.loading)
  const [addQty, setAddQty] = useState(10)

  if (mode === 'unidade') return null

  async function handleAdd() {
    if (addQty > 0) await addCurrentArtToMix(Math.round(addQty))
  }

  return (
    <div className="card rounded-2xl p-4 space-y-3">
      <p className="flex items-center gap-2 font-semibold text-sm text-text-primary dark:text-stone-100">
        <Layers size={16} className="text-primary" />
        Misturar artes na mesma {mode === 'bobina' ? 'bobina' : 'folha'}
      </p>
      <p className="text-[11px] text-text-muted">
        Adicione a arte atual (do jeito que está agora, com a borda já aplicada se houver) com uma quantidade fixa. A arte principal, lá em cima, continua sendo editada normalmente e preenche sozinha o espaço que sobrar — cada arte mantém sua própria linha de corte e seu próprio arquivo de impressão na exportação.
      </p>

      {art && (
        <div className="flex items-center gap-2">
          <NumberInput className="input w-20" value={addQty} onChange={setAddQty} />
          <span className="text-xs text-text-muted">cópias desta arte</span>
          <button
            onClick={handleAdd}
            disabled={loading || addQty <= 0}
            className="ml-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-primary text-primary hover:bg-primary-50 dark:hover:bg-primary/10 disabled:opacity-50"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
            Adicionar à mistura
          </button>
        </div>
      )}

      {extraArts.length > 0 && (
        <div className="space-y-2 pt-1 border-t border-border dark:border-border-dark">
          {extraArts.map((e) => (
            <div key={e.id} className="flex items-center gap-2 rounded-lg border border-border dark:border-border-dark p-2">
              <img src={e.art.dataUrl} alt={e.art.name} className="w-10 h-10 object-contain rounded bg-stone-100 dark:bg-stone-900 flex-shrink-0" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-medium truncate text-text-primary dark:text-stone-100">{e.art.name}</p>
                <QualityBadge widthPx={e.art.widthPx} heightPx={e.art.heightPx} widthMm={e.art.widthMm} heightMm={e.art.heightMm} />
              </div>
              <NumberInput
                className="input w-16 flex-shrink-0"
                value={e.qty}
                onChange={(qty) => updateMixQty(e.id, qty)}
              />
              <button
                onClick={() => removeFromMix(e.id)}
                className="p-1.5 rounded-lg text-error hover:bg-red-50 dark:hover:bg-red-900/20 flex-shrink-0"
                title="Remover da mistura"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
