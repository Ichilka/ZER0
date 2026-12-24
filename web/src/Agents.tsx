import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { cap, type HubApi, type Settings as S } from './hub'
import { speak, stopSpeaking, useSpeaking } from './voice'

export type Agent = { id: string; name: string; about: string; kind: 'core' | 'preset' | 'waits' | 'custom'; file: string; on: boolean; allowed: boolean }

/** The list of agents, reloaded whenever one is switched or added. */
export function useAgents(changed: unknown) {
  const [agents, set] = useState<Agent[]>([])
  const load = useCallback(() => api<{ agents: Agent[] }>('/api/settings').then(r => set(r.agents), () => {}), [])
  useEffect(() => { load() }, [load, changed])
  return { agents, load }
}

const MODEL: Record<string, string> = { librarian: 'plain search, no AI', scribe: 'Haiku · low', 'research-helper': 'Sonnet · low, only when you ask', 'daily-briefing': 'plain code, weekday mornings', 'inbox-helper': 'needs a mail connection' }

/** The dashboard's agent cards: the ones that are on. Click one for what it does. */
export function AgentCards({ agents, busy, openFile, all, add }: { agents: Agent[]; busy: Record<string, boolean>; openFile: (id: string) => void; all: () => void; add: () => void }) {
  const [open, setOpen] = useState('')
  return <>
    {agents.filter(a => a.on).map(a => <div key={a.id} className="agentbox">
      <button className="agent" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? '' : a.id)}>
        <span className="dot8" style={{ background: busy[a.id] ? '#4f8cff' : '#8b93a7' }} />
        <span className="grow"><b>{a.name}</b><span className="small dim block">{a.kind === 'custom' ? 'Yours' : 'Global'} · any provider</span><span className="mono block">{MODEL[a.id] ?? 'picked per task'}</span></span>
        <span className="mono" style={busy[a.id] ? { color: '#4f8cff' } : undefined}>{busy[a.id] ? 'working' : 'idle'}</span></button>
      {open === a.id && <div className="agentmore"><p>{a.about}</p><p className="mono">{a.file}</p>
        <div className="acts"><button className="btn quiet mini" onClick={() => openFile(a.id)}>{a.id === 'librarian' ? 'View' : 'Edit agent'}</button><button className="link" onClick={all}>Open page</button></div></div>}
    </div>)}
    <button className="padd" onClick={add}>+ Add agent</button>
  </>
}

export function NewAgent({ done, cancel, hub }: { done: () => void; cancel: () => void; hub: HubApi }) {
  const [name, setName] = useState(''), [job, setJob] = useState(''), [draft, setDraft] = useState<{ description: string; rules: string } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = (what: () => Promise<unknown>) => { setBusy(true); setError(''); what().catch((e: Error) => setError(e.message)).finally(() => setBusy(false)) }
  const write = () => run(() => api<{ description: string; rules: string }>('/api/agents/draft', 'POST', { name, job }).then(setDraft))
  const save = () => run(() => api('/api/agents', 'POST', { name, ...draft }).then(() => { hub.notify('Agent added', `${name} is ready.`); done() }))
  return <div className="box solo">
    <input type="text" aria-label="Agent name" placeholder="Name" maxLength={60} value={name} onChange={e => setName(e.target.value)} />
    <textarea aria-label="What the agent does" placeholder="What should it do? Say it in your own words." rows={3} maxLength={2000} value={job} onChange={e => setJob(e.target.value)} />
    {draft && <><div className="cap">Draft · check it before saving</div><input type="text" aria-label="One-line description" value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} />
      <textarea aria-label="Rules" rows={8} value={draft.rules} onChange={e => setDraft({ ...draft, rules: e.target.value })} /></>}
    {error && <div role="alert" className="bad">{error}</div>}
    <div className="acts"><button className="btn quiet mini" onClick={cancel}>Cancel</button>
      <button className="btn quiet mini" disabled={busy || !name.trim() || !job.trim()} onClick={write}>{busy && !draft ? 'Writing…' : draft ? 'Write again' : 'Write it'}</button>
      {draft && <button className="btn blue mini" disabled={busy} onClick={save}>Save agent</button>}</div>
  </div>
}

type Learned = { memory: { path: string; used: number; limit: number; exists: boolean }[]; skills: { name: string; path: string; description: string; pinned: boolean }[] }

/** Settings › Agents: every agent with its switch, your own agents, and what ZER0 has learned. */
export function AgentsPage({ s, save, hub, openFile, edit, covered }: { s: S; save: HubApi['save']; hub: HubApi; openFile: (id: string) => void; edit: (path: string) => void; covered: boolean }) {
  const { agents, load } = useAgents(covered ? 'covered' : `${s.agents_off}${s.agents_on}`)
  const [adding, setAdding] = useState(false), [learned, setLearned] = useState<Learned | null>(null)
  const [place, setPlace] = useState(s.briefing_place)
  useEffect(() => { if (!covered) api<Learned>('/api/learned').then(setLearned, () => {}) }, [covered, hub.state?.filings.length])
  const flip = (a: Agent, on: boolean) => api(`/api/agents/${a.id}/on`, 'POST', { on }).then(load, (e: Error) => hub.notify('Not changed', e.message, { bad: true }))
  const brief = agents.find(a => a.id === 'daily-briefing')?.on
  return <section id="agents"><h1>Agents</h1><p>Turn any agent on or off. You can make your own.</p>
    <div className="stack">
      {agents.map(a => <div key={a.id} className="box"><div className="srow bare"><span className="grow" style={{ opacity: a.on ? 1 : 0.55 }}><b>{a.name}<small>{a.kind === 'custom' ? 'yours' : a.id === 'scribe' || a.id === 'librarian' ? 'preset · on by default' : 'preset'}</small></b><span>{a.about}</span><span className="mono">{a.file}</span></span>
        {a.kind === 'waits' ? <span className="later">Milestone 8</span> : <><button className="btn quiet mini" onClick={() => openFile(a.id)}>{a.id === 'librarian' ? 'View' : 'Edit'}</button>
          <button type="button" role="switch" aria-checked={a.on} aria-label={a.name} className="toggle" onClick={() => flip(a, !a.on)}><i /></button></>}</div></div>)}
      {adding ? <NewAgent hub={hub} cancel={() => setAdding(false)} done={() => { setAdding(false); load() }} /> : <button className="padd" onClick={() => setAdding(true)}>+ New agent</button>}
    </div>
    {brief && <><div className="cap">Daily Briefing</div><div className="box">
      <div className="srow"><span className="grow"><b>Town for the weather</b><span>Only the town name is sent, to open-meteo.com. Leave it empty for no weather.</span></span>
        <input type="text" aria-label="Town for the weather" value={place} maxLength={80} onChange={e => setPlace(e.target.value)} onBlur={() => place !== s.briefing_place && save({ briefing_place: place })} /></div>
      <div className="srow"><span className="grow"><b>Ready at</b><span>Weekdays, in the time zone of the computer ZER0 runs on.</span></span>
        <input type="time" aria-label="Briefing time" value={s.briefing_time} onChange={e => e.target.value && save({ briefing_time: e.target.value })} /></div></div></>}
    <div className="cap">Learning</div>
    <div className="box">
      <div className="srow"><span className="grow"><b>Learn skills</b><span>After enough work with tools, ZER0 notes how you like it done. Each change has Undo.</span></span>
        <button type="button" role="switch" aria-checked={s.learn} aria-label="Learn skills" className="toggle" onClick={() => save({ learn: !s.learn })}><i /></button></div>
      <div className="srow"><span className="grow"><b>Merge overlapping skills</b><span>Once a week, ZER0 may combine similar skills. Off unless you turn it on.</span></span>
        <button type="button" role="switch" aria-checked={s.merge_skills} aria-label="Merge overlapping skills" className="toggle" onClick={() => save({ merge_skills: !s.merge_skills })}><i /></button></div>
      {learned?.memory.map(m => <div key={m.path} className="srow"><span className="grow"><b>{m.path === 'USER.md' ? 'What ZER0 knows about you' : 'What ZER0 knows about your setup'}</b><span>{m.path} · {m.used} of {m.limit} characters</span></span>
        {m.exists ? <button className="btn quiet mini" onClick={() => edit(m.path)}>Open</button> : <span className="later">Nothing yet</span>}</div>)}
      {learned?.skills.map(k => <div key={k.name} className="srow"><span className="grow"><b>{k.name}{k.pinned && <small>pinned</small>}</b><span>{k.description}</span></span><button className="btn quiet mini" onClick={() => edit(k.path)}>Open</button></div>)}
    </div>
  </section>
}

// --- the morning briefing ---

type Briefing = { date?: string; spoken: string; note?: string; ticked?: string[]; tasks?: { id: string; name: string; from: string }[]
  weather?: { place: string; temp: number; words: string; sky: string; hours: { hour: number; temp: number; sky: string }[] } | null }

const ICON: Record<string, string> = { sun: '☀️', cloud: '☁️', fog: '🌫️', rain: '🌧️', snow: '❄️' }
const SKY: Record<string, string> = { sun: 'linear-gradient(160deg,#2f6fdb,#f5a524)', cloud: 'linear-gradient(160deg,#3a4a6b,#7d8db0)', fog: 'linear-gradient(160deg,#4a5165,#8b93a7)', rain: 'linear-gradient(160deg,#1e2b4a,#3f5a8a)', snow: 'linear-gradient(160deg,#35507f,#9fc2ff)' }

/** The same form in a window, for "+ Add agent" on the dashboard. */
export function NewAgentWindow({ hub, close }: { hub: HubApi; close: () => void }) {
  return <div className="shade">
    <div role="dialog" aria-modal="true" aria-label="New agent" className="helpcard" onKeyDown={e => e.key === 'Escape' && close()}>
      <h2>New agent</h2><p className="small dim">Say what it should do. Claude drafts it, and you check it before it is saved.</p>
      <NewAgent hub={hub} done={close} cancel={close} />
    </div>
  </div>
}

export function BriefingAlert({ read, listen }: { read: () => void; listen: () => void }) {
  return <div className="toast" role="status"><span className="dot8" style={{ background: '#3b82f6' }} /><div><b>Morning briefing</b><p>Your briefing for today is ready.</p>
    <div className="acts"><button className="btn quiet" onClick={read}>Read</button><button className="btn blue strong" onClick={listen}>Listen</button></div></div></div>
}

export function BriefingWindow({ close }: { close: () => void }) {
  const [b, set] = useState<Briefing | null>(null), [error, setError] = useState(''), playing = useSpeaking() === 'briefing'
  useEffect(() => {
    const fail = (e: Error) => setError(e.message)
    api<Briefing>('/api/briefing').then(x => (x.date === new Date().toLocaleDateString('en-CA') ? x : api<Briefing>('/api/briefing/make', 'POST'))).then(set, fail)
    api('/api/briefing/seen', 'POST').catch(() => {})
    return () => stopSpeaking()
  }, [])
  const ticked = new Set(b?.ticked), tasks = b?.tasks ?? [], done = tasks.filter(t => ticked.has(t.id)).length
  const tick = (id: string) => { const on = !ticked.has(id); set(x => x && { ...x, ticked: on ? [...ticked, id] : [...ticked].filter(t => t !== id) }); api('/api/briefing/tick', 'POST', { id, done: on }).catch(() => {}) }
  return <div className="shade" onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div role="dialog" aria-modal="true" aria-label="Morning briefing" className="brief" onKeyDown={e => e.key === 'Escape' && close()}>
      <div className="briefsky" style={{ background: SKY[b?.weather?.sky ?? 'sun'] }}>
        <button autoFocus className="x" aria-label="Close" onClick={close}>×</button>
        <h2>Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}</h2>
        <div>{new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        {b?.weather ? <><div className="brieftemp"><span className="briefnow">{b.weather.temp}°</span><span><b>{b.weather.words}</b><span className="block">{cap(b.weather.place)}</span></span><span className="briefbig" aria-hidden="true">{ICON[b.weather.sky]}</span></div>
          <div className="briefhours">{b.weather.hours.map(h => <span key={h.hour}>{h.hour}:00 <span aria-hidden="true">{ICON[h.sky]}</span> {h.temp}°</span>)}</div></>
          : b && <div className="small">No weather. Add your town in Settings, under Agents.</div>}
      </div>
      <div className="briefbody">
        {error && <div role="alert" className="bad">{error}</div>}
        {!b && !error && <div className="dim">Getting your briefing…</div>}
        {b && <><div className="both"><b>Waiting on you</b><span className="dim">{done} of {tasks.length}</span></div>
          <div className="briefbar"><i style={{ width: tasks.length ? `${done / tasks.length * 100}%` : '100%' }} /></div>
          {tasks.length === 0 && <div className="dim">Nothing is waiting on you.</div>}
          {tasks.map(t => <button key={t.id} className="brieftask" aria-pressed={ticked.has(t.id)} onClick={() => tick(t.id)}><span className="briefring">{ticked.has(t.id) ? '✓' : ''}</span><span className="grow">{t.name}<span className="small dim block">{t.from}</span></span></button>)}
          {b.note && <p>{b.note}</p>}
          <div className="acts"><button className="btn quiet" onClick={() => playing ? stopSpeaking() : speak(b.spoken, 'briefing').catch((e: Error) => setError(e.message))}>{playing ? 'Stop' : 'Listen'}</button>
            <button className="btn blue strong" onClick={close}>Start my day</button></div></>}
      </div>
    </div>
  </div>
}
