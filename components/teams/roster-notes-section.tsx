'use client'

import { useState, useTransition, useRef, useEffect } from 'react'
import { addRosterNote, updateRosterNote, deleteRosterNote, inviteRosterNote, searchPastPlayers, type RosterNote } from '@/actions/roster-notes'
import type { PastPlayer } from '@/lib/past-players'
import { safeAction } from '@/lib/action-errors'
import { announce } from '@/lib/announce'
import { undoableRemove } from '@/components/ui/use-undoable-remove'

interface Props {
  teamId: string
  initialNotes: RosterNote[]
  /** League slug — used to construct the registration link in the invite */
  leagueSlug: string | null
}

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

// ── Inline edit row ────────────────────────────────────────────────────────────

function EditRow({
  note,
  teamId,
  onSave,
  onCancel,
}: {
  note: Partial<RosterNote> & { id?: string }
  teamId: string
  onSave: (updated: RosterNote) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(note.name ?? '')
  // A linked entry's email is the player's account email: a captain only ever
  // holds it masked, so the field is replaced by "linked" and never sent.
  const [email, setEmail] = useState(note.linked ? '' : (note.email ?? ''))
  const [noteText, setNoteText] = useState(note.note ?? '')
  const [role, setRole] = useState<InviteRole>((note.invite_role as InviteRole | undefined) ?? 'player')
  const [linked, setLinked] = useState<{ userId: string; lastEvent: string | null } | null>(
    note.linked && note.userId ? { userId: note.userId, lastEvent: null } : null,
  )
  const [matches, setMatches] = useState<PastPlayer[]>([])
  const [searched, setSearched] = useState('')
  const [active, setActive] = useState(-1)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const nameRef = useRef<HTMLInputElement>(null)
  const searchSeq = useRef(0)
  const listId = `past-players-${note.id ?? 'new'}`

  useEffect(() => { nameRef.current?.focus() }, [])

  // Type-ahead: players who registered for an earlier event here.
  useEffect(() => {
    const q = name.trim()
    if (linked || q.length < 2) return
    const seq = ++searchSeq.current
    const t = setTimeout(async () => {
      let players: PastPlayer[] = []
      try { players = (await searchPastPlayers(teamId, q)).players } catch { players = [] }
      if (seq !== searchSeq.current) return // a newer keystroke won
      setMatches(players)
      setSearched(q)
      setActive(-1)
    }, 200)
    return () => clearTimeout(t)
  }, [name, linked, teamId])

  const open = !linked && matches.length > 0 && name.trim().length >= 2

  function pick(p: PastPlayer) {
    searchSeq.current++
    setName(p.name)
    setLinked({ userId: p.userId, lastEvent: p.lastEvent })
    setMatches([])
    setActive(-1)
    announce(`${p.name} picked. Invites will go to their account email.`)
  }

  function unlink() {
    setLinked(null)
    setEmail('')
    nameRef.current?.focus()
  }

  function handleSave() {
    if (!name.trim()) { setError('Name is required'); return }
    if (!linked && email.trim() && !isValidEmail(email.trim())) { setError('Enter a valid email or leave it blank'); return }

    // The link to send: a new pick, an unlink (null), or unchanged (left out).
    const userId: string | null | undefined =
      linked ? (linked.userId === note.userId ? undefined : linked.userId)
      : note.linked ? null : undefined

    setError(null)
    startTransition(async () => {
      if (note.id) {
        const result = await safeAction(updateRosterNote({ id: note.id, teamId, name, email: linked ? undefined : email, note: noteText, invite_role: role, userId }))
        if (result.error) { setError(result.error); return }
        if (result.data) onSave(result.data)
      } else {
        const result = await safeAction(addRosterNote({ teamId, name, email: linked ? undefined : email, note: noteText, invite_role: role, userId: linked?.userId }))
        if (result.error) { setError(result.error); return }
        if (result.data) onSave(result.data)
      }
    })
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSave() }
    if (e.key === 'Escape') onCancel()
  }

  function handleNameKeyDown(e: React.KeyboardEvent) {
    if (open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, matches.length - 1)); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, -1)); return }
      if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(matches[active]); return }
      if (e.key === 'Escape') { e.preventDefault(); setMatches([]); return }
    }
    handleKeyDown(e)
  }

  const inputClass = 'w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-offset-0 bg-white'
  const ringStyle = { '--tw-ring-color': 'var(--brand-primary)' } as React.CSSProperties
  const noMatch = !linked && !open && searched.length >= 2 && searched === name.trim()

  return (
    <div className="border border-dashed border-gray-300 rounded-lg p-3 bg-gray-50 space-y-2.5">
      <div>
        <label htmlFor={`${listId}-name`} className="block text-xs text-gray-500 mb-1">Name <span className="text-red-400">*</span></label>
        <input
          id={`${listId}-name`}
          ref={nameRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            if (linked) setLinked(null) // a different name is a different person
            if (e.target.value.trim().length < 2) { setMatches([]); setSearched('') }
          }}
          onKeyDown={handleNameKeyDown}
          placeholder="Start typing a name"
          maxLength={120}
          className={inputClass}
          style={ringStyle}
        />
        {open && (
          <ul id={listId} role="listbox" aria-label="Players who've registered before" className="fd-fade-in mt-1 rounded-lg border bg-white shadow-sm overflow-hidden">
            {matches.map((p, i) => (
              <li
                key={p.userId}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // mousedown, not click: the input keeps focus.
                onMouseDown={(e) => { e.preventDefault(); pick(p) }}
                className={`press flex min-h-11 cursor-pointer flex-col justify-center px-3 py-1.5 ${i === active ? 'bg-gray-100' : 'hover:bg-gray-50'}`}
              >
                <span className="text-sm font-medium text-gray-900">{p.name}</span>
                {p.lastEvent && <span className="text-xs text-gray-500">Played {p.lastEvent}</span>}
              </li>
            ))}
          </ul>
        )}
        {noMatch && (
          <p className="mt-1 text-xs text-gray-500">No one by that name has registered here before. Add them as new.</p>
        )}
      </div>
      {linked ? (
        <div className="fd-fade-in flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
          <p className="text-xs text-emerald-900">
            <span className="font-semibold">✓ Returning player</span>
            {linked.lastEvent ? ` · played ${linked.lastEvent}` : ''}
            <span className="block text-emerald-800">Invites go to the email on their account.</span>
          </p>
          <button type="button" onClick={unlink} className="press shrink-0 min-h-10 px-2 text-xs font-semibold text-emerald-900 underline">
            Not them
          </button>
        </div>
      ) : (
        <div>
          <label className="block text-xs text-gray-500 mb-1">
            Email <span className="text-gray-500 font-normal">(optional — enables Invite)</span>
          </label>
          <input aria-label="Email (optional — enables Invite)"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="player@example.com"
            className={inputClass}
            style={ringStyle}
          />
        </div>
      )}
      <div>
        <label className="block text-xs text-gray-500 mb-1">Note <span className="text-gray-500 font-normal">(optional)</span></label>
        <input aria-label="Note (optional)"
          type="text"
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="e.g. jersey #7, position OH, needs to sign waiver"
          maxLength={500}
          className={inputClass}
          style={ringStyle}
        />
      </div>
      <div>
        <label className="block text-xs text-gray-500 mb-1">Role</label>
        <select aria-label="Role"
          value={role}
          onChange={(e) => setRole(e.target.value as InviteRole)}
          className={inputClass}
          style={ringStyle}
        >
          {INVITE_ROLES.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
        </select>
      </div>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2 pt-0.5">
        <button
          type="button"
          onClick={handleSave}
          disabled={pending}
          className="flex-1 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 py-2 rounded-lg text-sm font-medium text-gray-600 border hover:bg-gray-100"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}

// ── Note row ───────────────────────────────────────────────────────────────────

type InviteRole = 'player' | 'sub' | 'captain' | 'coach'
const INVITE_ROLES: { value: InviteRole; label: string }[] = [
  { value: 'player',  label: 'Player'  },
  { value: 'sub',     label: 'Sub'     },
  { value: 'captain', label: 'Captain' },
  { value: 'coach',   label: 'Coach'   },
]

function NoteRow({
  note,
  teamId,
  onUpdate,
  onDelete,
}: {
  note: RosterNote
  teamId: string
  onUpdate: (updated: RosterNote) => void
  onDelete: (id: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [inviteRole, setInviteRole] = useState<InviteRole>(note.invite_role ?? 'player')
  const [inviteSuccess, setInviteSuccess] = useState(false)
  const [inviteError, setInviteError] = useState<string | null>(null)
  // Hidden at once with Undo; the entry is deleted only when Undo expires.
  const [removed, setRemoved] = useState(false)
  const [invitePending, startInvite] = useTransition()
  const [rolePending, startRoleTransition] = useTransition()

  function handleRoleChange(role: InviteRole) {
    setInviteRole(role)
    startRoleTransition(async () => {
      // A linked entry's email stays server-side (a captain holds it masked).
      await safeAction(updateRosterNote({ id: note.id, teamId, name: note.name, email: note.linked ? undefined : note.email ?? undefined, note: note.note ?? undefined, invite_role: role }))
    })
  }

  function handleDelete() {
    setRemoved(true)
    undoableRemove({
      label: `${note.name} removed from the planning list`,
      restore: () => setRemoved(false),
      commit: () => deleteRosterNote(note.id, teamId),
      onCommitted: () => onDelete(note.id),
    })
  }

  function handleInvite() {
    if (!note.email) return
    setInviteError(null)
    startInvite(async () => {
      // The address is read on the server (linked players' emails never reach captains).
      const result = await safeAction(inviteRosterNote({ noteId: note.id, teamId, role: inviteRole }))
      if (result.error) {
        setInviteError(result.error)
      } else {
        setInviteSuccess(true)
      }
    })
  }

  if (removed) return null

  if (editing) {
    return (
      <EditRow
        note={note}
        teamId={teamId}
        onSave={(updated) => { onUpdate(updated); setEditing(false) }}
        onCancel={() => setEditing(false)}
      />
    )
  }

  return (
    <div className="py-3 border-b last:border-0">
      <div className="flex items-start gap-3">
        {/* Avatar placeholder */}
        <div className="w-8 h-8 rounded-full bg-gray-100 border-2 border-dashed border-gray-300 flex items-center justify-center shrink-0 mt-0.5">
          <span className="text-xs text-gray-500">?</span>
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-gray-700">{note.name}</span>
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-500 uppercase tracking-wide">
              Unregistered
            </span>
            {note.linked && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 uppercase tracking-wide">
                Returning
              </span>
            )}
          </div>
          {note.email && !inviteSuccess && (
            <p className="text-xs text-gray-500 mt-0.5">{note.email}</p>
          )}
          {note.note && (
            <p className="text-xs text-gray-500 mt-0.5 italic">{note.note}</p>
          )}
          {inviteSuccess && (
            <p className="fd-fade-in text-xs text-green-600 mt-0.5 font-medium">✓ Invite sent to {note.email}</p>
          )}
          {inviteError && (
            <p role="alert" className="text-xs text-red-600 mt-0.5">{inviteError}</p>
          )}
        </div>
      </div>

      {/* Actions — always visible, full-width row on mobile */}
      <div className="flex items-center gap-2 mt-2 ml-11">
        {note.email && !inviteSuccess && (
          <>
            <select
              aria-label="Invite as"
              value={inviteRole}
              onChange={(e) => handleRoleChange(e.target.value as InviteRole)}
              disabled={rolePending}
              className="border rounded-md px-2 py-1.5 text-xs bg-white text-gray-700 disabled:opacity-50"
            >
              {INVITE_ROLES.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleInvite}
              disabled={invitePending}
              className="press flex-1 min-h-10 rounded-md text-xs font-semibold text-white disabled:opacity-40 transition-opacity"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {invitePending ? 'Sending…' : 'Send Invite'}
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => setEditing(true)}
          className={`${note.email && !inviteSuccess ? '' : 'flex-1'} py-1.5 px-3 rounded-md text-xs font-medium text-gray-600 border border-gray-200 hover:bg-gray-50 transition-colors`}
        >
          Edit
        </button>
        <button
          type="button"
          onClick={handleDelete}
          className="press min-h-10 px-3 rounded-md text-xs font-medium text-red-600 border border-red-100 hover:bg-red-50 disabled:opacity-40 transition-colors"
        >
          Remove
        </button>
      </div>
    </div>
  )
}

// ── Main component ─────────────────────────────────────────────────────────────

export function RosterNotesSection({ teamId, initialNotes }: Props) {
  const [notes, setNotes] = useState<RosterNote[]>(initialNotes)
  const [adding, setAdding] = useState(false)

  function handleAdd(newNote: RosterNote) {
    setNotes((prev) => [...prev, newNote])
    setAdding(false)
  }

  function handleUpdate(updated: RosterNote) {
    setNotes((prev) => prev.map((n) => n.id === updated.id ? updated : n))
  }

  function handleDelete(id: string) {
    setNotes((prev) => prev.filter((n) => n.id !== id))
  }

  return (
    <div data-tutorial="roster-notes">
      <div className="px-4 pt-4 pb-2">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-sm text-gray-700">Roster Plan</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Track who you expect — people not yet registered.
            </p>
          </div>
          {!adding && notes.length < 50 && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="shrink-0 text-sm font-medium px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors"
            >
              + Add person
            </button>
          )}
        </div>
      </div>

      <div className="px-4 pb-4">
        {notes.length === 0 && !adding && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="w-full mt-1 py-3 rounded-lg border border-dashed border-gray-200 text-sm text-gray-500 hover:border-gray-300 hover:text-gray-500 transition-colors"
          >
            + Add your first planning entry
          </button>
        )}

        {notes.map((note) => (
          <NoteRow
            key={note.id}
            note={note}
            teamId={teamId}
            onUpdate={handleUpdate}
            onDelete={handleDelete}
          />
        ))}

        {adding && (
          <div className="mt-2">
            <EditRow
              note={{}}
              teamId={teamId}
              onSave={handleAdd}
              onCancel={() => setAdding(false)}
            />
          </div>
        )}
      </div>
    </div>
  )
}
