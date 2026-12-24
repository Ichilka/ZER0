import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { PlanSignIn } from './plan'

export const Toggle = ({ on, set, label, off }: { on: boolean; set: (on: boolean) => void; label: string; off?: boolean }) =>
  <button type="button" className="toggle" role="switch" aria-checked={on} aria-label={label} disabled={off} onClick={() => set(!on)}><i /></button>

export const Cards = ({ value, set, options, off }: { value: string; set: (v: string) => void; options: readonly (readonly [string, string, string])[]; off?: boolean }) =>
  <div className="cards">{options.map(([id, name, about]) => <button type="button" key={id} className="pick" aria-pressed={value === id} disabled={off} onClick={() => set(id)}><b>{name}</b><span>{about}</span></button>)}</div>

export const REPLIES = [['auto', 'Auto (recommended)', 'Short answers spoken, long ones as text.'], ['voice', 'Always speak', 'Every answer read out loud.'], ['text', 'Text only', 'Never speaks.']] as const
const VOICE_GROUPS = [['af', 'American, woman', 'heart bella nicole aoede kore sarah nova alloy sky jessica river'], ['am', 'American, man', 'michael fenrir puck echo eric liam onyx santa adam'],
  ['bf', 'British, woman', 'emma isabella alice lily'], ['bm', 'British, man', 'george fable lewis daniel']] as const
export const VoicePick = ({ value, set }: { value: string; set: (v: string) => void }) =>
  <select aria-label="Voice" value={value} onChange={e => set(e.target.value)}>{VOICE_GROUPS.map(([g, label, names]) => <optgroup key={g} label={label}>{names.split(' ').map(n => <option key={n} value={`${g}_${n}`}>{n[0].toUpperCase() + n.slice(1)} ({label.replace(',', '')})</option>)}</optgroup>)}</select>

type Folders = { path: string; up: string | null; folders: { name: string; path: string; vault: boolean }[] }
/** Folders on the computer ZER0 runs on. A browser can't hand over a real path itself. */
export function FolderPicker({ pick, cancel, button }: { pick: (path: string) => void; cancel: () => void; button: string }) {
  const [at, setAt] = useState<Folders | null>(null), [error, setError] = useState(''), [typed, setTyped] = useState('')
  const go = (path: string) => api<Folders>('/api/folders?path=' + encodeURIComponent(path)).then(f => { setAt(f); setTyped(f.path); setError('') }, (e: Error) => setError(e.message))
  useEffect(() => { go('') }, [])
  return <div className="folders">
    <form className="inline" onSubmit={e => { e.preventDefault(); go(typed.trim()) }}><input aria-label="Folder path" value={typed} onChange={e => setTyped(e.target.value)} placeholder="Pick below, or type a folder path" /><button className="btn quiet">Go</button></form>
    {error && <div role="alert" className="bad">{error}</div>}
    <div className="folderlist">
      {at?.up !== null && at && <button type="button" onClick={() => go(at.up ?? '')}>↑ Up</button>}
      {at?.folders.map(f => <button type="button" key={f.path} onClick={() => go(f.path)}><span className="grow cut">{f.name}</span>{f.vault && <em>Obsidian vault</em>}</button>)}
      {at?.folders.length === 0 && <div className="dim pad">No folders in here.</div>}
    </div>
    <div className="acts end"><button type="button" className="btn quiet" onClick={cancel}>Cancel</button><button type="button" className="btn blue strong" disabled={!at?.path} onClick={() => pick(at!.path)}>{button}</button></div>
  </div>
}

export type Look = { path: string; name: string; obsidian: boolean; notes: number; groups: number; rules: boolean; private: string[] }
export type Choice = { kind: 'new' | 'open' | 'sample'; name: string; parent: string; look: Look | null; private: string[] }
export const NEW: Choice = { kind: 'new', name: 'My Brain', parent: '', look: null, private: [] }
export const ready = (c: Choice) => c.kind === 'sample' || (c.kind === 'new' ? !!c.name.trim() : !!c.look)
export const vaultBody = (c: Choice) => c.kind === 'open' ? { kind: 'open', path: c.look!.path, private: c.private } : { kind: c.kind, name: c.name, parent: c.parent }

/** Create a vault or open one. Shared by the first-time setup and Settings › Vault. */
export function VaultChoice({ value: c, set, brains }: { value: Choice; set: (c: Choice) => void; brains: string }) {
  const [picking, setPicking] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const look = (path: string) => { setPicking(false); setBusy(true); setError(''); api<Look>('/api/look?path=' + encodeURIComponent(path)).then(l => set({ ...c, look: l, private: l.private }), (e: Error) => setError(e.message)).finally(() => setBusy(false)) }
  return <>
    <div className="stack">
      {([['new', 'Create a new vault', 'Start fresh. ZER0 makes the folders and colours them for you.'], ['open', 'Open an existing Obsidian vault', 'Keeps your notes, links and graph colours as they are.']] as const).map(([id, name, about]) =>
        <button type="button" key={id} className="pick big" aria-pressed={c.kind === id} onClick={() => { set({ ...c, kind: id }); setPicking(false); setError('') }}><b>{name}</b><span>{about}</span></button>)}
    </div>
    {error && <div role="alert" className="bad gap">{error}</div>}
    {c.kind === 'new' && <>
      <label className="lab">Vault name<input value={c.name} maxLength={60} onChange={e => set({ ...c, name: e.target.value })} /></label>
      {picking ? <FolderPicker button="Put it here" cancel={() => setPicking(false)} pick={p => { set({ ...c, parent: p }); setPicking(false) }} />
        : <div className="note1">Goes in {c.parent || brains} on the computer ZER0 runs on. <button type="button" className="link" onClick={() => setPicking(true)}>Change</button></div>}
      <div className="note1">Starts with folders for notes, projects and an inbox.</div>
    </>}
    {c.kind === 'open' && (picking ? <FolderPicker button="Use this folder" cancel={() => setPicking(false)} pick={look} />
      : !c.look ? <button type="button" className="dash" disabled={busy} onClick={() => setPicking(true)}>{busy ? 'Looking at the folder…' : 'Choose your vault folder'}<span>Folders on the computer ZER0 runs on.</span></button>
      : <>
        <div className="found"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#9fc2ff" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
          <span className="grow"><b>{c.look.name}</b><span className="mono">{c.look.path}</span><span>{c.look.obsidian ? 'Obsidian vault found' : 'A folder without Obsidian settings'} · {c.look.notes} {c.look.notes === 1 ? 'note' : 'notes'} · {c.look.groups} colour {c.look.groups === 1 ? 'group' : 'groups'} · {c.look.rules ? 'has an ORCHESTRATOR.md' : 'no ORCHESTRATOR.md yet'}</span></span>
          <button type="button" className="btn quiet mini" onClick={() => set({ ...c, look: null, private: [] })}>Change</button></div>
        {c.look.private.length > 0 && <div className="private"><b>These look private, going by their names. Ticked ones are never sent to an AI.</b>
          {c.look.private.map(p => <label key={p}><input type="checkbox" checked={c.private.includes(p)} onChange={e => set({ ...c, private: e.target.checked ? [...c.private, p] : c.private.filter(x => x !== p) })} />{p}</label>)}</div>}
        <div className="note1">ZER0 can miss some. Add more in Settings › Vault before you chat. From now on the Scribe writes in this vault, so make a backup first.</div>
      </>)}
  </>
}

/** Pick a microphone and see that it hears you. Nothing is recorded or sent. */
export function MicTest() {
  const [on, setOn] = useState(false), [level, setLevel] = useState(0), [mics, setMics] = useState<MediaDeviceInfo[]>([]), [error, setError] = useState('')
  const [mic, setMic] = useState(() => localStorage.getItem('zer0.mic') ?? ''), stop = useRef(() => {})
  useEffect(() => {
    if (!on) return
    let over = false, frame = 0, stream: MediaStream | null = null, audio: AudioContext | null = null
    stop.current = () => { over = true; cancelAnimationFrame(frame); stream?.getTracks().forEach(t => t.stop()); audio?.close(); setLevel(0) }
    const end = stop.current
    ;(async () => {
      try {
        if (!navigator.mediaDevices) throw new Error('insecure')
        const s = await navigator.mediaDevices.getUserMedia({ audio: mic ? { deviceId: { ideal: mic } } : true })
        if (over) return s.getTracks().forEach(t => t.stop())
        stream = s; audio = new AudioContext()
        const a = audio.createAnalyser(), data = new Uint8Array(1024)
        a.fftSize = 1024; audio.createMediaStreamSource(s).connect(a)
        setMics((await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'))
        const draw = () => { a.getByteTimeDomainData(data); setLevel(Math.min(1, Math.sqrt(data.reduce((t, v) => t + (v - 128) ** 2, 0) / data.length) / 28)); frame = requestAnimationFrame(draw) }
        draw()
      } catch (e) {
        setOn(false)
        setError((e as Error).message === 'insecure' ? 'The microphone needs a secure (https) address on this device.' : (e as Error).name === 'NotAllowedError' ? 'The browser blocked the microphone. Allow it for this page, then try again.' : 'No microphone found.')
      }
    })()
    return end
  }, [on, mic])
  return <div className="tile"><b>Microphone</b><span>{on ? 'Say something. The bar should move.' : 'Test it here. Nothing is recorded or sent.'}</span>
    <select aria-label="Microphone" value={mic} onChange={e => { setMic(e.target.value); localStorage.setItem('zer0.mic', e.target.value) }}><option value="">System default</option>{mics.map(m => <option key={m.deviceId} value={m.deviceId}>{m.label || 'Microphone'}</option>)}{mic && !mics.some(m => m.deviceId === mic) && <option value={mic}>Your last pick</option>}</select>
    <div className="inline"><i className="level" role="meter" aria-label="Microphone level" aria-valuenow={Math.round(level * 100)}><b style={{ width: level * 100 + '%' }} /></i><button type="button" className="btn quiet mini" onClick={() => { setError(''); setOn(!on) }}>{on ? 'Stop' : 'Test'}</button></div>
    {error && <span role="alert" className="bad">{error}</span>}</div>
}

export type Claude = { signedIn: boolean; mode?: 'api' | 'plan'; plan?: string; server?: boolean; ctid?: string; keyEnd?: string; fromEnv?: boolean }

export function ConnectClaude({ status, check }: { status: Claude | null; check: () => Promise<void> }) {
  const [key, setKey] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  if (!status) return <div className="note1">Checking…</div>
  if (status.mode === 'plan') return <PlanSignIn status={status} check={check} />
  const change = (run: Promise<unknown>) => { setBusy(true); setProblem(''); run.then(() => { setKey(''); return check() }, e => setProblem(e.message)).finally(() => setBusy(false)) }
  const save = () => { if (key.trim() && !busy) change(api('/api/claude/key', 'POST', { key })) }
  if (status.signedIn) return <div className="note1">{status.fromEnv ? 'Using the API key from ZER0_API_KEY' : 'API key saved'}, ending in <code>{status.keyEnd}</code>. Anthropic bills your account for what ZER0 uses.
    {!status.fromEnv && <> <button type="button" className="link" disabled={busy} onClick={() => change(api('/api/claude/key', 'DELETE'))}>Remove key</button></>}</div>
  return <div className="signin"><p>Create a key in the <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">Claude Console</a> and paste it here. Anthropic bills your account for what ZER0 uses, so set a spend limit there too.</p>
    <div className="inline"><input type="password" autoComplete="off" spellCheck={false} aria-label="Anthropic API key" placeholder="sk-ant-…" value={key} onChange={e => setKey(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />
      <button type="button" className="btn blue strong" disabled={busy || !key.trim()} onClick={save}>{busy ? 'Checking…' : 'Save key'}</button></div>
    {problem && <p role="alert" className="bad">{problem}</p>}
    <p>The key stays on the computer ZER0 runs on. It is never put in your vault or shown again.</p></div>
}

export const dollars = (usd = 0) => usd > 0 && usd < 0.01 ? 'under $0.01' : `about $${usd.toFixed(2)}`
