'use client'
import Link from 'next/link'
import Image from 'next/image'
import { useRef, useState, useEffect } from 'react'
import { Ruler, PaintBucket, Scissors, Layers, Sparkles, ArrowRight } from 'lucide-react'

/**
 * Callout do Precy Montagem (/montagem) na landing — ele é um produto à
 * parte do Precy+ (ver app/montagem/**, lib/montagem/subscriberAccess.ts):
 * grátis incluído pra quem tem o plano Pro, avulso por R$ 27,00/ano pra
 * quem não tem (Basic, Essencial ou nem assina o Precy+). Preço e regra
 * espelham o que já está em produção em /montagem e /montagem/comprar —
 * nunca prometer aqui algo diferente do que o produto realmente faz.
 */
function useVisible(threshold = 0.1) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const obs = new IntersectionObserver(([e]) => { if (e.isIntersecting) setVisible(true) }, { threshold })
    if (ref.current) obs.observe(ref.current)
    return () => obs.disconnect()
  }, [])
  return { ref, visible }
}

const FEATURES = [
  { icon: Ruler, text: 'Encaixe exato em folha ou bobina, sem chute' },
  { icon: PaintBucket, text: 'Borda e sangria com um clique' },
  { icon: Scissors, text: 'Linha de corte vetorizada pra CorelDRAW/SignCut' },
  { icon: Layers, text: 'Exporta em PDF ou PNG, pronto pra imprimir' },
]

const STEPS = [
  { img: '/montagem/step-1-ajustes.png', label: 'Ajuste as medidas', desc: 'Defina largura, altura e remova o fundo da arte automaticamente.' },
  { img: '/montagem/step-2-visualizacao.png', label: 'Visualize o encaixe', desc: 'Veja quantas peças cabem na folha ou bobina, lado a lado.' },
  { img: '/montagem/step-3-exportar.png', label: 'Exporte pronto', desc: 'Borda, linha de corte e exportação em PDF ou PNG de uma vez.' },
]

export function MontagemCalloutSection() {
  const { ref, visible } = useVisible()

  return (
    <section ref={ref} className="py-24 px-4 sm:px-6" style={{ background: '#FAF7F4' }}>
      <div className="max-w-6xl mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
          {/* ── Texto ── */}
          <div
            style={{
              opacity: visible ? 1 : 0,
              transform: visible ? 'translateY(0)' : 'translateY(24px)',
              transition: 'all 0.6s ease',
            }}
          >
            <span className="inline-flex items-center gap-2 text-xs font-semibold px-4 py-2 rounded-full mb-5"
              style={{ background: 'rgba(139,108,79,0.1)', color: '#8B6C4F' }}>
              🧩 Produto à parte do Precy+
            </span>
            <h2 className="text-3xl sm:text-4xl font-bold mb-4" style={{ color: '#2C2018' }}>
              Precy Montagem — monte suas artes pra imprimir sem desperdício
            </h2>
            <p className="mb-6 leading-relaxed" style={{ color: '#7A6855' }}>
              Monte e aproveite etiquetas, adesivos e outras artes gráficas em folhas (A4, A3, A5
              ou personalizada) ou bobinas, com cálculo exato de encaixe. Tudo processado no seu
              navegador — nenhuma arte é enviada ou guardada em servidor.
            </p>

            <ul className="space-y-3 mb-7">
              {FEATURES.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-start gap-2.5 text-sm">
                  <span className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5"
                    style={{ background: 'rgba(139,108,79,0.1)' }}>
                    <Icon size={14} style={{ color: '#8B6C4F' }} />
                  </span>
                  <span style={{ color: '#5A4A3B' }}>{text}</span>
                </li>
              ))}
            </ul>

            {/* Preço e regra de acesso */}
            <div className="rounded-2xl border p-5 mb-7" style={{ borderColor: 'rgba(139,108,79,0.25)', background: 'white' }}>
              <p className="text-sm font-bold flex items-center gap-1.5 mb-1.5" style={{ color: '#2C2018' }}>
                <Sparkles size={14} style={{ color: '#8B6C4F' }} /> Incluído de graça no plano Pro
              </p>
              <p className="text-xs leading-relaxed" style={{ color: '#7A6855' }}>
                Quem assina o <strong style={{ color: '#2C2018' }}>Pro</strong> usa o Precy Montagem sem pagar nada a mais — junto
                com o Catálogo Online, que é liberado pra todos os planos. Nos planos Basic e
                Essencial, ou sem assinar o Precy+, o acesso avulso custa{' '}
                <strong style={{ color: '#2C2018' }}>R$ 27,00 por 1 ano</strong>.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <Link href="/montagem"
                className="flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl font-semibold text-sm text-white transition-all group"
                style={{ background: 'linear-gradient(135deg, #8B6C4F, #B8956A)', boxShadow: '0 4px 20px rgba(139,108,79,0.3)' }}>
                Testar o Precy Montagem
                <ArrowRight size={15} className="group-hover:translate-x-0.5 transition-transform" />
              </Link>
              <Link href="/montagem/comprar"
                className="flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl font-semibold text-sm transition-all"
                style={{ border: '2px solid #8B6C4F', color: '#8B6C4F', background: 'transparent' }}>
                Comprar avulso — R$ 27/ano
              </Link>
            </div>
          </div>

          {/* ── Mockup com vídeo ── */}
          <div
            className="flex justify-center"
            style={{
              opacity: visible ? 1 : 0,
              transform: visible ? 'translateY(0)' : 'translateY(24px)',
              transition: 'all 0.6s ease 0.15s',
            }}
          >
            <div
              className="relative rounded-[2.5rem] p-3"
              style={{ background: '#2C2018', boxShadow: '0 30px 80px rgba(44,32,24,0.35)' }}
            >
              {/* Notch */}
              <div aria-hidden className="absolute top-3 left-1/2 -translate-x-1/2 w-24 h-5 rounded-full z-10"
                style={{ background: '#2C2018' }} />
              <div className="rounded-[2rem] overflow-hidden" style={{ width: 240, background: '#000' }}>
                <video
                  className="w-full h-auto block"
                  src="/montagem/demo.mp4"
                  poster="/montagem/demo-poster.jpg"
                  autoPlay
                  muted
                  loop
                  playsInline
                  preload="metadata"
                />
              </div>
            </div>
          </div>
        </div>

        {/* ── 3 passos (screenshots reais do produto) ── */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mt-16">
          {STEPS.map((step, i) => (
            <div key={step.label}
              className="text-center"
              style={{
                opacity: visible ? 1 : 0,
                transform: visible ? 'translateY(0)' : 'translateY(20px)',
                transition: `all 0.6s ease ${0.2 + i * 0.1}s`,
              }}
            >
              <div className="mx-auto mb-4 rounded-2xl overflow-hidden border"
                style={{ borderColor: '#EDE8E2', maxWidth: 180, boxShadow: '0 8px 30px rgba(139,108,79,0.1)' }}>
                <Image src={step.img} alt={step.label} width={540} height={1201} className="w-full h-auto block" />
              </div>
              <p className="text-sm font-semibold mb-1" style={{ color: '#2C2018' }}>
                {i + 1}. {step.label}
              </p>
              <p className="text-xs max-w-[220px] mx-auto leading-relaxed" style={{ color: '#7A6855' }}>
                {step.desc}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
