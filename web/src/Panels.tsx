import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import type { HubApi, Settings as S } from './hub'

export type Panel = { id: string; name: string; about: string }
export type PanelData = { vault: string; notes: number; groups: { name: string; count: number }[]; activity: { time: string; text: string }[] }

export function usePanels(changed: unknown) {
  const [panels, set] = useState<Panel[]>([])
  const load = useCallback(() => api<{ plugins: Panel[] }>('/api/plugins').then(r => set(r.plugins), () => {}), [])
  useEffect(() => { load() }, [load, changed])
  return { panels, load }
}

/** A stranger's code in a sealed frame: it gets this summary and nothing else. */
export function PanelFrame({ id, name, data }: { id: string; name: string; data: PanelData }) {
  const frame = useRef<HTMLIFrameElement>(null), said = JSON.stringify(data)
  const send = useCallback(() => frame.current?.contentWindow?.postMessage({ type: 'zer0', ...JSON.parse(said) }, '*'), [said])
  useEffect(() => { send() }, [send])
  return <iframe ref={frame} className="panelframe" title={name} sandbox="allow-scripts" src={`/api/plugins/${id}/page`} onLoad={send} />
}

export function CommunityPanels({ s, save, hub }: { s: S; save: HubApi['save']; hub: HubApi }) {
  const { panels, load } = usePanels(s.layout.length)
  const fail = (e: Error) => hub.notify('Panels', e.message, { bad: true })
  const add = (path: string, body?: unknown) => api(path, 'POST', body).then(load, fail)
  const show = (id: string, on: boolean) => save({ layout: on ? [...s.layout, [`plugin:${id}`, 'R']] : s.layout.filter(x => x[0] !== `plugin:${id}`) })
  return <><div className="cap">Community panels</div>
    <div className="box">
      {panels.map(p => { const on = s.layout.some(x => x[0] === `plugin:${p.id}`); return <div key={p.id} className="srow"><span className="grow"><b>{p.name}</b><span>{p.about}</span></span>
        <button className="btn quiet mini" onClick={() => confirm(`Remove the panel ${p.name}?`) && api('/api/plugins/' + p.id, 'DELETE').then(load, fail)}>Remove</button>
        <button type="button" role="switch" aria-checked={on} aria-label={p.name} className="toggle" onClick={() => show(p.id, !on)}><i /></button></div> })}
      <div className="srow"><span className="grow"><b>Add a panel</b><span>One HTML file. It runs sealed: no network and no sign-in. It can show note counts and recent activity.</span></span>
        {!panels.some(p => p.id === 'brain-counts') && <button className="btn quiet mini" onClick={() => add('/api/plugins/example')}>Add the example</button>}
        <label className="btn quiet mini">Choose file<input type="file" accept=".html,text/html" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) f.text().then(html => add('/api/plugins', { html })) }} /></label></div>
    </div></>
}

export function Backup({ hub }: { hub: HubApi }) {
  const [busy, setBusy] = useState(false)
  const restore = async (file: File) => {
    setBusy(true)
    try {
      const r = await fetch('/api/backup/restore', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file })
      const body = await r.json().catch(() => null)
      if (!r.ok) throw new Error(body?.detail ?? "That didn't restore.")
      hub.notify('Restored', `It's a new vault called “${body.name}”. Open it with “Open another vault”.`)
    } catch (e) { hub.notify('Not restored', (e as Error).message, { bad: true }) }
    setBusy(false)
  }
  return <><div className="cap">Backup</div><div className="box">
    <div className="srow"><span className="grow"><b>Download a backup</b><span>This vault's notes and chats, private notes included. No passwords or sign-ins. Keep it somewhere safe.</span></span><a className="btn quiet mini" href="/api/backup" download>Download backup</a></div>
    <div className="srow"><span className="grow"><b>Restore a backup</b><span>Makes a new vault. Nothing you have now is changed.</span></span>
      <label className="btn quiet mini">{busy ? 'Restoring…' : 'Choose file'}<input type="file" accept=".zip" hidden disabled={busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) restore(f) }} /></label></div>
  </div></>
}
