'use client'

import { useRouter } from 'next/navigation'
import { Header } from '@/components/layout/Header'
import { BudgetFormPage } from '@/components/orcamentos/BudgetFormPage'

export default function NovoOrcamentoPage() {
  const router = useRouter()

  return (
    <div className="page-enter">
      <Header title="Novo Orçamento" subtitle="Preencha todas as informações em uma única página" />
      <div className="p-3 sm:p-5 lg:p-6">
        <BudgetFormPage
          onSaved={(id) => router.push(`/orcamentos/${id}`)}
          onCancel={() => router.push('/orcamentos')}
        />
      </div>
    </div>
  )
}
