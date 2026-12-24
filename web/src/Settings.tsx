import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type Brain } from './api'
import { chime } from './alerts'
import { Cards, ConnectClaude, MicTest, NEW, ready, REPLIES, Toggle, VaultChoice, vaultBody, VoicePick, dollars, type Choice, type Claude } from './bits'
import { PLAN } from './plan'
import Graph from './Graph'
import { cap, resets, type HubApi, type Settings as S } from './hub'
import { Layout, Lock } from './icons'
import { PhoneAlerts } from './push'
import { speak } from './voice'
import { AgentsPage } from './Agents'
import { ConnectionsPage } from './Connections'
import { applyScale, scale, SIZES } from './scale'
import { Backup, CommunityPanels } from './Panels'
import { combo, KEY_LIST, KEYS, TAKEN } from './keys'

const TABS = [['general', 'General'], ['providers', 'Providers'], ['agents', 'Agents'], ['connections', 'Connections'], ['rules', 'Rules'], ['spending', 'Usage & spending'], ['graph', 'Graph & colours'], ['plugins', 'Plugins & layout'], ['shortcuts', 'Keyboard shortcuts'], ['talk', 'Talk & listen'], ['alerts', 'Alerts'], ['vault', 'Vault']] as const
export type Tab = typeof TABS[number][0]
const FIND: [string, Tab][] = [['Pick the model automatically', 'general'], ['Run in the background', 'general'], ['Start with the computer', 'general'], ['Change your ZER0 password', 'general'],
  ['Connect Claude', 'providers'], ['Choose the orchestrator', 'providers'], ['Top bar', 'providers'], ['Turn an agent on or off', 'agents'], ['Edit the Scribe', 'agents'], ['Connect email, GitHub and other accounts', 'connections'], ['Password manager', 'connections'],
  ['Never pick a model automatically', 'rules'], ['Switching provider', 'rules'], ['Usage limit', 'rules'], ['Which AI each agent may use', 'rules'], ['Usage and reset times', 'spending'], ['Spending cap', 'spending'], ['Where your sign-in lives', 'spending'],
  ['Graph colours', 'graph'], ['Colour source (Obsidian, folder, tag)', 'graph'], ['Dot size', 'graph'], ['Link lines', 'graph'], ['Group names', 'graph'], ['Turn panels on or off', 'plugins'], ['Community plugins', 'plugins'],
  ['Search shortcut', 'shortcuts'], ['New chat shortcut', 'shortcuts'], ['Conversation shortcut', 'shortcuts'], ['Ingest shortcut', 'shortcuts'], ['Stop shortcut', 'shortcuts'],
  ['Voice and answers', 'talk'], ['Hey Zero wake word', 'talk'], ['Microphone', 'talk'], ['Interface size', 'general'], ['Speak replies when the chat is closed', 'general'], ['Push to talk', 'talk'], ['Pop-up alerts', 'alerts'], ['Phone alerts', 'alerts'], ['Alert sound', 'alerts'], ['Quiet hours', 'alerts'],
  ['Local-only notes and folders', 'vault'], ['Orchestrator instructions (ORCHESTRATOR.md)', 'vault'], ['Keep full transcripts', 'vault'], ['Open another vault', 'vault']]
const TIERS: Record<string, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' }

type Info = { path: string; name: string; fixed: boolean; service: boolean; sample: boolean; vaults: { path: string; name: string }[]; rules: boolean; agents: { id: string; name: string; about: string; file: string; on: boolean; allowed: boolean }[]; models: string[] }
type Props = { hub: HubApi; brain: Brain; start: Tab; close: () => void; reload: () => void; edit: (path: string) => void; covered: boolean }

const Row = ({ name, about, children, tag }: { name: React.ReactNode; about?: React.ReactNode; children?: React.ReactNode; tag?: string }) =>
  <div className="srow"><span className="grow"><b>{name}{tag && <small>{tag}</small>}</b>{about && <span>{about}</span>}</span>{children}</div>
/** Saved when you let go, so dragging doesn't write every step. */
function Speed({ value, set }: { value: number; set: (v: number) => void }) {
  const [v, show] = useState(value)
  useEffect(() => show(value), [value])
  const done = () => { if (v !== value) set(v) }
  return <><input type="range" aria-label="Speaking speed" min={0.7} max={1.6} step={0.05} value={v} onChange={e => show(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} /><span className="mono">{v.toFixed(2)}×</span></>
}
/** Kept on this device: a phone and a desk computer can differ. */
function WakeSwitch() {
  const [on, set] = useState(() => localStorage.getItem('zer0.wake') === '1')
  return <Toggle label="Listen for “Hey Zero”" on={on} set={v => { localStorage.setItem('zer0.wake', v ? '1' : ''); set(v) }} />
}

export default function Settings({ hub, brain, start, close, reload, edit, covered }: Props) {
  const s = hub.state!.settings, usage = hub.state!.usage, save = hub.save
  const [q, setQ] = useState(''), [tab, setTab] = useState<Tab>(start), [info, setInfo] = useState<Info | null>(null)
  const [claude, setClaude] = useState<Claude | null>(null)
  const page = useRef<HTMLElement>(null)
  const load = () => api<Info>('/api/settings').then(setInfo, (e: Error) => hub.notify("Couldn't load everything", e.message, { bad: true }))
  const check = () => api<Claude>('/api/claude').then(setClaude, () => setClaude({ signedIn: false }))
  useEffect(() => { load(); check() }, []) // eslint-disable-line
  useEffect(() => { if (!covered) load() }, [covered]) // eslint-disable-line
  const go = (id: Tab, smooth = true) => { const el = page.current?.querySelector<HTMLElement>('#' + id); if (el) page.current!.scrollTo({ top: el.offsetTop - 32, behavior: smooth && !matchMedia('(prefers-reduced-motion:reduce)').matches ? 'smooth' : 'instant' }) }
  useEffect(() => { go(start, false) }, [start]) // eslint-disable-line
  const watch = () => {
    const at = page.current!.scrollTop + 120
    setTab([...TABS].reverse().find(([id]) => (page.current!.querySelector<HTMLElement>('#' + id)?.offsetTop ?? 0) <= at)?.[0] ?? 'general')
  }
  const words = q.trim().toLowerCase(), names = Object.fromEntries(TABS) as Record<Tab, string>
  const hits = words ? FIND.filter(([n, t]) => words.split(/\s+/).every(w => (n + ' ' + names[t]).toLowerCase().includes(w))) : []
  const fail = (title: string) => (e: Error) => hub.notify(title, e.message, { bad: true })
  const openFile = (what: string) => api<{ path: string }>('/api/open/' + what, 'POST').then(r => edit(r.path), fail("Couldn't open it"))

  return <div className="settings">
    <nav aria-label="Settings">
      <button className="backlink" onClick={close}>← Back to the brain</button>
      <div className="logo small0">ZER0</div>
      <label className="find"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8b93a7" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg><input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setQ('') }} placeholder="Search settings" aria-label="Search settings" /></label>
      {!words && TABS.map(([id, name]) => <button key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>{name}</button>)}
      {words && <><div className="cap pad">{hits.length ? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}` : 'No settings match'}</div>
        {hits.map(([n, t]) => <button key={n} className="tab hit" onClick={() => go(t)}>{n}<span>{names[t]}</span></button>)}</>}
    </nav>
    <main ref={page} className="spage" onScroll={watch}>
      <General s={s} save={save} hub={hub} service={!!info?.service} />
      <section id="providers"><h1>Providers</h1><p>The AIs ZER0 can use. Claude is the only one for now, so it's also the orchestrator: every prompt goes to it.</p>
        <div className="stack">
          <div className="box lit"><div className="srow bare"><span className="grow"><b>Claude<small>{!claude ? 'Checking…' : !claude.signedIn ? 'Not connected' : claude.mode === 'plan' ? `Your ${cap(claude.plan ?? 'Claude')} plan · Signed in` : 'API key · Connected'}</small></b><span className="mono">Opus · Sonnet · Haiku</span></span>
            <span className="barlab">{s.pill ? 'In the top bar' : 'Hidden'}</span><Toggle label="Show Claude in the top bar" on={s.pill} set={pill => save({ pill })} /><span className="chip on">Orchestrator</span></div>
            {claude && (!claude.signedIn || claude.mode === 'api') && <ConnectClaude status={claude} check={check} />}</div>
          {[['ChatGPT', 'By API key'], ['Gemini', 'By API key'], ['Qwen', 'Local, on your own computer']].map(([n, how]) => <div key={n} className="box faint"><div className="srow bare"><span className="grow"><b>{n}<small>{how}</small></b></span><span className="later">Later</span></div></div>)}
        </div></section>
      <AgentsPage s={s} save={save} hub={hub} openFile={openFile} edit={edit} covered={!!covered} />
      <ConnectionsPage hub={hub} />
      <Rules s={s} save={save} info={info} load={load} fail={fail} billed={usage?.plan === 'api'} />
      <section id="spending"><h1>Usage & spending</h1><p>{claude?.mode === 'plan' && PLAN ? PLAN.spending : 'Your API key is billed for each use. The number below is an estimate from Claude Code; your bill is in the Claude Console.'}</p>
        {claude?.mode !== 'plan' && <><div className="box"><div className="srow"><span className="grow"><b>Claude · this month</b><span>Chats, filing, learning and agents together</span></span><span>{dollars(usage?.spent)}</span></div></div>
          <div className="cards"><div className="tile"><b>Set a spend limit</b><span>ZER0 has no cap of its own. Set a monthly limit in the <a href="https://platform.claude.com/settings/limits" target="_blank" rel="noreferrer">Claude Console</a>.</span></div>
            <div className="tile"><b>Where your key lives</b><span>In a file only ZER0 can read, on the computer it runs on. Never in the vault or in a backup.</span></div></div></>}
        {claude?.mode === 'plan' && PLAN && <><div className="box">
          {(['five_hour', 'seven_day'] as const).map(k => { const l = usage?.limits[k], when = resets(l?.resets, true), p = when ? Math.round(l?.percent ?? 0) : 0
            return <div className="srow" key={k}><span className="grow"><b>Claude · {k === 'five_hour' ? '5-hour limit' : 'weekly limit'}</b><span>{!usage ? 'Not known yet' : when ? `Resets ${when}` : 'Not started'}</span></span>
              <span className="use"><span>{p}%</span><i><b style={{ width: Math.min(100, p) + '%', background: p >= s.limit_percent ? '#f87171' : p >= 60 ? '#f5a524' : '#3ecf8e' }} /></i></span></div> })}
        </div>
        <div className="cards"><div className="tile"><b>Warnings</b><span>ZER0 acts at {s.limit_percent}% of either limit. Change what it does in Rules.</span></div>
          <div className="tile"><b>Where your sign-in lives</b><span>{PLAN.lives}</span></div></div></>}</section>
      <GraphPage s={s} save={save} brain={brain} reload={reload} />
      <section id="plugins"><h1>Plugins & layout</h1><p>Every panel is a plugin. Turn one off here, or add your own.</p><div className="cap">Core panels</div>
        <div className="panelgrid">{([['graph', 'Graph view', 'The brain, centre of the screen. Off shows the list'], ['chat', 'Chat bar', 'Text box, attach, dictate'], ['agents', 'Agents panel', 'What each agent is doing'], ['activity', 'Activity log', 'Live feed of Log.md'], ['usage', 'Usage meter', 'Limits and reset times'], ['router', 'Router card', 'Provider, model and effort']] as const).map(([id, n, d]) => {
          const core = id === 'graph' || id === 'chat', on = core ? !s.hidden.includes(id) : s.layout.some(x => x[0] === id)
          return <Row key={id} name={n} about={d}><Toggle label={n} on={on} set={v => save(core ? { hidden: v ? s.hidden.filter(x => x !== id) : [...s.hidden, id] } : { layout: v ? [...s.layout, [id, id === 'usage' ? 'L' : 'R']] : s.layout.filter(x => x[0] !== id) })} /></Row> })}</div>
        <div className="tip"><Layout /><span>Where each panel goes is set on the dashboard: click the layout button (top right of the brain), then drag sections around.</span></div>
        <CommunityPanels s={s} save={save} hub={hub} /></section>
      <Shortcuts s={s} save={save} />
      <section id="talk"><h1>Talk & listen</h1><p>How you talk to ZER0 and how answers come back. Speech is worked out on the computer ZER0 runs on; no audio goes anywhere else.</p>
        <div className="cap">Answers</div><Cards value={s.reply} set={reply => save({ reply })} options={REPLIES} /><div className="cap">Voice</div><div className="box"><Row name="Speaking voice" about="Pick one to hear it. All are Kokoro voices."><VoicePick value={s.voice} set={voice => { save({ voice }); speak('Hi, this is how I sound.', 'sample', { voice }).catch(e => hub.notify('Voice', e.message, { bad: true })) }} /><button type="button" className="btn quiet mini" onClick={() => speak('Hi, this is how I sound.', 'sample', { voice: s.voice }).catch(e => hub.notify('Voice', e.message, { bad: true }))}>Play</button></Row><Row name="Speaking speed" about="1× is normal. Press Play above to hear it."><Speed value={s.speed} set={speed => save({ speed })} /></Row></div>
        <div className="cap">Wake word</div><div className="box"><Row name="Listen for “Hey Zero”" about="Say it, then your request. On this device only, while ZER0 is open on screen."><WakeSwitch /></Row></div>
        <div className="cap">Input</div><div className="cards two2"><MicTest /><div className="tile"><b>Push to talk</b><span>Change it in Keyboard shortcuts.</span><button className="btn quiet mini mono" onClick={() => go('shortcuts')}>{s.keys.talk}</button></div></div></section>
      <Alerts s={s} save={save} hub={hub} />
      <VaultPage s={s} save={save} hub={hub} brain={brain} info={info} openFile={openFile} />
    </main>
  </div>
}

type Part = { s: S; save: HubApi['save'] }

function General({ s, save, hub, service }: Part & { hub: HubApi; service: boolean }) {
  const [size, setSize] = useState(scale)
  const [open, setOpen] = useState(false), [old, setOld] = useState(''), [fresh, setFresh] = useState(''), [again, setAgain] = useState(''), [error, setError] = useState('')
  const change = (e: React.FormEvent) => {
    e.preventDefault()
    if (fresh !== again) return setError("The two new passwords don't match.")
    api('/api/password', 'PUT', { old, new: fresh }).then(() => { setOpen(false); setOld(''); setFresh(''); setAgain(''); setError(''); hub.notify('Password changed', 'Every other device is signed out.') }, (x: Error) => setError(x.message))
  }
  return <section id="general"><h1>General</h1><p>How ZER0 runs.</p>
    <div className="cap">Models</div><div className="box"><Row name="Pick the model automatically" about="Judges how hard each prompt is. Naming a model in a prompt always wins.">
      {s.model && <select aria-label="Model to use" value={s.model} onChange={e => save({ model: e.target.value })}>{Object.entries(TIERS).map(([k, n]) => <option key={k} value={k}>Always {n}</option>)}</select>}
      <Toggle label="Pick the model automatically" on={!s.model} set={on => save({ model: on ? null : 'sonnet' })} /></Row></div>
    <div className="cap">Voice</div><div className="box"><Row name="Speak replies when the chat is closed" about="With Auto or Voice picked, the whole answer is read aloud. Off keeps ZER0 quiet until you open the chat.">
      <Toggle label="Speak replies when the chat is closed" on={s.speak_closed} set={on => save({ speak_closed: on })} /></Row></div>
    <div className="cap">Display</div><div className="box"><Row name="Interface size" about="Makes text and controls smaller or larger, on this device only.">
      <select aria-label="Interface size" value={size} onChange={e => { const n = Number(e.target.value); setSize(n); applyScale(n) }}>{SIZES.map(([n, name]) => <option key={n} value={n}>{name} ({Math.round(n * 100)}%)</option>)}</select></Row></div>
    <div className="cap">Background</div><div className="box"><Row name="Run in the background" about="ZER0 is a small server, so answers and filing carry on when this page is closed."><span className="later">Always on</span></Row>
      <Row name="Start with the computer" about={service ? 'ZER0 starts with this server.' : 'Works when ZER0 is installed on a server.'}><span className="later">{service ? 'Always on' : 'Not here'}</span></Row></div>
    <div className="cap">ZER0 password</div><div className="box"><Row name="Password" about="Changing it signs out every other device."><button className="btn quiet mini" onClick={() => setOpen(!open)}>{open ? 'Cancel' : 'Change'}</button></Row>
      {open && <form className="pw" onSubmit={change}><input type="text" name="username" autoComplete="username" value="owner" readOnly hidden /><input type="password" aria-label="Current password" placeholder="Current password" required autoComplete="current-password" value={old} onChange={e => setOld(e.target.value)} />
        <input type="password" aria-label="New password" placeholder="New password" required minLength={8} autoComplete="new-password" value={fresh} onChange={e => setFresh(e.target.value)} /><input type="password" aria-label="New password again" placeholder="New password again" required autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} />
        <button className="btn blue strong">Save</button>{error && <span role="alert" className="bad">{error}</span>}</form>}</div>
  </section>
}

function Rules({ s, save, info, load, fail, billed }: Part & { info: Info | null; load: () => void; billed: boolean; fail: (t: string) => (e: Error) => void }) {
  const [adding, setAdding] = useState(false)
  return <section id="rules"><h1>Rules</h1><p>Hard rules. The app enforces these in code, so no model can skip them. Judgment rules live in <code>ORCHESTRATOR.md</code> in your vault.</p><div className="stack">
    <div className="box solo"><b>Never pick automatically</b><span>Models ZER0 may not choose by itself. Naming one in a prompt still works, except Fable: it costs much more than the others, so it stays off.</span>
      <div className="chips">{s.never.map(m => <span className="chip" key={m}>{cap(m)}<small>Claude</small>{m !== 'fable' && <button aria-label={`Allow ${cap(m)}`} onClick={() => save({ never: s.never.filter(x => x !== m) })}>×</button>}</span>)}<button className="chip add" aria-expanded={adding} onClick={() => setAdding(!adding)}>+ Add model</button></div>
      {adding && <div className="addbox"><span>From ZER0's model list, only for the AI you've connected (Claude).</span><div className="chips">{Object.entries(TIERS).reverse().map(([k, n]) => { const on = s.never.includes(k); return <button key={k} className={'chip pickc' + (on ? ' on' : '')} aria-pressed={on} onClick={() => save({ never: on ? s.never.filter(x => x !== k) : [...s.never, k] })}>{n}</button> })}</div></div>}</div>
    <div className="box"><Row name="Switching provider" about="ZER0 picks the model and effort; who picks the provider?"><select aria-label="Switching provider" value="c" onChange={() => {}}><option value="c">By command only ("switch to …")</option><option disabled>ZER0 may suggest, I confirm (needs a second AI)</option></select></Row></div>
    {!billed && <div className="box"><Row name="Near a usage limit" about="When Claude passes this much of its 5-hour or weekly limit. Automatic filing pauses at the same point.">
      <select aria-label="Limit" value={s.limit_percent} onChange={e => save({ limit_percent: Number(e.target.value) })}>{[80, 90, 95].map(n => <option key={n} value={n}>{n}%</option>)}</select>
      <select aria-label="What to do" value={s.limit_action} onChange={e => save({ limit_action: e.target.value })}><option value="warn">Warn and recommend a smaller model</option><option value="drop">Drop one tier</option><option value="orchestrator">Use the smallest model</option><option value="ask">Stop and ask me</option></select></Row></div>}
    <div className="box solo"><b>Which AI each agent may run on</b><span>Your ticks are saved into that agent's file in <code>agents/</code>, and the app blocks the rest. Without a tick, the Librarian hands Claude no notes and the Scribe files nothing.</span>
      <div className="grid cap"><span>Agent</span><span>Claude</span></div>
      {info?.agents.map(a => <label className="grid" key={a.id}><span><b>{a.name}</b><span className="mono">{a.file}</span></span><input type="checkbox" aria-label={`${a.name} on Claude`} checked={a.allowed} onChange={e => api('/api/agents/' + a.id, 'PUT', { allowed: e.target.checked }).then(load, fail('Not saved'))} /></label>)}</div>
  </div></section>
}

function GraphPage({ s, save, brain, reload }: Part & { brain: Brain; reload: () => void }) {
  const [g, setG] = useState(s.graph), [spot, setSpot] = useState<string | null>(null), wait = useRef(0), last = useRef(s.graph)
  const send = (n: S['graph'], now = false) => { last.current = n; setG(n); clearTimeout(wait.current); wait.current = window.setTimeout(() => { wait.current = 0; save({ graph: n }).then(reload) }, now ? 0 : 350) }
  useEffect(() => { if (!wait.current) setG(s.graph) }, [s.graph])
  useEffect(() => () => { if (wait.current) { clearTimeout(wait.current); save({ graph: last.current }).then(reload) } }, []) // eslint-disable-line
  const shown = useMemo(() => ({ ...brain, groups: brain.groups.map(x => ({ ...x, color: g.colors[`${g.source}|${x.id}`] ?? x.color })) }), [brain, g])
  const lit = useMemo(() => spot ? new Set(brain.notes.filter(n => n.group === spot).map(n => n.path)) : null, [brain, spot])
  const none = useMemo(() => new Set<string>(), [])
  return <section id="graph" className="wide"><div className="headrow"><div><h1>Graph & colours</h1><p>Changes show on your brain as you make them.</p></div>
    <div className="group big">{([['obsidian', 'From Obsidian'], ['folder', 'By folder'], ['tag', 'By tag'], ['off', 'One colour']] as const).map(([id, n]) => <button key={id} aria-pressed={g.source === id} className={g.source === id ? 'lit' : ''} onClick={() => { setSpot(null); send({ ...g, source: id }, true) }}>{n}</button>)}</div></div>
    <div className="graphrow"><div className="preview">{brain.notes.length > 0 && <Graph brain={shown} hidden={none} matches={lit} selected={null} open={() => {}} look={g} still />}<span>Click a group on the right to spotlight it</span></div>
      <div className="stack side"><div className="box groups">{shown.groups.map(x => <div key={x.id} className={spot === x.id ? 'on' : ''}><input type="color" aria-label={`Colour of ${x.name}`} value={x.color} onChange={e => send({ ...g, colors: { ...g.colors, [`${g.source}|${x.id}`]: e.target.value } })} />
          <button aria-pressed={spot === x.id} onClick={() => setSpot(spot === x.id ? null : x.id)}><span className="grow cut">{x.name}</span><span className="mono">{x.count}</span></button></div>)}</div>
        <div className="box sliders"><label>Dot size<input type="range" min="60" max="180" value={g.size} onChange={e => send({ ...g, size: +e.target.value })} /></label><label>Link lines<input type="range" min="0" max="60" value={g.line} onChange={e => send({ ...g, line: +e.target.value })} /></label><label>Group names<input type="checkbox" checked={g.names} onChange={e => send({ ...g, names: e.target.checked })} /></label></div>
        <button className="btn quiet" onClick={() => { setSpot(null); send({ source: g.source, colors: {}, size: 100, line: 22, names: true }, true) }}>Reset colours and display</button></div></div></section>
}

function Shortcuts({ s, save }: Part) {
  const [rec, setRec] = useState<string | null>(null), [warn, setWarn] = useState('')
  const press = (id: string) => (e: React.KeyboardEvent) => {
    if (rec !== id) return
    e.preventDefault(); e.stopPropagation()
    const c = combo(e)
    if (!c) return
    if (c === 'Esc' && id !== 'stop') return setRec(null)
    if (!/Ctrl|Alt|^F\d+$|^Esc$/.test(c)) return setWarn('Use Ctrl or Alt, or a function key, so typing still works.')
    setRec(null)
    if (TAKEN.includes(c)) return setWarn(`Browsers keep ${c} for themselves. Pick another.`)
    const clash = KEY_LIST.find(([o]) => o !== id && s.keys[o] === c)
    setWarn(clash ? `${c} is also used by "${clash[1]}". Change one of them.` : '')
    save({ keys: { ...s.keys, [id]: c } })
  }
  return <section id="shortcuts"><div className="headrow"><div><h1>Keyboard shortcuts</h1><p>Click a shortcut, then press the keys you want. Esc cancels.</p></div><button className="btn quiet" onClick={() => { setRec(null); setWarn(''); save({ keys: KEYS }) }}>Reset to defaults</button></div>
    {warn && <div className="warnbox" role="alert">{warn}</div>}
    <div className="box">{KEY_LIST.map(([id, n, d]) => <Row key={id} name={n} about={d}><button className={'keycap' + (rec === id ? ' rec' : '')} aria-label={`${n}: ${s.keys[id]}. Click to change`} onClick={() => { setRec(id); setWarn('') }} onKeyDown={press(id)} onBlur={() => setRec(r => r === id ? null : r)}>{rec === id ? 'Press keys…' : s.keys[id]}</button></Row>)}</div></section>
}

function Alerts({ s, save, hub }: Part & { hub: HubApi }) {
  const set = (k: keyof S['alerts']) => (on: boolean) => {
    save({ alerts: { ...s.alerts, [k]: on } })
    if (k === 'sound' && on) chime()
    if (k === 'pop' && on) allow()
  }
  const [allowed, setAllowed] = useState(() => 'Notification' in window ? Notification.permission : 'denied')
  const allow = () => { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().then(setAllowed, () => hub.notify('Not turned on', "This browser doesn't allow notifications here.")) }
  return <section id="alerts"><h1>Alerts</h1><p>How ZER0 gets your attention.</p><div className="cap">Where</div>
    <div className="box"><Row name="Pop-ups on this computer" about={<>A card in the corner of ZER0, and a system notification when ZER0 is in the background. {s.alerts.pop && allowed === 'default' && <button className="link" onClick={allow}>Allow system notifications</button>}{allowed === 'denied' && 'Your browser blocks system notifications for this page.'}</>}><Toggle label="Pop-ups" on={s.alerts.pop} set={set('pop')} /></Row>
      <PhoneAlerts hub={hub} /><Row name="Sound" about="A short chime with each alert"><Toggle label="Sound" on={s.alerts.sound} set={set('sound')} /></Row></div>
    <div className="cap">When</div><div className="box">{([['needs', 'An agent needs you', 'Approvals, questions, anything blocking it. The card always shows on the dashboard', '#f5a524'], ['fail', 'Something failed', 'An agent or provider stopped with an error', '#ef4444'], ['usage', 'Usage near the limit', 'Claude passes your limit in Rules', '#f5a524'], ['done', 'An agent finished', 'Scribe filings, with Undo. Off keeps them in Activity only', '#3ecf8e']] as const).map(([k, n, d, c]) =>
      <div className="srow" key={k}><span className="dot8" style={{ background: c }} /><span className="grow"><b>{n}</b><span>{d}</span></span><Toggle label={n} on={s.alerts[k]} set={set(k)} /></div>)}</div>
    <div className="box gap"><Row name="Quiet hours" about={'Alerts wait until morning. "Needs you" still shows on the dashboard.'}><select aria-label="Quiet hours" value={s.quiet} onChange={e => save({ quiet: e.target.value })}><option value="">Off</option><option value="22-7">10 PM to 7 AM</option><option value="23-6">11 PM to 6 AM</option></select></Row></div></section>
}

function VaultPage({ s, save, hub, brain, info, openFile }: Part & { hub: HubApi; brain: Brain; info: Info | null; openFile: (w: string) => void }) {
  const [adding, setAdding] = useState(false), [q, setQ] = useState(''), [other, setOther] = useState(false), [choice, setChoice] = useState<Choice>({ ...NEW, kind: 'open' }), [busy, setBusy] = useState(false), [brains, setBrains] = useState('')
  const all = useMemo(() => {
    const dirs = new Set<string>()
    brain.notes.forEach(n => { const p = n.path.split('/'); for (let i = 1; i < p.length; i++) dirs.add(p.slice(0, i).join('/') + '/') })
    return [...[...dirs].sort(), ...brain.notes.map(n => n.path)]
  }, [brain])
  const taken = new Set(s.local_only.map(x => x.toLowerCase())), found = all.filter(p => p.toLowerCase().includes(q.trim().toLowerCase()) && !taken.has(p.replace(/\/$/, '').toLowerCase())).slice(0, 40)
  const isFolder = (r: string) => all.includes(r + '/')
  const open = (body: object) => { setBusy(true); api('/api/vault', 'POST', body).then(() => location.reload(), (e: Error) => { setBusy(false); hub.notify("Couldn't open it", e.message, { bad: true }) }) }
  useEffect(() => { if (other) api<{ brains: string }>('/api/setup').then(x => setBrains(x.brains), () => {}) }, [other])
  return <section id="vault"><h1>Vault</h1><p>The brain every AI shares. It stays open between launches, so you never attach it by hand.</p><div className="stack">
    <div className="box lit"><Row name={info?.name ?? brain.vault} about={<span className="mono">{info?.path}</span>}><span className="chip on soft">{info?.sample ? 'Made-up sample notes' : 'Open · opens on launch'}</span></Row></div>
    {info?.vaults.map(v => <div className="box" key={v.path}><Row name={v.name} about={<span className="mono">{v.path}</span>}><button className="btn quiet mini" disabled={busy || info.fixed} onClick={() => open({ kind: 'open', path: v.path, private: [] })}>Open</button></Row></div>)}
    <div className="box"><Row name="Orchestrator instructions" about="Judgment rules the orchestrator reads before every chat"><button className="btn quiet mini mono" onClick={() => openFile('orchestrator')}>ORCHESTRATOR.md</button></Row></div>
    <div className="box solo"><b className="lockb"><Lock />Local only</b><span>These are never sent to any AI outside this computer, so for now no AI reads them. You can also flag a single note from its window.</span>
      <div className="chips">{s.local_only.map(r => <span className="chip mono" key={r}>{r}{isFolder(r) && '/'}<button aria-label={`Stop keeping ${r} local only`} onClick={() => save({ local_only: s.local_only.filter(x => x !== r) })}>×</button></span>)}<button className="chip add" aria-expanded={adding} onClick={() => setAdding(!adding)}>+ Add note or folder</button></div>
      {adding && <div className="addbox"><input autoFocus aria-label="Find a note or folder" placeholder="Find a note or folder" value={q} onChange={e => setQ(e.target.value)} />
        <div className="folderlist">{found.map(p => <button key={p} onClick={() => save({ local_only: [...s.local_only, p.replace(/\/$/, '')] })}><span className="grow cut">{p}</span>{p.endsWith('/') && <em>folder</em>}</button>)}{!found.length && <div className="dim pad">Nothing matches.</div>}</div></div>}</div>
    <Backup hub={hub} />
    <div className="box"><Row name="Keep full transcripts" about="Also save the full chat, word for word, in Archive/Chats when you delete it. Same setting as the checkbox in Delete chat."><Toggle label="Keep full transcripts" on={s.keep_transcript} set={keep_transcript => save({ keep_transcript })} /></Row></div>
    {info?.fixed ? <div className="note1">The vault is set by ZER0_VAULT on this computer, so it can't be changed here.</div>
      : !other ? <button className="dash slim" onClick={() => setOther(true)}>+ Open another vault</button>
      : <div className="box solo"><b>Open another vault</b><span>Chats and filings stay with the vault they belong to. They come back when you open it again.</span><VaultChoice value={choice} set={setChoice} brains={brains} />
        <div className="acts end"><button className="btn quiet" onClick={() => setOther(false)}>Cancel</button><button className="btn blue strong" disabled={busy || !ready(choice)} onClick={() => open(vaultBody(choice))}>{busy ? 'Opening…' : 'Open this vault'}</button></div></div>}
  </div></section>
}
