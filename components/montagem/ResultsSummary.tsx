'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, RotateCw } from 'lucide-react'
import { useMontagemStore, useMontagemComparison } from '@/lib/montagem/store'
import { suggestRollWidthReduction } from '@/lib/montagem/packing'
import { formatArea, formatBobinaLengthCmM, formatBrNumber, formatMm, formatPercent } from '@/lib/montagem/units'
import type { Rotation } from '@/lib/montagem/types'

export function ResultsSummary() {
  const comparison = useMontagemComparison()
  const mode = useMontagemStore((s) => s.mode)
  const folha = useMontagemStore((s) => s.folha)
  const bobina = useMontagemStore((s) => s.bobina)
  const art = useMontagemStore((s) => s.art)
  const rotation = useMontagemStore((s) => s.rotation)
  const setRotation = useMontagemStore((s) => s.setRotation)
  const setAutoRotateNotice = useMontagemStore((s) => s.setAutoRotateNotice)
  const applySuggestedArtSize = useMontagemStore((s) => s.applySuggestedArtSize)
  const autoRotateNotice = useMontagemStore((s) => s.autoRotateNotice)
  const loading = useMontagemStore((s) => s.loading)

  // Encaixe automático (modo bobina): se a arte não cabe na largura útil na
  // rotação atual mas caberia girando, gira sozinha (sempre "à vista": avisa
  // o que fez e atualiza o campo Rotação) em vez de só travar com erro. Só
  // bobina — folha e peça única já têm sua própria sugestão manual de giro.
  const rollDoesNotFitButRotatedDoes = mode === 'bobina' && comparison != null && !comparison.normal.fits && comparison.rotated.fits
  useEffect(() => {
    if (!rollDoesNotFitButRotatedDoes || loading) return
    const next = ((rotation + 90) % 360) as Rotation
    setRotation(next).then(() => setAutoRotateNotice(`Arte girada automaticamente para ${next}° para caber na bobina.`))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rollDoesNotFitButRotatedDoes, loading])

  // Sugestão de redução (modo bobina): só quando nem girando a arte cabe —
  // a rotação automática acima sempre tem prioridade sobre reduzir o tamanho.
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const neitherOrientationFits = mode === 'bobina' && comparison != null && !comparison.normal.fits && !comparison.rotated.fits
  const reduction = neitherOrientationFits && art && comparison
    ? suggestRollWidthReduction(comparison.normal.usableWidthMm, art.widthMm, art.heightMm)
    : null
  const reductionKey = reduction ? `${reduction.widthMm.toFixed(2)}x${reduction.heightMm.toFixed(2)}` : null
  const showReductionSuggestion = reduction != null && reductionKey !== dismissedKey

  function applyReduction() {
    if (!reduction) return
    applySuggestedArtSize(reduction.widthMm, reduction.heightMm)
    setDismissedKey(null)
  }

  if (!comparison) {
    return (
      <div className="card rounded-2xl p-5 text-center text-sm text-text-secondary dark:text-stone-400">
        Importe um arquivo para calcular o aproveitamento.
      </div>
    )
  }

  const { best, normal, rotated } = comparison
  const isBobinaQtyMode = mode === 'bobina' && bobina.desiredQty != null
  // No modo "quantidade desejada" da bobina a escolha de orientação já é
  // automática (a que precisa de menos linhas/comprimento) — mostrar os dois
  // totais lado a lado só confunde, porque nenhum dos dois é "a quantidade
  // pedida", e sim o total arredondado pra completar a última linha. No modo
  // "peça única" não há grade pra reaproveitar girando.
  const showRotateSuggestion = mode !== 'unidade' && !isBobinaQtyMode && rotated.total > normal.total && rotated.fits && !rollDoesNotFitButRotatedDoes

  function rotateAndRecalculate() {
    const next = ((rotation + 90) % 360) as Rotation
    setRotation(next)
  }

  const desiredQty = mode === 'folha' ? folha.desiredQty : null
  const sheetsNeeded = desiredQty && best.fits && best.total > 0 ? Math.ceil(desiredQty / best.total) : null

  return (
    <div className="card rounded-2xl p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-text-primary dark:text-stone-100">{mode === 'unidade' ? 'Peça única' : 'Aproveitamento'}</h3>
        {best.fits ? (
          <span className="flex items-center gap-1 text-xs font-semibold text-success"><CheckCircle2 size={14} /> Encaixa</span>
        ) : (
          <span className="flex items-center gap-1 text-xs font-semibold text-error"><AlertTriangle size={14} /> Não encaixa</span>
        )}
      </div>

      {mode === 'bobina' && autoRotateNotice && (
        <p className="flex items-center gap-1.5 text-sm text-primary bg-primary-50 dark:bg-primary/10 rounded-lg px-3 py-2">
          <Info size={14} className="flex-shrink-0" /> {autoRotateNotice}
        </p>
      )}

      {!best.fits && showReductionSuggestion && reduction && (
        <div className="space-y-2 rounded-lg border border-primary/40 bg-primary-50 dark:bg-primary/10 px-3 py-2.5">
          <p className="text-sm text-text-primary dark:text-stone-100">
            Não cabe nem girando. Reduzir para {formatMm(reduction.widthMm, 'cm')} × {formatMm(reduction.heightMm, 'cm')}?
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={applyReduction}
              disabled={loading}
              className="flex-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              Aplicar redução
            </button>
            <button
              onClick={() => reductionKey && setDismissedKey(reductionKey)}
              className="text-xs font-medium text-text-secondary dark:text-stone-400 hover:text-text-primary dark:hover:text-stone-100"
            >
              Recusar
            </button>
          </div>
        </div>
      )}

      {!best.fits && !showReductionSuggestion && best.reason && (
        <p className="text-sm text-error bg-error-light rounded-lg px-3 py-2">{best.reason}</p>
      )}

      {best.fits && mode === 'unidade' && art && (
        <div className="grid grid-cols-2 gap-3 text-sm">
          <Metric label="Largura" value={formatMm(art.widthMm, 'mm')} big />
          <Metric label="Altura" value={formatMm(art.heightMm, 'mm')} big />
        </div>
      )}

      {best.fits && mode !== 'unidade' && (
        <>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <Metric label="Colunas" value={String(best.cols)} />
            <Metric label="Linhas" value={String(best.rows)} />
            <Metric label={isBobinaQtyMode ? 'Total produzido (linha completa)' : 'Total de peças'} value={String(best.total)} big />
            <Metric label="Aproveitamento" value={formatPercent(best.utilizationPct)} big />
            <Metric label="Área usada" value={formatArea(best.usedAreaMm2)} />
            <Metric label="Área desperdiçada" value={formatArea(best.wasteAreaMm2)} />
          </div>

          {best.lengthNeededMm != null && (
            <div className="space-y-1.5">
              <Metric label="Comprimento de bobina necessário" value={formatBobinaLengthCmM(best.lengthNeededMm)} />
              <p className="text-xs text-text-secondary dark:text-stone-400">
                Para produzir {formatBrNumber(isBobinaQtyMode && bobina.desiredQty != null ? bobina.desiredQty : best.total, 0)} unidades, serão usados aproximadamente{' '}
                {formatBobinaLengthCmM(best.lengthNeededMm).split(' · ')[1]} de bobina com {formatMm(bobina.rollWidthMm, 'cm')} de largura.
              </p>
              <p className="text-xs text-text-secondary dark:text-stone-400">
                Área usada é a soma da área das peças produzidas; comprimento da bobina é a extensão da bobina necessária para acomodá-las. São medidas diferentes.
              </p>
            </div>
          )}
          {sheetsNeeded != null && (
            <Metric label={`Folhas necessárias para ${desiredQty} unidades`} value={String(sheetsNeeded)} />
          )}

          {showRotateSuggestion && (
            <div className="border-t border-border dark:border-border-dark pt-3">
              <button
                onClick={rotateAndRecalculate}
                disabled={loading}
                className="w-full flex items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary-50 dark:bg-primary/10 px-3 py-2.5 text-left hover:border-primary transition-colors disabled:opacity-50"
              >
                <span className="text-xs text-text-primary dark:text-stone-100">
                  Girando a arte 90°, você aproveitaria <strong>{rotated.total}</strong> peças em vez de {normal.total}.
                </span>
                <span className="flex items-center gap-1 text-xs font-semibold text-primary flex-shrink-0">
                  <RotateCw size={14} /> Girar
                </span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Metric({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div>
      <div className="text-xs text-text-secondary dark:text-stone-400">{label}</div>
      <div className={big ? 'text-xl font-bold text-primary' : 'text-sm font-semibold text-text-primary dark:text-stone-100'}>{value}</div>
    </div>
  )
}
