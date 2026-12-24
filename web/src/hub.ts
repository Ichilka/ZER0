import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'

export type ChatRow = { id: string; title: string; updated: number; provider: string; model: string | null; filed: { state: 'open' | 'filed' | 'nothing' | 'undone'; notes: string[] } }
export type Filing = { id: string; chat: string; time: number; log: string; stamp: string; seen: boolean; undone: boolean; notes: { title: string; folder: string; new: boolean }[]; skill?: boolean }
export type Planned = { view: { title: string; folder: string; new: boolean; adds: string; changed: { old: string; new: string }[]; links: string[]; archived: string }[]; skipped: string; filed: string[] }
type At = { chat: string; message: string; time: number }
export type Failed = At & { text: string; kind: string; tries: number; seconds: number; notes: number; resets?: number; question: string }
export type Waiting = At & { text: string; why: string; after: number }
export type Run = { text: string; doing: string; message: string; route: string }
export type Card = { id: string; chat: string; text: string }
export type Usage = { plan: string | null; at: number; spent?: number; limits: Record<string, { percent: number | null; resets: string | number | null }> }
export type Settings = {
  mode: 'ask' | 'auto'; model: string | null; never: string[]; limit_percent: number; limit_action: string; agents_off: string[]; keep_transcript: boolean; agents_on: string[]; learn: boolean; merge_skills: boolean; briefing_place: string; briefing_time: string
  layout: [string, 'L' | 'R'][]; view: 'graph' | 'list'; hidden: string[]; pill: boolean; speak_closed: boolean; keys: Record<string, string>; reply: string; voice: string; speed: number
  alerts: Record<'pop' | 'sound' | 'needs' | 'fail' | 'usage' | 'done', boolean>; quiet: string; local_only: string[]
  graph: { source: string; colors: Record<string, string>; size: number; line: number; names: boolean }
}
export type State = {
  chats: ChatRow[]; receipts: (At & { route: string; notes: number; filing?: boolean })[]; waiting: Waiting[]; failed: Failed[]; running: Record<string, Run>
  filing: string; filings: Filing[]; cards: Card[]; mode: 'ask' | 'auto'; model: string | null; usage: Usage | null; briefing: { date: string | null; seen: boolean }; online: boolean; health: string; settings: Settings
}
export type Attached = { id: string; name: string; kind: string; size: number }
export type Item = { path: string; title: string; asked?: boolean; removed?: number }
export type Receipt = { time: number; route: string; notes: Item[]; held: Item[]; again: Item[]; files: { name: string }[]; removed: number; back: string; seconds?: number; tokens?: number }
export type Message = { id: string; who: 'you' | 'zero'; text: string; time: number; model?: string; status?: string; files?: Attached[]; receipt?: Receipt }
export type Chat = { id: string; title: string; updated: number; provider: string; messages: Message[] }
export type Notice = { key: number; title: string; text: string; offer?: string; bad?: boolean; kind?: string }

export function useHub() {
  const [state, setState] = useState<State | null>(null)
  const [live, setLive] = useState(false)
  const [notices, setNotices] = useState<Notice[]>([])
  const socket = useRef<WebSocket | null>(null), waiting = useRef(new Map<number, (chat: string | null | Error) => void>()), count = useRef(0)

  const dismiss = useCallback((key: number) => setNotices(n => n.filter(x => x.key !== key)), [])
  const notify = useCallback((title: string, text: string, more: Partial<Notice> = {}) => {
    const key = ++count.current
    setNotices(n => [{ key, title, text, ...more }, ...n].slice(0, 3))
    if (!more.offer) setTimeout(() => dismiss(key), 6000)
  }, [dismiss])

  useEffect(() => {
    let over = false, timer = 0, wait = 500
    // The server doesn't buzz a phone about something already on a screen.
    const here = () => { if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: 'here', on: !document.hidden })) }
    document.addEventListener('visibilitychange', here)
    const open = () => {
      const s = new WebSocket(location.origin.replace(/^http/, 'ws') + '/ws')
      socket.current = s
      s.onopen = here
      s.onmessage = e => {
        const m = JSON.parse(e.data)
        if (m.type === 'state') { wait = 500; setLive(true); setState(m) }
        else if (m.type === 'text') setState(st => st?.running[m.chat] ? { ...st, running: { ...st.running, [m.chat]: { ...st.running[m.chat], text: st.running[m.chat].text + m.text } } } : st)
        else if (m.type === 'notice') notify(m.title, m.text, { offer: m.offer, bad: m.bad, kind: m.kind })
        else if (m.type === 'sent') { waiting.current.get(m.ref)?.(m.chat); waiting.current.delete(m.ref) }
        else if (m.type === 'refused') {
          const f = waiting.current.get(m.ref); waiting.current.delete(m.ref)
          if (f) f(new Error(m.text)); else notify("That didn't work", m.text, { bad: true })
        }
      }
      s.onclose = () => {
        if (over) return
        setLive(false)
        waiting.current.forEach(f => f(new Error('ZER0 lost the connection. Check the chat before sending again.'))); waiting.current.clear()
        api<{ signedIn: boolean }>('/api/auth').then(a => { if (!a.signedIn) window.dispatchEvent(new Event('zer0-signed-out')) }, () => {})
        timer = window.setTimeout(open, wait); wait = Math.min(wait * 2, 8000)
      }
    }
    open()
    return () => { over = true; document.removeEventListener('visibilitychange', here); clearTimeout(timer); socket.current?.close() }
  }, [notify])

  const act = useCallback((m: object) => {
    if (socket.current?.readyState !== WebSocket.OPEN) { notify('Not connected', "ZER0 isn't answering. It reconnects by itself.", { bad: true }); return false }
    socket.current.send(JSON.stringify(m)); return true
  }, [notify])
  const send = useCallback((text: string, chat: string | null, files: string[]) => new Promise<string | null>((ok, no) => {
    const ref = ++count.current
    waiting.current.set(ref, r => r instanceof Error ? no(r) : ok(r))
    if (!act({ type: 'send', ref, text, chat, files })) { waiting.current.delete(ref); no(new Error('')) }
  }), [act])
  /** Show the change at once; the server saves it and tells every other open page. */
  const save = useCallback((change: Partial<Settings>) => {
    setState(st => st && { ...st, settings: { ...st.settings, ...change } })
    return api('/api/settings', 'PATCH', change).then(() => true, (e: Error) => { notify('Not saved', e.message, { bad: true }); act({ type: 'refresh' }); return false })
  }, [notify, act])
  return { state, live, notices, notify, dismiss, act, send, save }
}
export type HubApi = ReturnType<typeof useHub>

/** The open chat's messages, fetched again whenever it changes. */
export function useThread(id: string | null, updated: number | undefined) {
  const [chat, setChat] = useState<Chat | null>(null)
  useEffect(() => {
    if (!id || updated === undefined) return setChat(null)
    let stale = false
    api<Chat>('/api/chats/' + id).then(c => { if (!stale) setChat(c) }, () => {})
    return () => { stale = true }
  }, [id, updated])
  return chat?.id === id ? chat : null
}

export const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
export const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
export function resets(value: string | number | null | undefined, long = false) {
  if (!value) return ''
  const d = new Date(typeof value === 'number' ? value * 1000 : value)
  if (isNaN(+d) || +d < Date.now()) return ''
  return +d - Date.now() < 20 * 3600e3 ? clock(+d / 1000) : d.toLocaleDateString([], { weekday: long ? 'long' : 'short' })
}
