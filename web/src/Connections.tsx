import { useEffect, useState } from 'react'
import { api } from './api'
import type { HubApi } from './hub'

type Tool = { name: string; about: string; risk: 'read' | 'change' | 'always'; on: boolean }
type Link = { id: string; name: string; url: string; on: boolean; token: boolean; tools: Tool[] }
type Info = { presets: { name: string; url: string; help: string }[]; connections: Link[] }

const RISK = { read: 'Looks things up', change: 'Changes things: asks first, unless Auto', always: 'Always asks' }
const LATER = [['Microsoft 365', 'Outlook mail, calendar, files, Teams'], ['Google', 'Gmail, Calendar, Drive'], ['Password manager', 'e.g. Vaultwarden. ZER0 types passwords in for you. No AI ever sees them.']]

export function ConnectionsPage({ hub }: { hub: HubApi }) {
  const [info, setInfo] = useState<Info | null>(null), [form, setForm] = useState<{ name: string; url: string; token: string; help?: string } | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [open, setOpen] = useState('')
  const fail = (e: Error) => hub.notify('Connections', e.message, { bad: true })
  useEffect(() => { api<Info>('/api/connections').then(setInfo, fail) }, []) // eslint-disable-line
  const change = (path: string, method: string, body?: unknown) => api<Info>('/api/connections/' + path, method, body).then(setInfo, fail)
  const connect = (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    api<Info>('/api/connections', 'POST', { name: form!.name, url: form!.url, token: form!.token }).then(i => { setInfo(i); setForm(null) }, (x: Error) => setError(x.message)).finally(() => setBusy(false))
  }
  const have = new Set(info?.connections.map(c => c.url))
  return <section id="connections"><h1>Connections</h1><p>ZER0 keeps the sign-in; the AI only gets the tools. Sending and deleting always ask. Only connect servers you trust.</p>
    <div className="stack">
      {info?.connections.map(c => <div key={c.id} className="box">
        <div className="srow bare"><span className="grow" style={{ opacity: c.on ? 1 : 0.55 }}><b>{c.name}<small>{c.tools.length} tools</small></b><span className="mono cut">{c.url}</span></span>
          <button className="btn quiet mini" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? '' : c.id)}>Tools</button>
          <button type="button" role="switch" aria-checked={c.on} aria-label={c.name} className="toggle" onClick={() => change(c.id, 'PATCH', { on: !c.on })}><i /></button></div>
        {open === c.id && <>{c.tools.map(t => <label key={t.name} className="tool"><input type="checkbox" checked={t.on} onChange={() => change(c.id, 'PATCH', { off: c.tools.filter(x => x.name === t.name ? x.on : !x.on).map(x => x.name) })} />
          <span className="grow"><b className="mono">{t.name}</b><span>{t.about}</span></span><span className="small dim">{RISK[t.risk]}</span></label>)}
          <div className="acts"><button className="btn quiet mini" onClick={() => change(c.id + '/refresh', 'POST')}>Check again</button>
            <button className="btn quiet mini" onClick={() => confirm(`Disconnect ${c.name}? ZER0 forgets its token.`) && change(c.id, 'DELETE')}>Disconnect</button></div></>}
      </div>)}
      {info?.presets.filter(p => !have.has(p.url)).map(p => <div key={p.name} className="box"><div className="srow bare"><span className="grow"><b>{p.name}</b><span>Repositories, issues, pull requests</span></span>
        <button className="btn quiet mini" onClick={() => { setError(''); setForm({ name: p.name, url: p.url, token: '', help: p.help }) }}>Connect</button></div></div>)}
      {form ? <form className="box solo linkform" onSubmit={connect}>
        <input type="text" aria-label="Name" placeholder="Name" maxLength={40} required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
        <input type="text" aria-label="Server address" placeholder="https://server/mcp" required value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} />
        <input type="password" aria-label="Token" placeholder="Token, if it needs one" autoComplete="off" value={form.token} onChange={e => setForm({ ...form, token: e.target.value })} />
        <span className="small dim">{form.help ?? 'Any MCP server with a web address. Servers that only offer a browser sign-in don’t work yet.'} The token stays on the computer ZER0 runs on.</span>
        {error && <div role="alert" className="bad">{error}</div>}
        <div className="acts"><button type="button" className="btn quiet mini" onClick={() => setForm(null)}>Cancel</button><button className="btn blue mini" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button></div>
      </form> : <button className="padd" onClick={() => { setError(''); setForm({ name: '', url: '', token: '' }) }}>+ Any MCP server</button>}
      {LATER.map(([n, d]) => <div key={n} className="box faint"><div className="srow bare"><span className="grow"><b>{n}</b><span>{d}</span></span><span className="later">Not yet</span></div></div>)}
    </div></section>
}
