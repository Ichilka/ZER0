import { createPortal } from 'react-dom'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api } from './api'
import { cap, clock, resets, type Card, type Chat, type ChatRow, type Failed, type Filing, type HubApi, type Message, type Planned, type Receipt, type Run, type Waiting } from './hub'
import { Lock } from './icons'
import { MessageActions } from './MessageActions'

// Raw HTML in an answer is shown as text, and pictures are not loaded: an address can leak data.
export const Rich = memo(({ text }: { text: string }) => <div className="rich"><Markdown remarkPlugins={[remarkGfm]} components={{
  a: ({ href, children }) => <a href={href} title={href} target="_blank" rel="noreferrer noopener">{children}</a>,
  img: ({ alt }) => <span>[picture: {alt}]</span>,
}}>{text}</Markdown></div>)

function useModal(close: () => void) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.focus()
    return () => before?.focus?.()
  }, [])
  return { ref: box, tabIndex: -1, onKeyDown: (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); close() }
    if (e.key === 'Tab') {
      const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input,a[href]')], i = all.indexOf(document.activeElement as HTMLElement)
      if (e.shiftKey ? i <= 0 : i === all.length - 1) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0]?.focus() }
    }
  } }
}

export function Ask({ card, act }: { card: Card; act: HubApi['act'] }) {
  const [change, setChange] = useState<string | null>(null)
  return <div role="dialog" aria-label="Waiting for your go-ahead" className="float ask">
    <b>Before I do this</b><p>{card.text}</p>
    {change === null ? <div className="acts end">
      <button className="btn quiet" onClick={() => act({ type: 'answer', id: card.id, go: false })}>Cancel</button>
      <button className="btn quiet" onClick={() => setChange('')}>Change</button>
      <button className="btn blue strong" onClick={() => act({ type: 'answer', id: card.id, go: true })}>Go</button>
    </div> : <form className="acts" onSubmit={e => { e.preventDefault(); if (change.trim()) act({ type: 'answer', id: card.id, go: false, change }) }}>
      <input autoFocus aria-label="What to change" value={change} onChange={e => setChange(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setChange(null) } }} placeholder="What should be different?" />
      <button type="button" className="btn quiet" onClick={() => setChange(null)}>Back</button>
      <button className="btn blue strong" disabled={!change.trim()}>Send change</button>
    </form>}
  </div>
}

const FAILED: Record<string, string> = { near: 'Near your limit', limit: "Claude's limit is reached", signin: 'Claude needs you to sign in', private: "This chat can't continue", offline: "Claude didn't answer", busy: "Claude didn't answer" }
export function FailedCard({ f, act, fresh }: { f: Failed; act: HubApi['act']; fresh: (text: string) => void }) {
  const at = { chat: f.chat, message: f.message }, back = resets(f.resets, true), wait = ['busy', 'offline', 'limit', 'near'].includes(f.kind)
  return <div role="alert" className="float failed">
    <div className="top"><span className="dot10" style={{ background: '#ef4444' }} /><b className="grow">{FAILED[f.kind] ?? "Claude didn't finish"}</b>
      {!['private', 'near'].includes(f.kind) && <span className="dim">{f.tries > 1 ? `tried ${f.tries} times · ` : ''}{f.seconds} s</span>}</div>
    <div className="in"><p>{f.text}{back && ` It resets ${/\d/.test(back) ? 'at' : 'on'} ${back}.`}{f.kind !== 'private' && ' Your question is kept, so nothing is lost.'}</p>
      <p className="dim cut">"{f.question}"</p>
      <div className="acts">
        {f.kind === 'private' ? <button className="btn blue strong" onClick={() => { act({ type: 'dismiss', ...at }); fresh(f.question) }}>Ask in a new chat</button>
          : <button className="btn blue strong" onClick={() => act({ type: 'retry', ...at })}>{f.kind === 'near' ? 'Send anyway' : 'Try again'}</button>}
        {wait && <button className="btn quiet" onClick={() => act({ type: 'wait', ...at })}>{f.kind === 'near' ? 'Send after the reset' : "Retry when it's back"}</button>}
        <button className="btn quiet" onClick={() => act({ type: 'dismiss', ...at })}>Cancel</button>
      </div></div>
  </div>
}

export function WaitingList({ items, act, close }: { items: Waiting[]; act: HubApi['act']; close: () => void }) {
  return <div className="float">
    <div className="top"><span className="cap grow">Waiting to send</span><button className="x small" aria-label="Close" onClick={close}>×</button></div>
    {items.map(w => <div className="wait" key={w.message}><span className="dot8" style={{ background: '#6b7385' }} /><span className="grow cut">{w.text || 'Attached files'}</span>
      <span className="dim">Claude · {w.why === 'offline' ? `queued ${clock(w.time)}` : `next try ${clock(w.after)}`}</span>
      <button className="btn quiet" onClick={() => act({ type: 'dismiss', chat: w.chat, message: w.message })}>Remove</button></div>)}
    <p className="hint">The vault, graph and search keep working.</p>
  </div>
}

const NOTE: Record<string, string> = { waiting: 'waiting to send', failed: 'not answered', stopped: 'stopped', cancelled: 'cancelled' }
function Bubble({ m, chat, receipt, reply, fail }: { m: Message; chat: Chat; receipt: (chat: string, message: string) => void; reply: (text: string) => void; fail: (message: string) => void }) {
  const you = m.who === 'you'
  return <div className={you ? 'msg you' : 'msg'}>
    <div className="who">{you ? 'You' : `ZER0 · ${chat.provider}${m.model ? ' ' + cap(m.model) : ''}`}
      {you && m.status && NOTE[m.status] && <span> · {NOTE[m.status]}</span>}
      {m.receipt && <button className="link" onClick={() => receipt(chat.id, m.id)}>what was sent</button>}</div>
    {you ? <div className="plain">{m.text}</div> : <Rich text={m.text} />}
    {m.files && <div className="files">{m.files.map(f => <span key={f.id}>{f.name}</span>)}</div>}
    {m.text && <MessageActions id={m.id} text={m.text} time={m.time} reply={reply} fail={fail} />}
  </div>
}

const lower = (s: string) => s[0].toLowerCase() + s.slice(1)
export function filedText(c: ChatRow) {
  if (c.filed.state === 'open') return 'Not filed yet'
  if (c.filed.state === 'undone') return 'Filing undone'
  return c.filed.notes.length ? 'Filed · ' + c.filed.notes.join(', ') : 'Nothing to file'
}

/** The green "Scribe filed a note" alert. */
export function FiledAlert({ f, earlier, hub, open }: { f: Filing; earlier: Filing[]; hub: HubApi; open: (title: string, folder: string) => void }) {
  const [busy, setBusy] = useState(false), one = f.notes.length === 1
  return <div className="toast" role="status"><span className="dot8" style={{ background: '#3ecf8e' }} /><div>
    <b>{f.skill ? 'Learned a skill' : one ? (f.notes[0].new ? 'Scribe filed a note' : 'Scribe updated a note') : `Scribe filed ${f.notes.length} notes`}</b>
    {f.notes.map(n => <p key={n.folder + n.title}><button className="link" onClick={() => open(n.title, n.folder)}>"{n.title}"</button>{n.folder && ` → ${n.folder}`}</p>)}
    {earlier.length > 0 && <p className="small">{earlier.length} earlier {earlier.length === 1 ? 'filing' : 'filings'} in Activity</p>}
    <div className="acts"><button className="btn quiet" disabled={busy} onClick={() => { setBusy(true); undo(f.id, hub).then(() => setBusy(false)) }}>Undo</button>
      <button className="btn blue strong" onClick={() => [f, ...earlier].forEach(x => hub.act({ type: 'seen', filing: x.id }))}>OK</button></div></div></div>
}
export const undo = (id: string, hub: HubApi) => api(`/api/filings/${id}/undo`, 'POST').then(() => hub.notify('Undone', 'The notes are back to how they were.'), (e: Error) => hub.notify('Not undone', e.message, { bad: true }))

type PanelProps = { closing?: boolean;
  chats: ChatRow[]; current: ChatRow | null; thread: Chat | null; run: Run | undefined; ghost: string; hub: HubApi; keep: boolean
  pick: (id: string | null) => void; close: () => void; receipt: (chat: string, message: string) => void; children: React.ReactNode; phone?: boolean; reply: (text: string) => void
}
export function ChatPanel({ chats, current, thread, run, ghost, hub, keep, pick, close, receipt, children, phone, closing, reply }: PanelProps) {
  const [list, setList] = useState(() => phone ? !current : localStorage.getItem('zer0.chatlist') !== 'off')
  const [q, setQ] = useState(''), [found, setFound] = useState<Set<string> | null>(null), [deleting, setDeleting] = useState(false)
  const scroll = useRef<HTMLDivElement>(null), stick = useRef(true)
  useEffect(() => { if (!phone) localStorage.setItem('zer0.chatlist', list ? 'on' : 'off') }, [list, phone])
  useEffect(() => { if (phone && run) setList(false) }, [phone, !!run]) // eslint-disable-line
  useEffect(() => {
    if (!q.trim()) return setFound(null)
    let stale = false
    const t = setTimeout(() => api<string[]>('/api/chats?q=' + encodeURIComponent(q)).then(r => { if (!stale) setFound(new Set(r)) }, () => {}), 180)
    return () => { stale = true; clearTimeout(t) }
  }, [q])
  useEffect(() => { stick.current = true; setDeleting(false) }, [current?.id])
  useLayoutEffect(() => { const s = scroll.current; if (s && stick.current) s.scrollTop = s.scrollHeight })

  const today = new Date().toDateString(), yesterday = new Date(Date.now() - 864e5).toDateString()
  const groups = new Map<string, ChatRow[]>()
  for (const c of chats) if (!found || found.has(c.id)) {
    const d = new Date(c.updated * 1000).toDateString(), g = d === today ? 'Today' : d === yesterday ? 'Yesterday' : 'Earlier'
    groups.set(g, [...(groups.get(g) ?? []), c])
  }
  const text = run ? run.text : ghost
  const choose = (id: string | null) => { pick(id); if (phone) setList(false) }
  return <div role={phone ? undefined : 'dialog'} aria-label="Chats" className={closing ? 'panel closing' : 'panel'}>
    {list && <div className="chats">
      <div className="chatstop"><input type="text" aria-label="Search chats" placeholder="Search chats" value={q} onChange={e => setQ(e.target.value)} />
        <button className="new" aria-label="New chat" title="New chat (Alt+N)" onClick={() => choose(null)}>+</button>
        {!phone && <button className="fold" aria-label="Hide chat list" title="Hide chat list" onClick={() => setList(false)}>«</button>}</div>
      <div className="chatlist">{[...groups].map(([g, items]) => <div key={g}><div className="cap">{g}</div>
        {items.map(c => <button key={c.id} className="chatitem" aria-current={c.id === current?.id} onClick={() => choose(c.id)}><span className="cut">{c.title}</span>
          <span className="meta"><i /><span className="cut" title={filedText(c)}>{c.provider} · {filedText(c)}</span></span></button>)}</div>)}
        {groups.size === 0 && <div className="dim none">{found ? 'No chats match.' : 'No chats yet.'}</div>}</div>
      <div className="chatsfoot">Every chat is filed to the vault after 10 quiet minutes, when you say "ingest this", or when you delete it.</div>
    </div>}
    {!(phone && list) && <div className="threadcol">
      <div className="threadtop">
        {!list && <button className="fold wide" onClick={() => setList(true)}>» Chats</button>}
        <div className="grow"><div className="ttl cut">{current?.title ?? 'New chat'}</div><div className="small dim">{current ? `${current.provider} · ${new Date(current.updated * 1000).toDateString() === today ? 'today' : new Date(current.updated * 1000).toLocaleDateString()} · ${hub.state?.filing === current.id ? 'the Scribe is filing it' : lower(filedText(current))}` : 'Type below to start'}</div></div>
        {current && <button className="btn quiet mini" disabled={!!run} onClick={() => setDeleting(true)}>Delete</button>}
        {!phone && <button className="x small" aria-label="Close chats (Ctrl+J)" title="Close (Ctrl+J)" onClick={close}>×</button>}
      </div>
      <div className="thread" ref={scroll} onScroll={e => { const s = e.currentTarget; stick.current = s.scrollHeight - s.scrollTop - s.clientHeight < 40 }}>
        {thread?.messages.map(m => <Bubble key={m.id} m={m} chat={thread} receipt={receipt} reply={reply} fail={message => hub.notify('Message', message, { bad: true })} />)}
        {current && (run || text) && <div className="msg"><div className="who">ZER0 · {run?.route.replace(' ·', '') || current.provider}</div>{text ? <Rich text={text} /> : <span className="doing">{run?.doing}…</span>}{text && run && !/thinking/.test(run.doing) && <div className="doing">{run.doing}…</div>}</div>}
      </div>
      {children}
    </div>}
    {deleting && current && <DeleteChat chat={current} keep={keep} close={() => setDeleting(false)} done={() => { pick(null); if (phone) setList(true) }} fail={t => hub.notify('Not deleted', t, { bad: true })} />}
  </div>
}

function DeleteChat({ chat, keep, close, done, fail }: { chat: ChatRow; keep: boolean; close: () => void; done: () => void; fail: (t: string) => void }) {
  const [copy, setCopy] = useState(keep), [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState<Planned | null>(null), [problem, setProblem] = useState(''), modal = useModal(close)
  useEffect(() => { let gone = false; api<Planned>(`/api/chats/${chat.id}/plan`, 'POST').then(p => { if (!gone) setPlan(p) }, e => { if (!gone) setProblem(e.message) }); return () => { gone = true } }, [chat.id])
  const go = (file: boolean) => { setBusy(true); api(`/api/chats/${chat.id}?keep=${copy}&file=${file}`, 'DELETE').then(done, e => { fail(e.message); close() }) }
  const some = !!plan?.view.length
  // On the page itself, so it covers everything and not only the chat panel.
  return createPortal(<div className="shade"><div role="dialog" aria-modal="true" aria-label="Delete chat" className="ask2" {...modal}>
    <h2>Delete "{chat.title}"?</h2>
    <p>{plan?.filed.length ? 'The Scribe already filed this chat. The notes stay.' : 'The Scribe files anything concrete first and links it. Then the chat leaves this list.'}</p>
    <div className="cap">{plan?.filed.length ? 'Already filed' : 'What the Scribe will file'}</div>
    <div className="planned" aria-live="polite">
      {!plan && !problem && <span className="doing">The Scribe is reading the chat…</span>}
      {problem && <div className="bad">{problem} You can still delete it without filing.</div>}
      {plan?.filed.map(t => <div key={t}><span>Note:</span> {t}</div>)}
      {plan?.view.map((v, i) => <div key={i} className="one"><div><span>Note:</span> {v.title} ({v.new ? 'new' : 'update'}){v.folder && ` in ${v.folder}`}</div>
        {v.adds && <div><span>Adds:</span> <span className="adds">{v.adds}</span></div>}
        {v.changed.map((c, k) => <div key={k}><span>Changes:</span> "{c.old}" to "{c.new}"</div>)}
        {v.links.length > 0 && <div><span>Links:</span> {v.links.join(', ')}</div>}
        {v.archived && <div><span>Moves to Archive:</span> {v.archived}</div>}</div>)}
      {plan && !some && !plan.filed.length && <div><span>Note:</span> none, nothing concrete</div>}
      {plan?.skipped && <div><span>Skipped:</span> {plan.skipped}</div>}
    </div>
    <label><input type="checkbox" checked={copy} onChange={e => setCopy(e.target.checked)} /><span>Also keep the full transcript in Archive/Chats<em>Remembered for every chat you delete.</em></span></label>
    <div className="acts end"><button className="btn quiet" onClick={close}>Cancel</button>
      {some && <button className="btn quiet" disabled={busy} onClick={() => go(false)}>Delete without filing</button>}
      <button className="btn red strong" disabled={busy || (!plan && !problem)} onClick={() => go(some)}>{some ? 'File, then delete' : problem ? 'Delete without filing' : 'Delete'}</button></div>
  </div></div>, document.body)
}

export function ReceiptWindow({ at, close, open }: { at: { chat: string; message: string; filing?: boolean }; close: () => void; open: (path: string) => void }) {
  const [m, setM] = useState<{ text: string; receipt?: Receipt } | null>(null), [problem, setProblem] = useState(''), modal = useModal(close)
  useEffect(() => {
    if (at.filing) { api<{ title: string; receipt: Receipt }>('/api/filings/' + at.message).then(f => setM({ text: `The new part of the chat "${f.title}", with the Scribe's rules, your folder names and the titles below.`, receipt: f.receipt }), e => setProblem(e.message)); return }
    api<Chat>('/api/chats/' + at.chat).then(c => { const x = c.messages.find(x => x.id === at.message); if (x?.receipt) setM(x); else setProblem('This receipt is gone.') }, e => setProblem(e.message)) }, [at])
  const r = m?.receipt, removed = r ? r.removed + r.notes.reduce((n, x) => n + (x.removed ?? 0), 0) : 0
  return <div className="shade" onMouseDown={e => { if (e.target === e.currentTarget) close() }}><div role="dialog" aria-modal="true" aria-label="What was sent to Claude" className="receipt" {...modal}>
    <div className="rtop"><div className="grow"><b>What was sent to Claude</b><div className="dim">{r && `${clock(r.time)} · ${r.route}`}</div></div><button className="x" aria-label="Close" onClick={close}>×</button></div>
    {problem && <p className="rbody bad">{problem}</p>}
    {r && m && <div className="rbody">
      <div><div className="cap">{at.filing ? 'What was filed from' : 'Your prompt'}</div><div className="prompt">{m.text || 'Only the attached files.'}</div></div>
      {r.files.length > 0 && <div><div className="cap">Files you attached</div>{r.files.map((f, i) => <div className="ritem" key={i}>{f.name}</div>)}</div>}
      <div><div className="cap">Notes the Librarian sent with it</div>
        {r.notes.map(n => <button className="ritem" key={n.path} onClick={() => open(n.path)}><span className="dot8" style={{ background: '#5b9cff' }} />{n.title}{n.asked && <span className="dim">· Claude asked for it</span>}</button>)}
        {r.again.map(n => <button className="ritem" key={n.path} onClick={() => open(n.path)}><span className="dot8" style={{ background: '#2f3747' }} />{n.title}<span className="dim">· already in this chat</span></button>)}
        {r.notes.length + r.again.length === 0 && <div className="ritem">None. Nothing in the brain matched.</div>}</div>
      <div><div className="cap">Held back (local only)</div>{r.held.map(n => <div className="ritem" key={n.path}><Lock />{n.title}</div>)}{r.held.length === 0 && <div className="ritem">Nothing.</div>}</div>
      <div><div className="cap">What came back</div><div className="back">{r.back || 'Still answering.'}</div></div>
      <div className="rfoot">{removed > 0 && `${removed} ${removed === 1 ? 'line that looked like a password was' : 'lines that looked like passwords were'} removed first. `}{at.filing ? `This used ${r.tokens?.toLocaleString() ?? 'a few'} tokens. ` : "Besides this: earlier messages in the same chat, the date, and ZER0's instructions. "}Only the lines that matter are sent from long notes.</div>
    </div>}
  </div></div>
}
