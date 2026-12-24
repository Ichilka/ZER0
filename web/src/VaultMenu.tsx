import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { NEW, ready, VaultChoice, vaultBody, type Choice } from './bits'
import type { HubApi } from './hub'

type Known = { path: string; name: string; fixed: boolean; vaults: { path: string; name: string }[] }

function useSwitch(hub: HubApi) {
  const [busy, setBusy] = useState(false)
  const open = (body: object) => {
    setBusy(true)
    api('/api/vault', 'POST', body).then(() => location.reload(), (e: Error) => { setBusy(false); hub.notify("Couldn't open it", e.message, { bad: true }) })
  }
  return { busy, open }
}

/** The list that opens from the vault's name, as in Obsidian. */
export function VaultMenu({ hub, name, close, add, manage }: { hub: HubApi; name: string; close: () => void; add: (kind: 'new' | 'open') => void; manage: () => void }) {
  const [known, setKnown] = useState<Known | null>(null), box = useRef<HTMLDivElement>(null), { busy, open } = useSwitch(hub)
  useEffect(() => { api<Known>('/api/settings').then(setKnown, (e: Error) => hub.notify('Vaults', e.message, { bad: true })) }, [hub.notify])
  useEffect(() => {
    // The vault's name opens and closes the menu itself.
    const away = (e: PointerEvent) => { const t = e.target as HTMLElement; if (!box.current?.contains(t) && !t.closest('.vault')) close() }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [close])
  return <div ref={box} role="dialog" aria-label="Vaults" className="helpmenu vaultmenu" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
    <div className="cap">Vaults</div>
    <div className="hitem current" aria-current="true"><b>{known?.name ?? name}</b><span className="mono cut">{known?.path}</span><i aria-hidden="true">✓</i></div>
    {known?.vaults.map(v => <button key={v.path} autoFocus={false} className="hitem" disabled={busy || known.fixed} onClick={() => open({ kind: 'open', path: v.path, private: [] })}><b>{v.name}</b><span className="mono cut">{v.path}</span></button>)}
    <hr />
    {known?.fixed ? <p>This computer sets the vault with ZER0_VAULT, so it can't be changed here.</p> : <>
      <button autoFocus className="hitem" onClick={() => add('open')}>Open a folder as a vault…</button>
      <button className="hitem" onClick={() => add('new')}>Create a new vault…</button></>}
    <button className="hitem" onClick={manage}>Vault settings</button>
  </div>
}

export function AddVault({ hub, kind, close }: { hub: HubApi; kind: 'new' | 'open'; close: () => void }) {
  const [choice, setChoice] = useState<Choice>({ ...NEW, kind }), [brains, setBrains] = useState(''), { busy, open } = useSwitch(hub)
  useEffect(() => { api<{ brains: string }>('/api/setup').then(x => setBrains(x.brains), () => {}) }, [])
  return <div className="shade">
    <div role="dialog" aria-modal="true" aria-label="Add a vault" className="helpcard addvault" onKeyDown={e => e.key === 'Escape' && close()}>
      <h2>{kind === 'new' ? 'Create a new vault' : 'Open a vault'}</h2><p className="small dim">Chats and filings stay with the vault they belong to.</p>
      <VaultChoice value={choice} set={setChoice} brains={brains} />
      <div className="acts"><button className="btn quiet" onClick={close}>Cancel</button><button className="btn blue strong" disabled={busy || !ready(choice)} onClick={() => open(vaultBody(choice))}>{kind === 'new' ? 'Create and open' : 'Open'}</button></div>
    </div>
  </div>
}
