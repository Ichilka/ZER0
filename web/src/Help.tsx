import { useEffect, useRef, useState } from 'react'
import { api } from './api'

const FAQ: [string, string][] = [
  ['Why did ZER0 pick a smaller model?', 'Quick questions go to Haiku, writing and planning to Sonnet, hard code to Opus. Near a usage limit it also steps down, if you chose that in Settings › Rules. Say “use Opus” for one message, or “switch to Opus” to keep it.'],
  ['What gets sent to Claude?', 'Your message, the chat so far, files you attach, the notes that match, ZER0’s memory and skills list, and what a connected tool returns. Notes marked Local only are never sent. “What was sent” in Activity lists each request.'],
  ['How do I undo something the Scribe filed?', 'Press Undo on the alert, or later next to it in Activity. If you edited the note afterwards, ZER0 leaves your version alone.'],
  ['How do I keep a note private?', 'Open it and mark it Local only, or list whole folders in Settings › Vault.'],
  ['How do I talk to ZER0?', 'Press the mic, or hold Ctrl+Shift+Space. For hands-free, turn on “Hey Zero” in Settings › Talk & listen. On a phone or another device, the mic needs the https address.'],
  ['What can the agents do?', 'Turn them on in Settings › Agents. None of them sends, buys or deletes anything without your Go.'],
  ['How do I back up my brain?', 'Settings › Vault › Download backup. It holds your notes and chats, private notes included, but no passwords or sign-ins. Restoring it makes a new vault and leaves the old one as it is.'],
]

const NEW = [
  'Connect outside tool servers (MCP), with sending and deleting always asking.',
  'Backup and restore, community panels, and this help menu.',
  'Agents: Research Helper, Daily Briefing and your own. ZER0 also remembers preferences and learns skills.',
  'Voice: live dictation, spoken replies, “Hey Zero” and a speed setting.',
]

const TOUR: [string, string][] = [
  ['Your brain', 'Each dot is a note and each line a link. Click a dot to read or edit it. Ctrl+K searches.'],
  ['Ask anything', 'Type or talk in the bar at the bottom. The bubble in it opens your chats. ZER0 asks before it changes anything, unless you pick Auto.'],
  ['It files for you', 'When a chat goes quiet, the Scribe turns what you learned into notes. Every filing has Undo.'],
  ['Make it yours', 'The gear opens Settings. The layout button above the brain moves and removes panels.'],
]

export function Tour({ close }: { close: () => void }) {
  const [i, set] = useState(0)
  return <div className="shade" onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div role="dialog" aria-modal="true" aria-label="Welcome tour" className="helpcard" onKeyDown={e => e.key === 'Escape' && close()}>
      <div className="cap">{i + 1} of {TOUR.length}</div><h2>{TOUR[i][0]}</h2><p>{TOUR[i][1]}</p>
      <div className="acts"><button className="btn quiet" onClick={close}>Skip</button>
        {i > 0 && <button className="btn quiet" onClick={() => set(i - 1)}>Back</button>}
        <button key={i} autoFocus className="btn blue strong" onClick={() => i + 1 < TOUR.length ? set(i + 1) : close()}>{i + 1 < TOUR.length ? 'Next' : 'Done'}</button></div>
    </div>
  </div>
}

function Report() {
  const [text, setText] = useState(''), [logs, setLogs] = useState(true), [said, setSaid] = useState('')
  const make = async () => {
    try {
      const lines = logs ? (await api<{ lines: string }>('/api/report', 'POST')).lines : ''
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([`ZER0 problem report, ${new Date().toISOString()}\n${navigator.userAgent}\n\n${text}\n${lines ? `\nRecent activity:\n${lines}\n` : ''}`], { type: 'text/plain' }))
      a.download = 'zer0-report.txt'; a.click(); URL.revokeObjectURL(a.href)
      setSaid('Saved to your downloads. Read it before you share it.')
    } catch (e) { setSaid((e as Error).message) }
  }
  return <div className="report"><b>Report a problem</b><span className="dim">Say what happened in your own words.</span>
    <textarea aria-label="What happened" rows={3} maxLength={4000} value={text} onChange={e => { setText(e.target.value); setSaid('') }} />
    <label><input type="checkbox" checked={logs} onChange={e => setLogs(e.target.checked)} /> Attach the last 50 activity lines (they can name your notes)</label>
    <button className="btn blue mini" disabled={!text.trim()} onClick={make}>Save report</button>
    {said && <span role="status" className="small">{said}</span>}</div>
}

export function HelpMenu({ close, shortcuts, tour }: { close: () => void; shortcuts: () => void; tour: () => void }) {
  const [q, setQ] = useState(''), [open, setOpen] = useState(''), [news, setNews] = useState(false), box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) close() }
    const t = setTimeout(() => document.addEventListener('pointerdown', away))
    return () => { clearTimeout(t); document.removeEventListener('pointerdown', away) }
  }, [close])
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const found = FAQ.filter(([a, b]) => words.every(w => (a + ' ' + b).toLowerCase().includes(w)))
  return <div ref={box} role="dialog" aria-label="Help" className="helpmenu" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
    <input autoFocus type="search" aria-label="Search help" placeholder="Search help" value={q} onChange={e => setQ(e.target.value)} />
    <div className="cap">Common questions</div>
    {found.length === 0 && <div className="dim">Nothing matches.</div>}
    {found.map(([a, b]) => <div key={a}><button className="hitem" aria-expanded={open === a} onClick={() => setOpen(open === a ? '' : a)}>{a}</button>{open === a && <p>{b}</p>}</div>)}
    <hr />
    <button className="hitem" onClick={shortcuts}>Keyboard shortcuts <span className="mono dim">Ctrl+/</span></button>
    <button className="hitem" onClick={tour}>Replay the welcome tour</button>
    <button className="hitem" aria-expanded={news} onClick={() => setNews(!news)}>What's new</button>
    {news && <ul>{NEW.map(n => <li key={n}>{n}</li>)}</ul>}
    <hr />
    <Report />
  </div>
}
