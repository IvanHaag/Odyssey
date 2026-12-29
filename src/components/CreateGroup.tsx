import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateGroup } from '../lib/api'

export function CreateGroup({ intro, onCreated }: { intro: string; onCreated?: (id: string) => void }) {
  const { t } = useTranslation()
  const createGroup = useCreateGroup()
  const [name, setName] = useState('')

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!name.trim()) return
        createGroup.mutate(name.trim(), {
          onSuccess: (id) => {
            setName('')
            onCreated?.(id)
          },
        })
      }}
      className="space-y-2 rounded bg-amber-50 p-3 text-sm"
    >
      <p className="text-amber-900">{intro}</p>
      <div className="flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder={t('trips.groupPlaceholder')}
          aria-label={t('trips.groupName')}
          className="min-w-0 flex-1 rounded border border-slate-300 bg-surface px-3 py-1.5"
        />
        <button
          disabled={!name.trim() || createGroup.isPending}
          className="rounded bg-sky-700 px-3 py-1.5 font-medium text-white disabled:opacity-50"
        >
          {t('trips.createGroup')}
        </button>
      </div>
      {createGroup.error && <p className="text-red-600">{createGroup.error.message}</p>}
    </form>
  )
}
