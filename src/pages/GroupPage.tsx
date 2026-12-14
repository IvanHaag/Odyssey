import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AppHeader } from '../components/AppHeader'
import { useGroups } from '../lib/api'
import { useAuth } from '../lib/auth'
import {
  MembersApiError,
  useInvite,
  useMembers,
  useMyProfile,
  useRemoveMember,
  useRenameGroup,
  useUpdateDisplayName,
  type Member,
} from '../lib/members'

export function GroupPage() {
  const { t } = useTranslation()
  const { session } = useAuth()
  const groups = useGroups()
  const group = groups.data?.[0]
  const members = useMembers(group?.id)
  const me = members.data?.find((m) => m.user_id === session?.user.id)
  const isOwner = me?.role === 'owner'

  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 overflow-y-auto p-4">
        {groups.isSuccess && !group && <p className="text-sm text-slate-500">{t('group.none')}</p>}
        {group && (
          <>
            <GroupName key={group.name} groupId={group.id} name={group.name} canEdit={isOwner} />
            <MyNameLoader />
            <section className="space-y-2">
              <h2 className="font-medium">{t('group.members')}</h2>
              {members.isLoading && <p className="text-sm text-slate-500">{t('common.loading')}</p>}
              {members.error && <p className="text-sm text-red-600">{membersError(t, members.error)}</p>}
              <ul className="divide-y rounded-lg border bg-surface">
                {members.data?.map((m) => (
                  <MemberRow key={m.user_id} member={m} groupId={group.id} isMe={m.user_id === session?.user.id} canRemove={isOwner} />
                ))}
              </ul>
            </section>
            {isOwner && <InviteForm groupId={group.id} />}
            {members.isSuccess && !isOwner && <p className="text-sm text-slate-500">{t('group.onlyOwnerInvites')}</p>}
          </>
        )}
      </main>
    </div>
  )
}

function membersError(t: (k: string) => string, err: Error) {
  if (err instanceof MembersApiError) {
    if (err.code === 'invites_not_configured') return t('group.notConfigured')
    if (err.code === 'already_member') return t('group.alreadyMember')
    if (err.code === 'bad_email') return t('group.badEmail')
    if (err.code === 'invite_failed') return `${t('group.inviteFailed')} ${err.message}`
  }
  return err.message
}

function GroupName({ groupId, name, canEdit }: { groupId: string; name: string; canEdit: boolean }) {
  const { t } = useTranslation()
  const rename = useRenameGroup(groupId)
  const [value, setValue] = useState(name)

  if (!canEdit) return <h1 className="text-xl font-semibold">{name}</h1>
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim() && value.trim() !== name) rename.mutate(value.trim())
      }}
    >
      <label className="min-w-0 flex-1 text-sm">
        {t('trips.groupName')}
        <input value={value} maxLength={80} onChange={(e) => setValue(e.target.value)}
          className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-lg font-semibold" />
      </label>
      <button disabled={!value.trim() || value.trim() === name || rename.isPending}
        className="rounded bg-sky-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
        {t('group.save')}
      </button>
    </form>
  )
}

/** Remounts the form when the saved name changes, so the field starts from it. */
function MyNameLoader() {
  const { session } = useAuth()
  const profile = useMyProfile(session?.user.id)
  const current = profile.data?.display_name ?? ''
  return <MyName key={current} userId={session?.user.id} current={current} />
}

function MyName({ userId, current }: { userId: string | undefined; current: string }) {
  const { t } = useTranslation()
  const update = useUpdateDisplayName(userId)
  const [value, setValue] = useState(current)

  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) update.mutate(value.trim())
      }}
    >
      <label className="min-w-0 flex-1 text-sm">
        {t('group.yourName')}
        <input value={value} maxLength={80} onChange={(e) => setValue(e.target.value)}
          className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
      </label>
      <button disabled={!value.trim() || value.trim() === current || update.isPending}
        className="rounded border border-slate-300 px-3 py-2 text-sm disabled:opacity-50">
        {t('group.save')}
      </button>
    </form>
  )
}

function MemberRow({ member, groupId, isMe, canRemove }: { member: Member; groupId: string; isMe: boolean; canRemove: boolean }) {
  const { t } = useTranslation()
  const remove = useRemoveMember(groupId)
  const [confirming, setConfirming] = useState(false)

  return (
    <li className="flex items-center gap-3 px-3 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">
          {member.display_name ?? member.email}
          {isMe && <span className="ml-1 font-normal text-slate-500">({t('group.you')})</span>}
        </p>
        <p className="truncate text-xs text-slate-500">{member.email}</p>
      </div>
      {member.status === 'invited' && (
        <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{t('group.statusInvited')}</span>
      )}
      <span className="text-xs text-slate-500">{t(`group.role.${member.role}`)}</span>
      {canRemove && !isMe && member.role !== 'owner' && (
        confirming ? (
          <span className="flex gap-2">
            <button className="text-xs text-red-700 hover:underline" disabled={remove.isPending} onClick={() => remove.mutate(member.user_id)}>
              {t('group.confirmRemove')}
            </button>
            <button className="text-xs text-slate-600 hover:underline" onClick={() => setConfirming(false)}>{t('common.cancel')}</button>
          </span>
        ) : (
          <button className="text-xs text-slate-600 hover:underline" onClick={() => setConfirming(true)}>{t('group.remove')}</button>
        )
      )}
    </li>
  )
}

function InviteForm({ groupId }: { groupId: string }) {
  const { t } = useTranslation()
  const invite = useInvite(groupId)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSentTo(null)
    const result = await invite.mutateAsync({ email: email.trim(), display_name: name.trim() || undefined }).catch(() => null)
    if (!result) return
    setSentTo(result.invited ? t('group.inviteSent', { email: email.trim() }) : t('group.added', { email: email.trim() }))
    setEmail('')
    setName('')
  }

  return (
    <section className="space-y-2">
      <h2 className="font-medium">{t('group.invite')}</h2>
      <p className="text-sm text-slate-600">{t('group.inviteIntro')}</p>
      <form onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row">
        <input type="email" required placeholder={t('auth.email')} value={email} onChange={(e) => setEmail(e.target.value)}
          className="min-w-0 flex-1 rounded border border-slate-300 px-3 py-2 text-sm" />
        <input placeholder={t('group.nameOptional')} maxLength={80} value={name} onChange={(e) => setName(e.target.value)}
          className="min-w-0 flex-1 rounded border border-slate-300 px-3 py-2 text-sm" />
        <button disabled={!email.trim() || invite.isPending}
          className="rounded bg-sky-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
          {t('group.sendInvite')}
        </button>
      </form>
      {invite.error && <p className="text-sm text-red-600">{membersError(t, invite.error)}</p>}
      {sentTo && <p className="text-sm text-emerald-700">{sentTo}</p>}
      <p className="text-xs text-slate-500">{t('group.resendHint')}</p>
    </section>
  )
}
