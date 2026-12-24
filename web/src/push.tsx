import { useEffect, useState } from 'react'
import { api } from './api'
import { Toggle } from './bits'
import type { HubApi } from './hub'

type Info = { key: string; phones: { name: string; endpoint: string; here: boolean }[] }
const apple = () => /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const device = () => /iPhone/.test(navigator.userAgent) ? 'iPhone' : apple() ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'Computer'
const able = () => isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const worker = async () => { await navigator.serviceWorker.register('/sw.js'); return navigator.serviceWorker.ready }
const tell = (s: PushSubscription) => api('/api/push', 'POST', { subscription: s.toJSON(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, name: device() })
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const mark = (on: boolean) => on ? localStorage.setItem('zer0.push', '1') : localStorage.removeItem('zer0.push')

/** Each start ties this device's alerts to the current sign-in. */
export async function renew() {
  if (!able() || !localStorage.getItem('zer0.push')) return
  try { const s = await (await worker()).pushManager.getSubscription(); if (s) await tell(s); else mark(false) } catch { /* tried again at the next start */ }
}

export function PhoneAlerts({ hub }: { hub: HubApi }) {
  const [info, setInfo] = useState<Info | null>(null), [mine, setMine] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const load = async () => {
    const i = await api<Info>('/api/push'); setInfo(i)
    const s = able() ? await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null
    setMine(s && i.phones.some(p => p.endpoint === s.endpoint) ? s.endpoint : null)
  }
  useEffect(() => { load().catch(() => {}) }, [])
  const run = (job: () => Promise<unknown>) => { setBusy(true); job().then(load).catch((e: Error) => hub.notify("That didn't work", e.message, { bad: true })).finally(() => setBusy(false)) }
  const turnOn = async () => {
    if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for ZER0 in this device\'s settings, then try again.')
    const p = (await worker()).pushManager
    await (await p.getSubscription())?.unsubscribe() // it may belong to an older ZER0
    await tell(await p.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(info!.key) })); mark(true)
  }
  const turnOff = async () => { await (await (await worker()).pushManager.getSubscription())?.unsubscribe(); mark(false); if (mine) await api('/api/push', 'DELETE', { endpoint: mine }) }
  const why = able() ? '' : !isSecureContext ? 'Open ZER0 at its https address to turn this on.' : apple() ? 'On iPhone: tap Share, then Add to Home Screen. Open ZER0 from there and turn this on.' : "This browser can't get alerts."
  return <><div className="srow"><span className="grow"><b>Phone</b><span>{why || 'Alerts on this device, even when ZER0 is closed. They travel encrypted through Apple, Google or Mozilla.'}</span></span>
    {mine && <button className="btn quiet mini" disabled={busy} onClick={() => run(() => api('/api/push/test', 'POST', { endpoint: mine }))}>Send a test</button>}
    <Toggle label="Alerts on this device" on={!!mine} off={!!why || busy || !info} set={on => run(on ? turnOn : turnOff)} /></div>
    {info?.phones.filter(p => p.endpoint !== mine).map(p => <div className="srow" key={p.endpoint}><span className="grow"><span>Also gets alerts: {p.name}</span></span><button className="btn quiet mini" disabled={busy} onClick={() => run(() => api('/api/push', 'DELETE', { endpoint: p.endpoint }))}>Remove</button></div>)}</>
}
