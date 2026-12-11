/**
 * Compara old_value/new_value de um evento de auditoria (public.activity_log)
 * e devolve só os campos que de fato mudaram — usado pela tela de Histórico
 * (ver components/equipe/HistoricoTab.tsx) para mostrar "Anterior → Novo".
 */
export interface FieldDiff {
  field: string
  before: any
  after: any
}

const DIFF_IGNORE_FIELDS = new Set(['updated_at', 'updated_by', 'created_at', 'id', 'company_id'])

export function diffFields(
  oldValue: Record<string, any> | null,
  newValue: Record<string, any> | null
): FieldDiff[] {
  if (!oldValue || !newValue) return []
  const keys = new Set([...Object.keys(oldValue), ...Object.keys(newValue)])
  const diffs: FieldDiff[] = []
  for (const key of keys) {
    if (DIFF_IGNORE_FIELDS.has(key)) continue
    if (JSON.stringify(oldValue[key]) !== JSON.stringify(newValue[key])) {
      diffs.push({ field: key, before: oldValue[key], after: newValue[key] })
    }
  }
  return diffs
}
