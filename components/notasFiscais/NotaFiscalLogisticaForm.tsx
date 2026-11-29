'use client'

/**
 * Seção "Transportador/Volumes" + "Intermediador" da nota avulsa —
 * confirmado em `ICreateBody.transporte`/`ICreateBody.intermediador` da
 * SDK de referência da API v3 do Bling (ver fieldMapping.ts para a
 * citação completa). Opcional e recolhida por padrão — a maioria das
 * notas da Precy+ não usa transportadora própria nem venda via
 * marketplace.
 */

import { useState } from 'react'
import { ChevronDown, ChevronUp, Info } from 'lucide-react'

export interface NfeLogisticaState {
  fretePorConta: string
  frete: string
  veiculoPlaca: string
  veiculoUf: string
  veiculoMarca: string
  transportadorNome: string
  transportadorDocumento: string
  transportadorIe: string
  transportadorEndereco: string
  transportadorMunicipio: string
  transportadorUf: string
  volumeQuantidade: string
  volumeEspecie: string
  volumeNumero: string
  volumePesoBruto: string
  volumePesoLiquido: string
  temIntermediador: boolean
  intermediadorCnpj: string
  intermediadorNomeUsuario: string
}

export function criarLogisticaPadrao(): NfeLogisticaState {
  return {
    fretePorConta: '',
    frete: '',
    veiculoPlaca: '',
    veiculoUf: '',
    veiculoMarca: '',
    transportadorNome: '',
    transportadorDocumento: '',
    transportadorIe: '',
    transportadorEndereco: '',
    transportadorMunicipio: '',
    transportadorUf: '',
    volumeQuantidade: '',
    volumeEspecie: '',
    volumeNumero: '',
    volumePesoBruto: '',
    volumePesoLiquido: '',
    temIntermediador: false,
    intermediadorCnpj: '',
    intermediadorNomeUsuario: '',
  }
}

const ESPECIES = [
  { value: 1, label: 'Outro(s)' },
  { value: 2, label: 'Volume(s)' },
  { value: 3, label: 'Unidade(s)' },
  { value: 4, label: 'Caixa(s)' },
  { value: 5, label: 'Pacote(s)' },
  { value: 6, label: 'Envelope(s)' },
  { value: 7, label: 'Pallet(s)' },
  { value: 8, label: 'Saco(s)' },
]

const FRETE_POR_CONTA = [
  { value: 0, label: '0 — Contratação do frete por conta do remetente (CIF)' },
  { value: 1, label: '1 — Contratação do frete por conta do destinatário (FOB)' },
  { value: 2, label: '2 — Contratação do frete por conta de terceiros' },
  { value: 3, label: '3 — Transporte próprio por conta do remetente' },
  { value: 4, label: '4 — Transporte próprio por conta do destinatário' },
  { value: 9, label: '9 — Sem ocorrência de transporte' },
]

/** Converte para o formato de `NfeExtraFields.transporte`/`.intermediador` (ver fieldMapping.ts). */
export function logisticaParaPayload(state: NfeLogisticaState) {
  const transporte: Record<string, unknown> = {}
  if (state.fretePorConta !== '') transporte.fretePorConta = Number(state.fretePorConta)
  if (state.frete) transporte.frete = Number(state.frete)
  if (state.veiculoPlaca || state.veiculoUf || state.veiculoMarca) {
    transporte.veiculo = {
      placa: state.veiculoPlaca || undefined,
      uf: state.veiculoUf || undefined,
      marca: state.veiculoMarca || undefined,
    }
  }
  if (state.transportadorNome.trim()) {
    transporte.transportador = {
      nome: state.transportadorNome.trim(),
      numeroDocumento: state.transportadorDocumento || undefined,
      ie: state.transportadorIe || undefined,
      endereco: (state.transportadorEndereco || state.transportadorMunicipio || state.transportadorUf)
        ? { endereco: state.transportadorEndereco || undefined, municipio: state.transportadorMunicipio || undefined, uf: state.transportadorUf || undefined }
        : undefined,
    }
  }
  if (state.volumeQuantidade || state.volumeEspecie || state.volumeNumero || state.volumePesoBruto || state.volumePesoLiquido) {
    transporte.volume = {
      quantidade: state.volumeQuantidade ? Number(state.volumeQuantidade) : undefined,
      especie: state.volumeEspecie ? Number(state.volumeEspecie) : undefined,
      numero: state.volumeNumero || undefined,
      pesoBruto: state.volumePesoBruto ? Number(state.volumePesoBruto) : undefined,
      pesoLiquido: state.volumePesoLiquido ? Number(state.volumePesoLiquido) : undefined,
    }
  }

  const result: { transporte?: typeof transporte; intermediador?: { cnpj: string; nomeUsuario: string } } = {}
  if (Object.keys(transporte).length > 0) result.transporte = transporte
  if (state.temIntermediador && state.intermediadorCnpj.trim() && state.intermediadorNomeUsuario.trim()) {
    result.intermediador = { cnpj: state.intermediadorCnpj.trim(), nomeUsuario: state.intermediadorNomeUsuario.trim() }
  }
  return result
}

export function NotaFiscalLogisticaForm({
  value,
  onChange,
}: {
  value: NfeLogisticaState
  onChange: (next: NfeLogisticaState) => void
}) {
  const [open, setOpen] = useState(false)

  function patch(p: Partial<NfeLogisticaState>) {
    onChange({ ...value, ...p })
  }

  return (
    <div className="card p-5 space-y-3">
      <button type="button" onClick={() => setOpen(v => !v)} className="w-full flex items-center justify-between gap-2">
        <div className="text-left">
          <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Transportador, volumes e intermediador</h3>
          <p className="text-[11px] text-text-muted mt-0.5">Opcional — só para quem usa transportadora própria ou vende via marketplace</p>
        </div>
        {open ? <ChevronUp size={16} className="text-text-muted flex-shrink-0" /> : <ChevronDown size={16} className="text-text-muted flex-shrink-0" />}
      </button>

      {open && (
        <div className="space-y-5 pt-1">
          <div>
            <h4 className="text-xs font-semibold text-text-primary dark:text-stone-200 mb-2">Transporte</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
              <div className="sm:col-span-2">
                <label className="text-xs text-text-muted mb-1 block">Frete por conta de</label>
                <select className="input w-full" value={value.fretePorConta} onChange={e => patch({ fretePorConta: e.target.value })}>
                  <option value="">Não informar</option>
                  {FRETE_POR_CONTA.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">Valor do frete (R$)</label>
                <input type="number" min={0} step="0.01" className="input w-full" value={value.frete} onChange={e => patch({ frete: e.target.value })} />
              </div>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-semibold text-text-primary dark:text-stone-200 mb-2">Transportadora</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
              <div className="sm:col-span-2">
                <label className="text-xs text-text-muted mb-1 block">Nome</label>
                <input type="text" className="input w-full" value={value.transportadorNome} onChange={e => patch({ transportadorNome: e.target.value })} />
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">CPF/CNPJ</label>
                <input type="text" className="input w-full" value={value.transportadorDocumento} onChange={e => patch({ transportadorDocumento: e.target.value })} />
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">Inscrição estadual</label>
                <input type="text" className="input w-full" value={value.transportadorIe} onChange={e => patch({ transportadorIe: e.target.value })} />
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs text-text-muted mb-1 block">Endereço</label>
                <input type="text" className="input w-full" value={value.transportadorEndereco} onChange={e => patch({ transportadorEndereco: e.target.value })} />
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">Município</label>
                <input type="text" className="input w-full" value={value.transportadorMunicipio} onChange={e => patch({ transportadorMunicipio: e.target.value })} />
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">UF</label>
                <input type="text" maxLength={2} className="input w-full uppercase" value={value.transportadorUf} onChange={e => patch({ transportadorUf: e.target.value.toUpperCase() })} />
              </div>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-semibold text-text-primary dark:text-stone-200 mb-2">Veículo</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl">
              <div>
                <label className="text-xs text-text-muted mb-1 block">Placa</label>
                <input type="text" className="input w-full uppercase" value={value.veiculoPlaca} onChange={e => patch({ veiculoPlaca: e.target.value.toUpperCase() })} />
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">UF</label>
                <input type="text" maxLength={2} className="input w-full uppercase" value={value.veiculoUf} onChange={e => patch({ veiculoUf: e.target.value.toUpperCase() })} />
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">Marca</label>
                <input type="text" className="input w-full" value={value.veiculoMarca} onChange={e => patch({ veiculoMarca: e.target.value })} />
              </div>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-semibold text-text-primary dark:text-stone-200 mb-2">Volumes</h4>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 max-w-3xl">
              <div>
                <label className="text-xs text-text-muted mb-1 block">Quantidade</label>
                <input type="number" min={0} step="1" className="input w-full" value={value.volumeQuantidade} onChange={e => patch({ volumeQuantidade: e.target.value })} />
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">Espécie</label>
                <select className="input w-full" value={value.volumeEspecie} onChange={e => patch({ volumeEspecie: e.target.value })}>
                  <option value="">—</option>
                  {ESPECIES.map(e => <option key={e.value} value={e.value}>{e.label}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">Numeração</label>
                <input type="text" className="input w-full" value={value.volumeNumero} onChange={e => patch({ volumeNumero: e.target.value })} />
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">Peso bruto (kg)</label>
                <input type="number" min={0} step="0.001" className="input w-full" value={value.volumePesoBruto} onChange={e => patch({ volumePesoBruto: e.target.value })} />
              </div>
              <div>
                <label className="text-xs text-text-muted mb-1 block">Peso líquido (kg)</label>
                <input type="number" min={0} step="0.001" className="input w-full" value={value.volumePesoLiquido} onChange={e => patch({ volumePesoLiquido: e.target.value })} />
              </div>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-semibold text-text-primary dark:text-stone-200 mb-2">Intermediador (venda via marketplace)</h4>
            <div className="grid grid-cols-2 gap-2 max-w-xs mb-3">
              <button
                type="button"
                onClick={() => patch({ temIntermediador: false })}
                className={`py-2 rounded-xl text-xs font-semibold border transition-colors ${!value.temIntermediador ? 'bg-primary text-white border-primary' : 'bg-transparent text-text-muted border-border dark:border-border-dark'}`}
              >
                Não
              </button>
              <button
                type="button"
                onClick={() => patch({ temIntermediador: true })}
                className={`py-2 rounded-xl text-xs font-semibold border transition-colors ${value.temIntermediador ? 'bg-primary text-white border-primary' : 'bg-transparent text-text-muted border-border dark:border-border-dark'}`}
              >
                Sim
              </button>
            </div>
            {value.temIntermediador && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl">
                <div>
                  <label className="text-xs text-text-muted mb-1 block">CNPJ do intermediador</label>
                  <input type="text" className="input w-full" value={value.intermediadorCnpj} onChange={e => patch({ intermediadorCnpj: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs text-text-muted mb-1 block">Nome de usuário no intermediador</label>
                  <input type="text" className="input w-full" value={value.intermediadorNomeUsuario} onChange={e => patch({ intermediadorNomeUsuario: e.target.value })} />
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border dark:border-border-dark p-3 flex items-start gap-2 bg-stone-50 dark:bg-white/5">
            <Info size={14} className="text-text-muted mt-0.5 flex-shrink-0" />
            <p className="text-[11px] text-text-muted">
              &ldquo;Pessoas autorizadas a acessar o XML&rdquo; e &ldquo;Retenções&rdquo; (ISS/INSS/IR/CSLL/PIS/COFINS) não aparecem aqui porque
              não existem no schema oficial de criação de NF-e da API do Bling — não são enviáveis via API, só pela tela
              web do Bling. Fica de fora para não simular uma função que a API não aceita de verdade.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
