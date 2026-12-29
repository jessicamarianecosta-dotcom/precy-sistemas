'use client'

import { useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Header } from '@/components/layout/Header'
import { BudgetFormPage } from '@/components/orcamentos/BudgetFormPage'
import { BudgetView } from '@/components/orcamentos/BudgetView'

export default function OrcamentoDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const budgetId = params.id
  const [editing, setEditing] = useState(false)

  return (
    <div className="page-enter">
      <Header
        title={editing ? 'Editar Orçamento' : 'Orçamento'}
        subtitle={editing ? 'Altere o que for necessário e salve' : 'Visualize todos os dados do orçamento'}
      />
      <div className="p-3 sm:p-5 lg:p-6">
        {editing ? (
          <BudgetFormPage
            budgetId={budgetId}
            onSaved={() => setEditing(false)}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <BudgetView budgetId={budgetId} onEdit={() => setEditing(true)} />
        )}
      </div>
    </div>
  )
}
