import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { dollars } from './bits'
import { api, type Brain } from './api'
import { Ask, ChatPanel, FailedCard, FiledAlert, ReceiptWindow, Rich, undo, WaitingList } from './Chat'
import Graph from './Graph'
import { cap, clock, resets, useHub, useThread, type Attached, type Settings as Prefs } from './hub'
import { Bubble, Gear, Grip, Help, Layout, Lock, Mic, NoWifi, Out, Send, Stop, Updown } from './icons'
import { combo, KEYS } from './keys'
import { ping, pops } from './alerts'
import { AgentCards, BriefingAlert, BriefingWindow, NewAgentWindow, useAgents } from './Agents'
import NoteWindow from './NoteWindow'
import { HelpMenu, Tour } from './Help'
import { AddVault, VaultMenu } from './VaultMenu'
import { copyText } from './MessageActions'
import { PanelFrame, usePanels } from './Panels'
import Phone, { usePhone, type Screen } from './Phone'
import { renew } from './push'
import { speak, stopSpeaking, unlockSound, useDictation, useSpeaking, useWake } from './voice'
import Wave from './Wave'
import Settings, { type Tab } from './Settings'

const NAMES = { search: 'Search', view: 'View', filters: 'Filters', usage: 'Usage meter', router: 'Router card', agents: 'Agents', activity: 'Activity log' }
type Id = keyof typeof NAMES | `plugin:${string}`
type Side = 'L' | 'R'
type Sections = [Id, Side][]
const HOME: Sections = [['search', 'L'], ['view', 'L'], ['filters', 'L'], ['usage', 'L'], ['router', 'R'], ['agents', 'R'], ['activity', 'R']]

function stored<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? '') as T } catch { return fallback }
}

export default function Dashboard() {
  const [brain, setBrain] = useState<Brain | null>(null)
  const [problem, setProblem] = useState('')
  const [claude, setClaude] = useState<boolean | null>(null)
  const [hidden, setHidden] = useState(new Set<string>())
  const [q, setQ] = useState('')
  const [found, setFound] = useState<{ q: string; paths: string[] } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [dragged, setDragged] = useState<Id | null>(null)
  const hub = useHub(), st = hub.state
  // Settings live on the server. The last known ones avoid a flicker while it connects.
  const [last0] = useState(() => stored<Partial<Prefs>>('zer0.settings', {}))
  const prefs = st?.settings, look = prefs ?? last0
  useEffect(() => { if (prefs) localStorage.setItem('zer0.settings', JSON.stringify({ layout: prefs.layout, view: prefs.view, hidden: prefs.hidden, graph: prefs.graph })) }, [prefs])
  const secs = (look.layout ?? HOME) as Sections, setSecs = (layout: Sections) => { hub.save({ layout }) }
  const noGraph = !!look.hidden?.includes('graph'), noChat = !!look.hidden?.includes('chat')
  const mode = noGraph ? 'list' : look.view ?? 'graph', setMode = (view: 'graph' | 'list') => { hub.save({ view }) }
  const keys = prefs?.keys ?? KEYS
  const [settings, setSettings] = useState<Tab | null>(null)
  const [briefing, setBriefing] = useState(false)
  const [help, setHelp] = useState(false), [tour, setTour] = useState(false), [adding, setAdding] = useState(false)
  const [cur, setCur] = useState<string | null>(null)
  const phone = usePhone(), [screen, setScreen] = useState<Screen>(() => location.hash === '#need' ? 'need' : 'brain')
  const [chatPanel, setChatOpen] = useState(false), chatOpen = phone ? screen === 'chats' : chatPanel
  const [reply, setReply] = useState(false)
  // The chat window stays a moment after closing, so it can slide back down.
  const [wasOpen, setWasOpen] = useState(chatOpen), [closing, setClosing] = useState(false)
  if (wasOpen !== chatOpen) { setWasOpen(chatOpen); setClosing(wasOpen && !phone) }
  useEffect(() => { if (!closing) return; const t = setTimeout(() => setClosing(false), 260); return () => clearTimeout(t) }, [closing])
  const [queue, setQueue] = useState(false)
  const [vaults, setVaults] = useState(false), [newVault, setNewVault] = useState<'new' | 'open' | null>(null)
  const closeVaults = useCallback(() => setVaults(false), [])
  // Clicking empty space closes the chat window, like the other pop-ups.
  useEffect(() => {
    if (!chatPanel || phone) return
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest('.panel, .chat, .corner, .shade, [aria-modal=true]')) setChatOpen(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [chatPanel, phone])
  const [receipt, setReceipt] = useState<{ chat: string; message: string; filing?: boolean } | null>(null)
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState<Attached[]>([])
  const [busy, setBusy] = useState(0)
  const [menu, setMenu] = useState(false)
  const [over, setOver] = useState(false)
  const pickFiles = useRef<HTMLInputElement>(null), pickFolder = useRef<HTMLInputElement>(null), box = useRef<HTMLTextAreaElement>(null)
  const revision = useRef(''), search = useRef<HTMLInputElement>(null), before = useRef<HTMLElement | null>(null)

  const load = useCallback(async () => {
    try {
      const b = await api<Brain | { same: true }>('/api/brain?revision=' + revision.current)
      if (!('same' in b)) { revision.current = b.revision; setBrain(b) }
      setProblem('')
    } catch (e) { setProblem((e as Error).message) }
  }, [])
  useEffect(() => { if (!settings) api<{ signedIn: boolean }>('/api/claude').then(s => setClaude(s.signedIn), () => setClaude(false)) }, [settings])
  useEffect(() => {
    load()
    renew()
    if (location.hash) history.replaceState(null, '', '/')
    const tapped = (e: MessageEvent) => { if (e.data === 'need') { setSettings(null); setOpen(null); setScreen('need') } }
    navigator.serviceWorker?.addEventListener('message', tapped)
    const t = setInterval(() => { if (!document.hidden) load() }, 5000) // picks up edits made in Obsidian
    return () => { clearInterval(t); navigator.serviceWorker?.removeEventListener('message', tapped) }
  }, [load])

  const filings = (st?.filings ?? []).filter(f => !f.undone).length
  useEffect(() => { load() }, [filings, load]) // show new notes at once

  const rules = JSON.stringify(prefs?.local_only)
  const hadRules = useRef(rules)
  useEffect(() => { if (hadRules.current !== undefined && hadRules.current !== rules) load(); hadRules.current = rules }, [rules]) // eslint-disable-line
  // Sound and system notifications, once for each new thing.
  const heard = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!st) return
    const now = [
      ...st.cards.map(c => ['c' + c.id, 'needs', 'ZER0 needs you', c.text] as const),
      ...st.failed.map(f => ['f' + f.message + f.time, 'fail', "That didn't work", f.text] as const),
      ...st.filings.filter(f => !f.seen && !f.undone).map(f => ['s' + f.id, 'done', 'Scribe filed a note', f.log] as const),
    ]
    const old = heard.current
    heard.current = new Set([...(old ?? []), ...now.map(n => n[0])])
    if (old) now.filter(n => !old.has(n[0])).forEach(([, kind, title, text]) => ping(st.settings, kind, title, text))
  }, [st])
  const usageNote = hub.notices.find(n => n.kind === 'usage')?.key
  useEffect(() => { const n = hub.notices.find(x => x.key === usageNote); if (n && prefs) ping(prefs, 'usage', n.title, n.text) }, [usageNote]) // eslint-disable-line

  // --- chat ---
  const row = st?.chats.find(c => c.id === cur) ?? null, run = cur ? st?.running[cur] : undefined
  const thread = useThread(row?.id ?? null, row?.updated)
  // Between the last word and the saved message arriving, keep showing what was streamed.
  const [ghost, setGhost] = useState(''), text = run?.text
  useEffect(() => { if (text) setGhost(text) }, [text])
  const fresh = !!thread && !!row && thread.updated >= row.updated
  useEffect(() => { if (fresh && !run) setGhost('') }, [fresh, run])
  const answer = run ? run.text : ghost || [...(thread?.messages ?? [])].reverse().find(m => m.who === 'zero')?.text || ''
  const asked = [...(thread?.messages ?? [])].reverse().find(m => m.who === 'you')
  const [unread, setUnread] = useState(false), was = useRef(false)
  useEffect(() => {
    const now = Object.keys(st?.running ?? {}).length > 0
    if (was.current && !now && !chatOpen && !reply) setUnread(true)
    was.current = now
  }, [st, chatOpen, reply])
  useEffect(() => { if (chatOpen || reply) setUnread(false) }, [chatOpen, reply])

  // --- voice ---
  const [voice, setVoice] = useState<{ hear: boolean; speak: boolean } | null>(null)
  useEffect(() => { api<{ hear: boolean; speak: boolean }>('/api/voice').then(setVoice, () => {}) }, [settings])
  const speaking = useSpeaking(), awaiting = useRef<{ chat: string; after: number } | null>(null)
  const chatOpenNow = useRef(chatOpen)
  chatOpenNow.current = chatOpen
  const voiceFail = (message: string) => hub.notify('Voice', message, { bad: true })
  const notReady = () => hub.notify('Dictation is not set up', 'The voice files are not on this computer yet. On a server, run: zer0 voice')
  const dict = useDictation((words, send) => { if (send) say(words); else { setDraft(d => (d.trim() ? d.trim() + ' ' : '') + words); setTimeout(() => box.current?.focus()) } }, voiceFail)
  const talk = (handsFree = false) => { unlockSound(); if (voice && !voice.hear) notReady(); else dict.start(handsFree) }
  const [wake, setWake] = useState(false)
  useEffect(() => setWake(localStorage.getItem('zer0.wake') === '1'), [settings])
  const [offerWake, setOfferWake] = useState(false), lastReply = useRef<string | null>(null)
  useEffect(() => {
    const now = prefs?.reply
    if (!now) return
    const was = lastReply.current, fromSetup = localStorage.getItem('zer0.askwake') === '1'
    lastReply.current = now
    if (now === 'text') return setOfferWake(false)
    const on = localStorage.getItem('zer0.wake') === '1', declined = localStorage.getItem('zer0.nowake') === '1'
    if ((fromSetup || (was !== null && was !== now)) && !on && !declined) setOfferWake(true)
  }, [prefs?.reply])
  const answerWake = (yes: boolean) => {
    setOfferWake(false); localStorage.removeItem('zer0.askwake')
    if (!yes) return localStorage.setItem('zer0.nowake', '1')
    localStorage.setItem('zer0.wake', '1'); setWake(true)
  }
  useWake(wake && !!voice?.hear && !noChat && !dict.on && !dict.finishing && speaking === null, command => { if (command) say(command); else talk(true) }, voiceFail)
  useEffect(() => {
    const wait = awaiting.current
    if (!wait || wait.chat !== cur || run || !fresh) return
    const last = [...(thread?.messages ?? [])].reverse().find(m => m.who === 'zero' || m.who === 'you')
    if (last?.who !== 'zero' || last.time < wait.after) return
    awaiting.current = null
    // With the chat window closed there's nothing to read, so it's spoken in full, or not at all if that's switched off.
    const closed = !chatOpenNow.current
    if (closed && !prefs?.speak_closed) return
    speak(last.text, wait.chat, { auto: !closed && prefs?.reply !== 'voice' }).catch(e => voiceFail(e.message))
  }, [thread, run, fresh, cur]) // eslint-disable-line

  const say = async (words: string, chat = cur) => {
    if ((!words.trim() && !files.length) || busy) return
    stopSpeaking()
    const speaks = !!voice?.speak && prefs?.reply !== 'text', after = Date.now() / 1000 - 5
    if (speaks) unlockSound()
    // A chat is finished after 10 quiet minutes, unless it's open on screen.
    const ingest = /^\W*(\w+[ ,]+){0,3}(ingest|file) (this|that|it)\b/i.test(words)
    if (!ingest && !chatOpen && row && !run && Date.now() / 1000 - row.updated > 600) chat = null
    setBusy(b => b + 1)
    try {
      const id = await hub.send(words, chat, files.map(f => f.id))
      setDraft(''); setFiles([])
      if (id) { awaiting.current = speaks ? { chat: id, after } : null; setGhost(''); setCur(id); setQueue(false); if (phone) setScreen('chats'); else if (!chatOpen) setReply(true) }
    } catch (e) { if ((e as Error).message) hub.notify('Not sent', (e as Error).message, { bad: true }) }
    setBusy(b => b - 1)
  }
  const attach = async (list: Iterable<File>) => {
    setMenu(false)
    const all = [...list], ok = all.filter(f => !/(^|\/)(\.|node_modules\/|__pycache__\/)/.test(f.webkitRelativePath || f.name)).slice(0, Math.max(0, 40 - files.length))
    if (ok.length < all.length) hub.notify('Some files were left out', 'Hidden files are skipped, and 40 is the most at once.')
    setBusy(b => b + 1)
    for (const f of ok) {
      try {
        const res = await fetch('/api/attach?name=' + encodeURIComponent(f.webkitRelativePath || f.name), { method: 'POST', body: f })
        const data = await res.json()
        if (!res.ok) throw new Error(data.detail)
        setFiles(x => [...x, data])
      } catch (e) { hub.notify(`Couldn't attach ${f.name}`, (e as Error).message, { bad: true }) }
    }
    setBusy(b => b - 1); box.current?.focus()
  }
  const newChat = () => { stopSpeaking(); awaiting.current = null; setCur(null); setReply(false); setGhost(''); if (phone) setScreen('chats'); else setTimeout(() => box.current?.focus()) }
  useEffect(() => {
    const query = q.trim()
    if (!query) return setFound(null)
    let stale = false
    const t = setTimeout(() => api<string[]>('/api/search?q=' + encodeURIComponent(query)).then(paths => { if (!stale) setFound({ q: query, paths }) }, () => {}), 180)
    return () => { stale = true; clearTimeout(t) }
  }, [q, brain])

  const show = useCallback((path: string | null) => {
    if (path) before.current ??= document.activeElement as HTMLElement
    setOpen(path)
    if (!path) { before.current?.focus?.(); before.current = null }
  }, [])
  // Whatever sits above the message box moves up when it grows.
  const bar = useCallback((form: HTMLFormElement | null) => {
    if (!form) return
    const o = new ResizeObserver(() => form.parentElement?.style.setProperty('--chat', form.offsetHeight + 'px'))
    o.observe(form)
    return () => o.disconnect()
  }, [])
  const key = useRef((_: KeyboardEvent) => {})
  key.current = e => {
    if (open || receipt || document.querySelector('[aria-modal=true]')) return
    const c = combo(e), hit = (id: string) => c === keys[id]
    if (!c) return
    if (c === 'Ctrl+/') { e.preventDefault(); return setSettings('shortcuts') }
    if (hit('settings')) { e.preventDefault(); return setSettings(v => v ? null : 'general') }
    if (settings) return
    if (hit('talk') && !noChat) { e.preventDefault(); if (!e.repeat && !dict.on) { held.current = true; talk() } return }
    if (hit('stop') && (dict.on || speaking !== null)) { e.preventDefault(); if (dict.on) dict.cancel(); stopSpeaking(); return }
    if (hit('stop')) {
      const id = run ? cur : Object.keys(st?.running ?? {})[0]
      if (menu) setMenu(false); else if (id) hub.act({ type: 'stop', chat: id }); else if (chatOpen) setChatOpen(false); else setReply(false)
      if (c !== 'Esc') e.preventDefault()
    }
    const does: Record<string, () => void> = {
      newchat: newChat, chat: () => setChatOpen(v => !v), layout: () => setEditing(v => !v), view: () => { if (!noGraph) setMode(mode === 'graph' ? 'list' : 'graph') },
      ingest: () => hub.send('ingest this', cur, []).catch(x => hub.notify('Not filed', x.message, { bad: true })),
      palette: () => { if (!secs.some(x => x[0] === 'search')) setSecs([['search', 'L'], ...secs]); setTimeout(() => search.current?.focus()) },
    }
    const id = Object.keys(does).find(hit)
    if (id) { e.preventDefault(); does[id]() }
  }
  useEffect(() => { const f = (e: KeyboardEvent) => key.current(e); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f) }, [])
  // Push to talk: letting go of any of its keys stops.
  const held = useRef(false), release = useRef(() => {})
  release.current = () => { if (held.current) { held.current = false; dict.stop(false) } }
  useEffect(() => { const f = () => release.current(); window.addEventListener('keyup', f); window.addEventListener('blur', f); return () => { window.removeEventListener('keyup', f); window.removeEventListener('blur', f) } }, [])

  // Titles match at once; matches inside the text arrive from the server a moment later.
  const matches = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!brain || !words.length) return null
    const set = new Set(brain.notes.filter(n => words.every(w => n.path.toLowerCase().includes(w))).map(n => n.path))
    if (found?.q === q.trim()) found.paths.forEach(p => set.add(p))
    return set
  }, [brain, q, found])
  const rows = useMemo(() => {
    if (!brain) return []
    const order = new Map(brain.groups.map((g, i) => [g.id, i]))
    const hub = (n: Brain['notes'][0]) => n.title.toLowerCase() === n.group
    return brain.notes.filter(n => !hidden.has(n.group) && (!matches || matches.has(n.path)))
      .sort((a, b) => order.get(a.group)! - order.get(b.group)! || Number(hub(b)) - Number(hub(a)) || a.title.localeCompare(b.title))
      .map(n => ({ ...n, hub: hub(n), g: brain.groups[order.get(n.group)!] }))
  }, [brain, hidden, matches])

  const mine = useAgents(`${settings}${prefs?.agents_off}${prefs?.agents_on}`)
  const mods = usePanels(`${settings}${prefs?.layout.length}`)
  const closeHelp = useCallback(() => setHelp(false), [])
  if (!brain) return <div className="door"><h1 className="logo big">ZER0</h1>{problem && <div className="doorbox"><div role="alert">{problem}</div><button className="primary" onClick={load}>Try again</button></div>}</div>

  const empty = brain.notes.length === 0
  const openAgent = (id: string) => api<{ path: string }>('/api/open/' + id, 'POST').then(r => show(r.path), (e: Error) => hub.notify("Couldn't open it", e.message, { bad: true }))
  const today = new Date().toLocaleDateString('en-CA')
  const morning = !!prefs && pops(prefs, 'done') && st?.briefing.date === today && !st.briefing.seen && !briefing && mine.agents.some(a => a.id === 'daily-briefing' && a.on)
  const hear = () => { unlockSound(); setBriefing(true); api<{ spoken: string }>('/api/briefing').then(b => speak(b.spoken, 'briefing')).catch((e: Error) => hub.notify('Voice', e.message, { bad: true })) }
  const briefAlert = morning && <BriefingAlert read={() => setBriefing(true)} listen={hear} />
  const lastRoute = st?.receipts.find(r => !r.filing), [, model, effort] = (lastRoute?.route ?? '').replace(' effort', '').split(' · ')
  const percent = Math.max(0, ...Object.values(st?.usage?.limits ?? {}).map(l => resets(l.resets) ? l.percent ?? 0 : 0))
  const [dot, how] = !st || !st.online ? ['#6b7385', 'offline'] : st.health !== 'ok' || !claude ? ['#ef4444', 'not answering'] : percent >= (prefs?.limit_percent ?? 90) ? ['#f5a524', 'low credits'] : ['#3ecf8e', 'connected']
  const working = Object.values(st?.running ?? {}).some(r => r.doing.startsWith('Librarian') || /brain|note/i.test(r.doing))
  const card = st?.cards[0], failure = st && [...st.failed].sort((a, b) => b.time - a.time).find(f => !chatOpen || f.chat === cur)
  const feed = [
    ...brain.activity.map((a, i) => ({ key: 'l' + i, at: a.date + ' ' + a.time, time: a.time, text: a.text, to: null as typeof receipt, filing: st?.filings.find(f => f.log === a.text && f.stamp === a.date + ' ' + a.time) })),
    ...(st?.receipts ?? []).filter(r => !r.filing || !st!.filings.some(f => f.id === r.message)).map(r => { const d = new Date(r.time * 1000), p = (n: number) => String(n).padStart(2, '0')
      return { key: r.message, at: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${clock(r.time)}`, time: clock(r.time), text: `${r.filing ? 'Scribe read a chat, nothing to file' : 'Router: ' + r.route.replace(' effort', '')}${r.notes && !r.filing ? ` · ${r.notes} ${r.notes === 1 ? 'note' : 'notes'}` : ''}`, to: { chat: r.chat, message: r.message, filing: r.filing }, filing: undefined } }),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30)
  const above = card ? <Ask key={card.id} card={card} act={hub.act} />
    : queue && st?.waiting.length ? <WaitingList items={st.waiting} act={hub.act} close={() => setQueue(false)} />
    : failure ? <FailedCard f={failure} act={hub.act} fresh={t => { newChat(); setDraft(t) }} />
    : null
  const move = (id: Id, side: Side, at?: Id) => {
    const rest = secs.filter(s => s[0] !== id), i = at ? rest.findIndex(s => s[0] === at) : -1
    rest.splice(i < 0 ? rest.length : i, 0, [id, side])
    setSecs(rest); setDragged(null)
  }

  const body: Record<keyof typeof NAMES, React.ReactNode> = {
    search: <>
      <label className="cap field">Search the brain
        <input ref={search} type="text" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setQ('') }} placeholder={`Search notes…   ${keys.palette}`} />
      </label>
      {matches && <div className="count" aria-live="polite">{rows.length} {rows.length === 1 ? 'note matches' : 'notes match'}</div>}
    </>,
    view: <>
      <div className="cap">View</div>
      <div className="seg">{(['graph', 'list'] as const).map(m => <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>{m === 'graph' ? 'Graph' : 'List'}</button>)}</div>
    </>,
    filters: <>
      <div className="cap tight">Filters (click to hide)</div>
      {brain.groups.length === 0 && <div className="dim pad">No groups yet. They appear as notes are filed.</div>}
      {brain.groups.map(g => <button key={g.id} className="filter" aria-pressed={!hidden.has(g.id)} style={{ opacity: hidden.has(g.id) ? 0.35 : 1 }}
        onClick={() => setHidden(h => { const n = new Set(h); if (!n.delete(g.id)) n.add(g.id); return n })}>
        <span className="dot10" style={{ background: g.color }} /><span className="grow">{g.name}</span><span className="mono">{g.count}</span></button>)}
    </>,
    usage: <>
      <div className="cap">{st?.usage?.plan === 'api' ? 'Usage' : 'Usage & resets'}</div>
      {st?.usage?.plan === 'api' && <div className="meter"><div><span>Claude · this month</span><span>{dollars(st.usage.spent)}</span></div></div>}
{([['seven_day', 'Claude · week'], ['five_hour', 'Claude · 5 h']] as const).map(([k, name]) => {
        const l = st?.usage?.limits[k], when = resets(l?.resets), p = when ? l?.percent ?? 0 : 0
        return l && <div className="meter" key={k}><div><span>{name}</span><span>{Math.round(p)}%{when && ` · resets ${when}`}</span></div><i role="img" aria-label={`${name}: ${Math.round(p)}% used`}><b style={{ width: Math.max(2, Math.min(100, p)) + '%', background: p >= 90 ? '#f87171' : p >= 60 ? '#f5a524' : '#3ecf8e' }} /></i></div>
      })}
      {!st?.usage && <div className="soon">{claude === false ? 'Connect Claude to see your usage and when it resets.' : 'Checking your Claude usage…'}</div>}
    </>,
    router: <>
      <div className="cap">Router</div>
      <div className="card">
        <div className="prop0"><span>Active provider</span><b>{claude === null ? '…' : claude ? 'Claude' : 'none'}</b></div>
        <div className="prop0"><span>Model</span><span className="val">{st?.model ? cap(st.model) + ' (your pick)' : model ?? 'Automatic'}</span></div>
        <div className="prop0"><span>Effort</span><span className="val">{effort ? cap(effort) : 'Automatic'}</span></div>
        <div className="prop0"><span>Orchestrator</span><span className="val">{claude === null ? '…' : claude ? 'Claude' : 'not set'}</span></div>
      </div>
    </>,
    agents: <>
      <div className="cap both"><span>Agents</span><button className="link" onClick={() => setSettings('agents')}>All agents ›</button></div>
      <AgentCards agents={mine.agents} busy={{ librarian: working, scribe: !!st?.filing, 'research-helper': !!run && /Research/.test(run.doing) }} openFile={openAgent} all={() => setSettings('agents')} add={() => setAdding(true)} />
    </>,
    activity: <>
      <div className="cap">Activity (Log.md)</div>
{feed.length === 0 && <div className="dim">Nothing yet.</div>}
      {feed.map(a => <div key={a.key} className="feed"><span title={a.at}>{a.time}</span><span className="grow">{a.text}</span>{a.to && <button className="link" onClick={() => setReceipt(a.to)}>what was sent</button>}
        {a.filing && <span className="links"><button className="link" onClick={() => setReceipt({ chat: a.filing!.chat, message: a.filing!.id, filing: true })}>what was sent</button>{a.filing.undone ? <span className="small">undone</span> : <button className="link" onClick={() => undo(a.filing!.id, hub).then(load)}>undo</button>}</span>}</div>)}
    </>,
  }

  const nameOf = (id: Id) => id.startsWith('plugin:') ? mods.panels.find(p => `plugin:${p.id}` === id)?.name ?? 'Panel' : NAMES[id as keyof typeof NAMES]
  const content = (id: Id) => id.startsWith('plugin:')
    ? <PanelFrame id={id.slice(7)} name={nameOf(id)} data={{ vault: brain.vault, notes: brain.notes.length, groups: brain.groups.map(g => ({ name: g.name, count: g.count })), activity: feed.slice(0, 20).map(a => ({ time: a.time, text: a.text })) }} />
    : body[id as keyof typeof NAMES]
  const panel = (side: Side) => <>
    {secs.filter(s => s[1] === side).map(([id]) => (
      <section key={id} aria-label={nameOf(id)} className={editing ? 'sec moving' : 'sec'} style={{ opacity: dragged === id ? 0.4 : 1 }} draggable={editing}
        onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); setDragged(id) }}
        onDragOver={e => { if (editing) e.preventDefault() }} onDragEnd={() => setDragged(null)}
        onDrop={e => { e.preventDefault(); e.stopPropagation(); if (dragged && dragged !== id) move(dragged, side, id) }}>
        {editing && <div className="sechead"><Grip /><span className="grow">{nameOf(id)}</span>
          <button aria-label={`Move ${nameOf(id)} to the ${side === 'L' ? 'right' : 'left'} panel`} onClick={() => move(id, side === 'L' ? 'R' : 'L')}>{side === 'L' ? '→' : '←'}</button>
          <button aria-label={`Remove ${nameOf(id)}`} onClick={() => setSecs(secs.filter(s => s[0] !== id))}>×</button></div>}
        {content(id)}
      </section>
    ))}
    {editing && <div className="drop" onDragOver={e => e.preventDefault()} onDrop={() => { if (dragged) move(dragged, side) }}>Drop a section here</div>}
  </>
  const wakeOffer = offerWake && !wake && voice?.hear && <div className="toast" role="status"><span className="dot8" style={{ background: '#3b82f6' }} /><div><b>Turn on “Hey Zero”?</b>
    <p>ZER0 listens for your voice while it is open on this device. You can change it in Settings › Talk & listen.</p>
    <div className="acts"><button className="btn quiet mini" onClick={() => answerWake(false)}>Not now</button><button className="btn blue mini" onClick={() => answerWake(true)}>Turn on</button></div></div></div>
  if (settings && st) return <>
    <Settings hub={hub} brain={brain} start={settings} close={() => setSettings(null)} reload={load} edit={show} covered={!!open} />
    <div className="corner fixed">{wakeOffer}{hub.notices.map(n => <div key={n.key} className="toast" role={n.bad ? 'alert' : 'status'}><span className="dot8" style={{ background: n.bad ? '#ef4444' : '#3b82f6' }} /><div><b>{n.title}</b><p>{n.text}</p></div></div>)}</div>
    {open && <NoteWindow path={open} brain={brain} go={show} changed={load} />}
    {briefing && <BriefingWindow close={() => setBriefing(false)} />}
      {tour && <Tour close={() => setTour(false)} />}
      {adding && <NewAgentWindow hub={hub} close={() => { setAdding(false); mine.load() }} />}
  </>
  const lock = () => { api('/api/auth/sign-out', 'POST').then(() => window.dispatchEvent(new Event('zer0-signed-out')), (e: Error) => hub.notify('Not locked', e.message, { bad: true })) }
  const openFiled = (title: string, folder: string) => { const p = folder === 'skills' && !title.includes('/') ? `skills/${title}/SKILL.md` : (folder ? folder + '/' : '') + title + '.md'; show(brain.notes.find(n => n.path === p)?.path ?? brain.notes.find(n => n.title === title)?.path ?? p) }
  const notices = hub.notices.filter(n => n.kind !== 'briefing').filter(n => !n.kind || !prefs || pops(prefs, n.kind as 'usage')).map(n => <div key={n.key} className="toast" role={n.bad ? 'alert' : 'status'}><span className="dot8" style={{ background: n.bad ? '#ef4444' : n.offer ? '#f5a524' : '#3b82f6' }} /><div><b>{n.title}</b><p>{n.text}</p>
            {n.offer && <div className="acts"><button className="btn quiet" onClick={() => hub.dismiss(n.key)}>Later</button><button className="btn blue strong" onClick={() => { hub.dismiss(n.key); hub.send('switch to ' + n.offer, null, []).catch(() => {}) }}>Use {cap(n.offer)}</button></div>}</div></div>)
  const list = <div className="list">
          <div className="listhead"><span /><span>Note ({rows.length})</span><span>Group</span><span>Links</span><span /></div>
          {rows.length === 0 && <div className="none">No notes match.</div>}
          {rows.map(n => <button key={n.path} className="line" onClick={() => show(n.path)}>
            <span className="dot9" style={{ background: n.g.color }} /><span className="t" style={{ fontWeight: n.hub ? 600 : 400 }}>{n.title}</span>
            <span className="g">{n.g.name}</span><span className="l">{n.links}</span><span className="k" title={n.local ? 'Local only' : undefined} aria-label={n.local ? 'Local only' : undefined}>{n.local && <Lock />}</span></button>)}
        </div>
  // Reply: the start of that message goes into the box as a quote.
  const quote = (text: string) => {
    const line = text.replace(/\s+/g, ' ').trim()
    setDraft(d => `> ${line.length > 140 ? line.slice(0, 140) + '…' : line}\n\n${d}`)
    setTimeout(() => { const b = box.current; if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length) } })
  }
  const chat = <ChatPanel key={String(phone)} reply={quote} closing={closing} phone={phone} chats={st?.chats ?? []} current={row} thread={thread} run={run} ghost={fresh ? '' : ghost} hub={hub} keep={prefs?.keep_transcript ?? true} pick={id => { setGhost(''); if (id) setCur(id); else newChat() }} close={() => setChatOpen(false)} receipt={(chat, message) => setReceipt({ chat, message })}>{above}</ChatPanel>
  const form = !noChat && <form ref={bar} className="chat" onSubmit={e => { e.preventDefault(); say(draft) }}>
          {!phone && <div className="chattop">
            <div className="group" role="group" aria-label="How replies come back">{(['auto', 'voice', 'text'] as const).map(x => <button type="button" key={x} aria-pressed={prefs?.reply === x} className={prefs?.reply === x ? 'soft' : ''} onClick={() => { hub.save({ reply: x }); if (x === 'text') stopSpeaking() }}>{cap(x)}</button>)}</div>
            <span className="grow small dim cut">{{ auto: 'Short answers spoken, long ones as text', voice: 'Every answer read out loud', text: 'Answers as text only' }[prefs?.reply ?? 'auto']}</span>
            <span className="small dim">Actions</span>
            <div className="group" role="group" aria-label="Approve actions">{([['ask', 'Ask first', 'ZER0 waits for your Go before it changes anything'], ['auto', 'Auto', 'ZER0 carries on. Sending, buying and deleting still ask']] as const).map(([k, name, tip]) => <button type="button" key={k} title={tip} aria-pressed={st?.mode === k} className={st?.mode === k ? 'lit' : ''} onClick={() => hub.act({ type: 'mode', mode: k })}>{name}</button>)}</div>
          </div>}
          {files.length > 0 && <div className="files">{files.map(f => <button type="button" key={f.id} aria-label={`Remove ${f.name}`} title="Remove" onClick={() => setFiles(x => x.filter(y => y.id !== f.id))}>{f.name} ×</button>)}</div>}
          <div className="chatrow">
            <button type="button" className="round plus" aria-label="Attach files, folders or images" aria-expanded={menu} onClick={() => setMenu(!menu)}>+</button>
            {menu && <div className="menu"><button type="button" onClick={() => pickFiles.current?.click()}>Files or images</button><button type="button" onClick={() => pickFolder.current?.click()}>A folder</button></div>}
            <input ref={pickFiles} type="file" multiple hidden onChange={e => { attach([...e.target.files ?? []]); e.target.value = '' }} />
            <input ref={pickFolder} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={e => { attach([...e.target.files ?? []]); e.target.value = '' }} />
            {dict.on || dict.finishing ? <div className="hearing" role="status"><Wave level={dict.level} /><span>{'\u200e' + (dict.finishing ? 'Writing it down…' : dict.text || 'Listening…')}</span></div> : <textarea ref={box} rows={1} aria-label="Message" value={draft} onChange={e => setDraft(e.target.value)} placeholder={phone ? 'Ask anything' : 'Ask anything, or tap the mic and talk'} enterKeyHint="send"
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); say(draft) } }}
              onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); attach([...e.clipboardData.files]) } }} />}
            {!phone && <button type="button" className={'round bub' + (chatOpen ? ' on' : '')} aria-pressed={chatOpen} aria-label="Conversation" title={`Conversation (${keys.chat})`} onClick={() => setChatOpen(!chatOpen)}><Bubble />{unread && <span className="unread" />}</button>}
            <button type="button" className={'round mic' + (dict.on ? ' live' : '')} aria-label={dict.on ? 'Stop dictation' : 'Start dictation'} title={`Dictate (hold ${keys.talk})`} disabled={dict.finishing} onClick={() => dict.on ? dict.stop(false) : talk()}><Mic /></button>
            {!run && speaking !== null ? <button type="button" className="round halt" aria-label="Stop speaking" title={`Stop (${keys.stop})`} onClick={stopSpeaking}><Stop /></button> : run ? <button type="button" className="round halt" aria-label="Stop" title={`Stop (${keys.stop})`} onClick={() => hub.act({ type: 'stop', chat: cur })}><Stop /></button> : <button className="round send" aria-label="Send" disabled={busy > 0}><Send /></button>}
          </div>
        </form>
  const talkScreen = phone && (dict.on || dict.finishing) && <div className="talk" role="dialog" aria-modal="true" aria-label="Dictation">
    <div className="said" aria-live="polite">{dict.text}</div>
    <Wave level={dict.level} bars={14} />
    <p>{dict.finishing ? 'Writing it down…' : 'Listening · words appear as you speak'}</p>
    <div className="two"><button type="button" onClick={dict.cancel}>Cancel</button><button type="button" className="go" disabled={dict.finishing} onClick={() => dict.stop(true)}>Send</button></div></div>
  if (phone) return <Phone brain={brain} hub={hub} screen={screen} go={setScreen} model={claude ? `Claude · ${st?.model ? cap(st.model) : model ?? 'Automatic'}` : claude === null ? '…' : 'Not connected'} q={q} setQ={setQ}
    graph={<Graph brain={brain} hidden={hidden} matches={null} selected={open} open={show} look={look.graph} tall />} list={list} found={matches ? rows.length : null} chat={chat} form={form} feed={body.activity}
    settings={setSettings} fresh={t => { newChat(); setDraft(t) }} openFiled={openFiled} lock={lock} help={() => setHelp(true)}
    agentCards={<AgentCards agents={mine.agents} busy={{ librarian: working, scribe: !!st?.filing, 'research-helper': !!run && /Research/.test(run.doing) }} openFile={openAgent} all={() => setSettings('agents')} add={() => setAdding(true)} />}>
    <div className="corner fixed">{problem && <div className="toast" role="alert"><span className="dot8" style={{ background: '#ef4444' }} /><div><b>ZER0 isn't answering</b><p>{problem}</p></div></div>}{briefAlert}{notices}</div>
    {receipt && !open && <ReceiptWindow at={receipt} close={() => setReceipt(null)} open={show} />}
    {open && <NoteWindow path={open} brain={brain} go={show} changed={load} />}
    {briefing && <BriefingWindow close={() => setBriefing(false)} />}
      {tour && <Tour close={() => setTour(false)} />}
      {adding && <NewAgentWindow hub={hub} close={() => { setAdding(false); mine.load() }} />}
    {talkScreen}
    {help && <HelpMenu close={closeHelp} shortcuts={() => { setHelp(false); setSettings('shortcuts') }} tour={() => { setHelp(false); setTour(true) }} />}
  </Phone>
  const missing = [...HOME, ...mods.panels.map(p => [`plugin:${p.id}`, 'R'] as [Id, Side])].filter(h => !secs.some(s => s[0] === h[0]))

  return (
    <div className="app">
      <aside className="left">
        <div><h1 className="logo">ZER0</h1><div className="stats">{brain.notes.length} notes · {brain.links.length} links · vault: {brain.vault}</div></div>
        {panel('L')}
        <div className="foot">
          <div className="row0">
            <button className="vault" aria-label="Switch vault" title="Switch vault" aria-haspopup="dialog" aria-expanded={vaults} onClick={() => { setHelp(false); setVaults(v => !v) }}><Updown /><span className="cut">{brain.vault}</span></button>
            <span className="grow" />
            <button className="icon" aria-label="Help and FAQ" title="Help" aria-expanded={help} onClick={() => { setVaults(false); setHelp(v => !v) }}><Help /></button>
            <button className="icon" aria-label="Settings" title={`Settings (${keys.settings})`} onClick={() => setSettings('general')}><Gear /></button>
            <button className="icon" aria-label="Lock ZER0" title="Lock ZER0" onClick={lock}><Out /></button>
          </div>
          <div className="dim small">Opens on launch for all providers</div>
          {help && <HelpMenu close={closeHelp} shortcuts={() => { setHelp(false); setSettings('shortcuts') }} tour={() => { setHelp(false); setTour(true) }} />}
          {vaults && <VaultMenu hub={hub} name={brain.vault} close={closeVaults} add={kind => { setVaults(false); setNewVault(kind) }} manage={() => { setVaults(false); setSettings('vault') }} />}
        </div>
      </aside>

      <main className={over ? 'main-drop' : ''} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
        onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); attach(e.dataTransfer.files) } }}>
        {st && !st.online && <div role="status" className="banner"><NoWifi /><span className="grow"><b>You're offline.</b> Claude is paused.{st.waiting.length ? ` ${st.waiting.length} ${st.waiting.length === 1 ? 'prompt is' : 'prompts are'} waiting and will send when you're back.` : ' Prompts you send now wait until you\'re back.'}</span>{st.waiting.length > 0 && <button className="btn" onClick={() => setQueue(!queue)}>See waiting ({st.waiting.length})</button>}</div>}
        {!empty && mode === 'graph' && <Graph brain={brain} hidden={hidden} matches={matches} selected={open} open={show} look={look.graph} />}
        {!empty && mode === 'list' && list}
        {empty && <div className="empty"><div>
          <svg width="140" height="110" viewBox="0 0 140 110" aria-hidden="true"><circle cx="70" cy="55" r="46" fill="none" stroke="#2f3747" strokeWidth="1.5" strokeDasharray="4 5" /><path d="M48 44L78 36L92 66" stroke="#2f3747" fill="none" /><circle cx="48" cy="44" r="5" fill="#2a3140" /><circle cx="78" cy="36" r="7" fill="#3b82f6" /><circle cx="92" cy="66" r="4" fill="#2a3140" /></svg>
          <h2>Your brain is empty</h2>
          <p>Every finished chat becomes a note here. Start by bringing notes in, or connect an AI and just ask something.</p>
          <div className="two"><button className="primary" onClick={() => setSettings('vault')}>Import an Obsidian vault</button>{!claude && <button className="btn wide" onClick={() => setSettings('providers')}>Connect an AI</button>}</div>
          <p className="small">Or type below. Your first answer becomes your first note.</p></div></div>}

        {st && !st.online ? null : claude ? prefs?.pill !== false && <>
          <div className="pills"><button className="pill" title={how} aria-label={`Claude, ${how}`}><span className="dot7" style={{ background: dot }} />Claude{(st?.model || model) && ` · ${st?.model ? cap(st.model) : model}`}</button></div>
          <div className="legend"><span>Switch by command: "switch to Claude"</span><span><i style={{ background: '#3ecf8e' }} />connected</span><span><i style={{ background: '#f5a524' }} />low credits</span><span><i style={{ background: '#6b7385' }} />offline</span></div>
        </> : claude === false && <button className="noai" onClick={() => setSettings('providers')}><span className="dot7" style={{ background: '#6b7385' }} />No AI connected · <em>Connect one</em></button>}

        <div className="corner" style={st && !st.online ? { top: 62 } : undefined}>
          <button className={'layout' + (editing ? ' on' : '')} aria-pressed={editing} aria-label="Edit layout" title={`Edit layout (${keys.layout})`} onClick={() => setEditing(!editing)}><Layout />{editing && 'Done'}</button>
          {editing && <div className="tray"><b>Add a section</b><p>Drag sections between panels, or use the arrows. × removes one.</p>
            {missing.map(([id, side]) => <button key={id} onClick={() => setSecs([...secs, [id, side]])}>+ {nameOf(id)}</button>)}
            {missing.length === 0 && <p>Everything is on screen.</p>}
            <button onClick={() => setSecs(HOME)}>Reset layout</button></div>}
          {problem && <div className="toast" role="alert"><span className="dot8" style={{ background: '#ef4444' }} /><div><b>ZER0 isn't answering</b><p>{problem}</p></div></div>}
          {prefs && pops(prefs, 'done') && st?.filings.filter(f => !f.seen && !f.undone && Date.now() / 1000 - f.time < 86400).map((f, i, all) => i === 0 && <FiledAlert key={f.id} f={f} earlier={all.slice(1)} hub={hub} open={openFiled} />)}
          {wakeOffer}
          {briefAlert}
          {notices}
          {!!st?.waiting.length && st.online && !queue && <button className="btn quiet" style={{ background: '#11141b' }} onClick={() => setQueue(true)}>See waiting ({st.waiting.length})</button>}
        </div>

        {chatOpen || closing ? chat
          : <div className="above">{above ?? (reply && row && <div className="float">
            <div className="top"><span className="cap grow cut">{run && !answer ? 'Working' : 'Answer'} · {asked?.text || row.title}</span><button className="x small" aria-label="Close reply" onClick={() => setReply(false)}>×</button></div>
            {answer && speaking === cur ? <div className="spoken"><span className="orb"><Wave bars={7} /></span><div><Rich text={answer} /></div></div> : answer ? <Rich text={answer} /> : <span className="doing">{run?.doing ?? (st?.waiting.some(w => w.chat === cur) ? 'Waiting to send' : asked?.status === 'stopped' ? 'Stopped' : 'Loading')}{run && '…'}</span>}
            {answer && run && !/thinking/.test(run.doing) && <div className="doing">{run.doing}…</div>}
            <div className="acts">{answer && !run && <button className="btn quiet mini" onClick={() => copyText(answer, voiceFail).then(ok => ok && hub.notify('Copied', 'The answer is on your clipboard.'))}>Copy</button>}{voice?.speak && answer && !run && <button className="btn quiet mini" onClick={() => { if (speaking === cur) stopSpeaking(); else speak(answer, cur!).catch(e => voiceFail(e.message)) }}>{speaking === cur ? 'Stop speaking' : 'Read aloud'}</button>}<button className="btn quiet mini" onClick={() => setChatOpen(true)}>Open conversation</button></div></div>)}</div>}

        {form}
      </main>

      <aside className="right">{panel('R')}</aside>
      {receipt && !open && <ReceiptWindow at={receipt} close={() => setReceipt(null)} open={show} />}
      {open && <NoteWindow path={open} brain={brain} go={show} changed={load} />}
    {briefing && <BriefingWindow close={() => setBriefing(false)} />}
      {tour && <Tour close={() => setTour(false)} />}
      {adding && <NewAgentWindow hub={hub} close={() => { setAdding(false); mine.load() }} />}
      {briefing && <BriefingWindow close={() => setBriefing(false)} />}
      {tour && <Tour close={() => setTour(false)} />}
      {newVault && <AddVault hub={hub} kind={newVault} close={() => setNewVault(null)} />}
      {adding && <NewAgentWindow hub={hub} close={() => { setAdding(false); mine.load() }} />}
    </div>
  )
}
