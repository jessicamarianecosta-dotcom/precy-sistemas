'use client'

/**
 * Mostra a chave de acesso da NF-e (os 44 dígitos que a SEFAZ usa pra
 * identificar a nota) de um jeito que não "quebra" visualmente — o valor
 * em si está sempre certo (vem direto da resposta do Bling, nunca
 * manipulado), o problema é só de exibição: um <span> comum sem
 * font-mono/whitespace-nowrap deixa o navegador cortar a string num ponto
 * qualquer, o que parece um número corrompido numa olhada rápida. Com
 * fonte monoespaçada + rolagem horizontal própria a chave sempre aparece
 * inteira numa linha, e o botão de copiar evita digitar os 44 dígitos à
 * mão.
 */

import { useState } from 'react'
import { Copy, Check } from 'lucide-react'

export function ChaveAcesso({ value }: { value: string }) {
  const [copiado, setCopiado] = useState(false)

  async function copiar() {
    try {
      await navigator.clipboard.writeText(value)
      setCopiado(true)
      setTimeout(() => setCopiado(false), 1500)
    } catch {
      // Clipboard pode falhar (permissão/contexto não-seguro) — sem efeito colateral grave, só não copia.
    }
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-text-muted min-w-0">
      <span className="flex-shrink-0">Chave:</span>
      <span className="font-mono whitespace-nowrap overflow-x-auto max-w-[220px] sm:max-w-xs" title={value}>
        {value}
      </span>
      <button
        type="button"
        onClick={copiar}
        title="Copiar chave"
        className="p-0.5 rounded text-text-muted hover:text-primary flex-shrink-0"
      >
        {copiado ? <Check size={12} className="text-success-dark" /> : <Copy size={12} />}
      </button>
    </span>
  )
}
