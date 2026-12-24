import { useEffect, useState } from 'react'
import { dollars } from './bits'
import type { Brain } from './api'
import { Ask, FailedCard, FiledAlert } from './Chat'
import { resets, type HubApi } from './hub'
import { Lines, Nodes, NoWifi, Person, Talk } from './icons'
import type { Tab } from './Settings'

export type Screen = 'brain' | 'chats' | 'agents' | 'more' | 'need' | 'activity'
const QUERY = '(max-width:700px),(max-height:500px) and (pointer:coarse)'
export function usePhone() {
  const [phone, set] = useState(() => matchMedia(QUERY).matches)
  useEffect(() => { const m = matchMedia(QUERY), f = () => set(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return phone
}

type Props = {
  brain: Brain; hub: HubApi; screen: Screen; go: (s: Screen) => void; model: string;
  q: string; setQ: (q: string) => void; graph: React.ReactNode; list: React.ReactNode; found: number | null; chat: React.ReactNode; form: React.ReactNode; feed: React.ReactNode
  settings: (t: Tab) => void; fresh: (text: string) => void; openFiled: (title: string, folder: string) => void; lock: () => void; help: () => void; agentCards: React.ReactNode; children: React.ReactNode
}

/** Frames 43 to 48 of the mockup. */
export default function Phone({ brain, hub, screen, go, model, q, setQ, graph, list, found, chat, form, feed, settings, fresh, openFiled, lock, help, agentCards, children }: Props) {
  const st = hub.state, [asList, setAsList] = useState(() => localStorage.getItem('zer0.phonelist') === '1'), [typing, setTyping] = useState(false)
  useEffect(() => localStorage.setItem('zer0.phonelist', asList ? '1' : ''), [asList])
  // iPhone keyboards cover the page instead of shrinking it.
  useEffect(() => {
    const v = window.visualViewport
    if (!v) return
    const fit = () => { const up = window.innerHeight - v.height > 120 && v.scale === 1; document.documentElement.style.setProperty('--vh', up ? v.height + 'px' : '100dvh'); setTyping(up); if (up) window.scrollTo(0, 0) }
    v.addEventListener('resize', fit)
    return () => { v.removeEventListener('resize', fit); document.documentElement.style.removeProperty('--vh') }
  }, [])
  const need = (st?.cards.length ?? 0) + (st?.failed.length ?? 0), filed = st?.filings.filter(f => !f.seen && !f.undone && Date.now() / 1000 - f.time < 86400) ?? []
  const week = st?.usage?.limits.seven_day, percent = week && resets(week.resets) ? Math.round(week.percent ?? 0) : 0, s = st?.settings
  const title = { brain: `${brain.notes.length} notes · your brain`, chats: '', agents: 'Agents', more: 'More', need: 'Waiting on you', activity: 'Activity' }[screen]
  const rows: [string, string, () => void][] = [
    ['AI provider', model, () => settings('providers')], ['Usage', !st?.usage ? 'Not known yet' : st.usage.plan === 'api' ? dollars(st.usage.spent) : `${percent}% of week`, () => settings('spending')], ['Activity', 'Log', () => go('activity')],
    ['Actions', st?.mode === 'auto' ? 'Auto' : 'Ask first', () => hub.act({ type: 'mode', mode: st?.mode === 'auto' ? 'ask' : 'auto' })],
    ['Vault', brain.vault, () => settings('vault')], ['Connections', 'Manage', () => settings('connections')], ['Talk and listen', { auto: 'Auto', voice: 'Always speak', text: 'Text only' }[s?.reply ?? 'auto'] ?? '', () => settings('talk')],
    ['Alerts', localStorage.getItem('zer0.push') ? 'On' : 'Off on this phone', () => settings('alerts')], ['Settings', 'All', () => settings('general')], ['Help', 'Questions, tour', () => help()], ['Lock ZER0', '', lock]]
  const tabs: [Screen, string, React.ReactNode][] = [['brain', 'Brain', <Nodes />], ['chats', 'Chats', <Talk />], ['agents', 'Agents', <Person />], ['more', 'More', <Lines />]]
  return <div className={'phone' + (typing ? ' typing' : '')}>
    <header><h1 className="logo">ZER0</h1>{need > 0 ? <button className="needs" onClick={() => go('need')}>{need} {need === 1 ? 'needs' : 'need'} you</button> : filed.length > 0 && <button className="needs calm" onClick={() => go('need')}>{filed.length} filed</button>}</header>
    {st && !st.online && <div role="status" className="offline"><NoWifi /><span><b>You're offline.</b> {st.waiting.length ? `${st.waiting.length} waiting. ` : ''}Prompts send when you're back.</span></div>}
    {title && <div className="ptitle"><span className="grow">{title}</span>{screen === 'brain' && !q && brain.notes.length > 0 && <button className="link" onClick={() => setAsList(!asList)}>{asList ? 'Show graph' : 'Show list'}</button>}{screen === 'activity' && <button className="link" onClick={() => go('more')}>Back</button>}</div>}
    <main>
      {screen === 'brain' && <><input className="psearch" type="search" aria-label="Search the brain" placeholder="Search notes" value={q} onChange={e => setQ(e.target.value)} />
        {found !== null && <div className="count" aria-live="polite">{found} {found === 1 ? 'note matches' : 'notes match'}</div>}
        {brain.notes.length === 0 ? <div className="pempty"><h2>Your brain is empty</h2><p>Every finished chat becomes a note here. Type below to start.</p></div> : <div className="pfill">{q.trim() || asList ? list : graph}</div>}</>}
      {screen === 'chats' && <div className="pfill">{chat}</div>}
      {screen === 'agents' && <div className="pscroll">{agentCards}</div>}
      {screen === 'more' && <div className="pscroll">{rows.map(([n, v, f]) => <button key={n} className="pcard prow" onClick={f}><b className="grow">{n}</b><span className="cut">{v}</span></button>)}</div>}
      {screen === 'need' && <div className="pscroll">{st?.cards.map(c => <Ask key={c.id} card={c} act={hub.act} />)}
        {st && [...st.failed].sort((a, b) => b.time - a.time).map(f => <FailedCard key={f.message} f={f} act={hub.act} fresh={fresh} />)}
        {filed.map(f => <FiledAlert key={f.id} f={f} earlier={[]} hub={hub} open={openFiled} />)}
        {need + filed.length === 0 && <p className="dim">Nothing is waiting on you.</p>}</div>}
      {screen === 'activity' && <div className="pscroll">{feed}</div>}
    </main>
    {(screen === 'brain' || screen === 'chats') && form}
    <nav aria-label="Main">{tabs.map(([id, n, icon]) => <button key={id} aria-current={screen === id || (id === 'more' && screen === 'activity') ? 'page' : undefined} onClick={() => go(id)}>{icon}{n}</button>)}</nav>
    {children}
  </div>
}
