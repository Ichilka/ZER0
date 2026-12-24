import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, type Brain, type Note } from './api'
import { Lock } from './icons'

type Props = { path: string; brain: Brain; go: (path: string | null) => void; changed: () => void }

export default function NoteWindow({ path, brain, go, changed }: Props) {
  const [note, setNote] = useState<Note | null>(null)
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [leaving, setLeaving] = useState<{ to: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null), area = useRef<HTMLTextAreaElement>(null)
  const dirty = editing && !!note && text !== note.text

  const show = (n: Note) => { setNote(n); setText(n.text); setEditing(false); setConflict(false); setError(''); setLeaving(null) }
  const load = useCallback(() => api<Note>('/api/note?path=' + encodeURIComponent(path)).then(show, (e: Error) => setError(e.message)), [path])
  useEffect(() => { setLeaving(null); setNote(null); load(); box.current?.focus() }, [load])

  const leave = (to: string | null) => { if (dirty) setLeaving({ to }); else go(to) }
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const run = async (work: () => Promise<Note>, keepText = false) => {
    setBusy(true); setError('')
    try {
      const n = await work()
      if (keepText) setNote(n); else show(n)
      changed()
    } catch (e) {
      if ((e as ApiError).status === 409) setConflict(true)
      setError((e as Error).message)
    }
    setBusy(false)
  }
  const save = (version = note!.version) => run(() => api<Note>('/api/note', 'PUT', { path, text, version }))
  const keepMine = async () => {
    try { await save((await api<Note>('/api/note?path=' + encodeURIComponent(path))).version) } catch (e) { setError((e as Error).message) }
  }

  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); if (leaving) setLeaving(null); else leave(null) }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty && !busy) save() }
    if (e.key === 'Tab') { // keep focus inside the window
      const items = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled), textarea, a[href]')]
      const first = items[0], last = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
  }

  const i = brain.notes.findIndex(n => n.path === path), row = brain.notes[i], group = brain.groups.find(g => g.id === row?.group)
  const linked = brain.links.filter(l => l.includes(i)).map(([a, b]) => brain.notes[a === i ? b : a])
  const title = row?.title ?? path.split('/').pop()!.replace(/\.md$/i, '')
  const obsidian = `obsidian://open?vault=${encodeURIComponent(brain.vault)}&file=${encodeURIComponent(path)}`

  return (
    <div className="shade" onPointerDown={e => { if (e.target === e.currentTarget) leave(null) }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="note" onKeyDown={keys}>
        <div className="notehead">
          <span className="dot12" style={{ background: group?.color ?? '#8b93a7' }} />
          <div className="grow"><div className="notetitle">{title}</div><div className="notepath">{row ? `${group?.name} · ${row.links} links` : "ZER0's own file"} · {path}</div></div>
          <button className={'btn row' + (note?.local ? ' on' : '')} aria-pressed={!!note?.local} disabled={!note || busy || note.localByRule || dirty}
            title={note?.localByRule ? 'Set by a folder rule' : dirty ? 'Save your changes first' : undefined}
            onClick={() => run(() => api<Note>('/api/note/local', 'PUT', { path, on: !note!.local, version: note!.version }))}><Lock />Local only</button>
          <button className={'btn' + (editing ? ' blue' : '')} disabled={!note || busy} onClick={() => {
            if (!editing) { setEditing(true); setTimeout(() => area.current?.focus()) } else if (dirty) save(); else setEditing(false)
          }}>{editing ? 'Save' : 'Edit'}</button>
          <a className="btn quiet" href={obsidian}>Open in Obsidian</a>
          <button className="x" aria-label="Close note" onClick={() => leave(null)}>×</button>
        </div>
        <div className="notebody">
          <div className="notemain">
            {leaving && <div className="notice amber" role="alert"><span className="grow">You have unsaved changes.</span><button className="btn" onClick={() => setLeaving(null)}>Keep editing</button><button className="btn" onClick={() => go(leaving.to)}>Discard</button></div>}
            {error && <div className="notice red" role="alert"><span className="grow">{error}</span>{conflict && <><button className="btn" onClick={load}>Load the new version</button><button className="btn" onClick={keepMine}>Keep mine</button></>}</div>}
            {note?.local && <div className="notice"><Lock /><span>Local only: never sent to Claude. No AI can read it until a local model is connected.</span></div>}
            <textarea ref={area} aria-label="Note text" value={note ? text : error ? '' : 'Loading…'} readOnly={!editing} className={editing ? 'editing' : ''} onChange={e => setText(e.target.value)} spellCheck={editing} />
            <div className="hint">{editing ? 'Editing. Save writes the change to the vault and logs it.' : 'Read-only. Click Edit to change this note.'}</div>
          </div>
          <div className="noteside">
            <div className="cap">Properties</div>
            <div className="prop"><span>Group</span><b>{group?.name}</b></div>
            <div className="prop"><span>Filed by</span><b>{note?.filedBy}</b></div>
            <div className="prop last"><span>Updated</span><b>{note && new Date(note.updated * 1000).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })}</b></div>
            <div className="cap">Linked notes</div>
            {linked.length === 0 && <div className="dim">None yet.</div>}
            {linked.map(n => <button key={n.path} className="linked" onClick={() => leave(n.path)}><span className="dot8" style={{ background: brain.groups.find(g => g.id === n.group)?.color }} />{n.title}</button>)}
          </div>
        </div>
      </div>
    </div>
  )
}
