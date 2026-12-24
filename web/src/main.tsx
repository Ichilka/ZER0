import '@fontsource-variable/inter/index.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import './styles.css'
import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, ApiError } from './api'
import Dashboard from './Dashboard'
import { applyScale } from './scale'
import Setup, { type SetupInfo } from './Setup'

type AuthState = { ready: boolean; code: boolean; signedIn: boolean }

function App() {
  const [state, setState] = useState<AuthState | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => api<AuthState>('/api/auth').then(s => { setState(s); setError('') }, (e: ApiError) => setError(e.message)), [])
  useEffect(() => {
    load()
    const out = () => setState(s => s && { ...s, signedIn: false })
    window.addEventListener('zer0-signed-out', out)
    return () => window.removeEventListener('zer0-signed-out', out)
  }, [load])
  if (error) return <div className="door"><h1 className="logo big">ZER0</h1><div className="doorbox"><div role="alert">{error}</div><button className="primary" onClick={load}>Try again</button></div></div>
  if (!state) return null
  return state.signedIn ? <Inside /> : <Door first={!state.ready} coded={state.code} done={load} />
}

function Inside() {
  const [info, setInfo] = useState<SetupInfo | null>(null), [error, setError] = useState('')
  const load = () => api<SetupInfo>('/api/setup').then(i => { setInfo(i); setError('') }, (e: ApiError) => setError(e.message))
  useEffect(() => { load() }, [])
  if (error) return <div className="door"><h1 className="logo big">ZER0</h1><div className="doorbox"><div role="alert">{error}</div><button className="primary" onClick={load}>Try again</button></div></div>
  if (!info) return null
  return info.done ? <Dashboard /> : <Setup info={info} done={load} />
}

function Door({ first, coded, done }: { first: boolean; coded: boolean; done: () => void }) {
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    // Read the box itself too: a password manager can fill it without React hearing about it.
    const typed = (e.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>('input[type=password]')?.value || password
    if (busy) return
    if (first && password !== again) return setError("The two passwords don't match.")
    setBusy(true)
    try {
      await api(first ? '/api/auth/create' : '/api/auth/sign-in', 'POST', first ? { password, code } : { password: typed })
      done()
    } catch (x) { setError((x as Error).message); setBusy(false) }
  }
  return (
    <div className="door">
      <h1 className="logo big">ZER0</h1>
      <form className="doorbox" onSubmit={submit} onKeyDown={e => {
        // Some browsers and password managers don't submit on Enter by themselves.
        const box = e.target as HTMLInputElement
        if (e.key === 'Enter' && box.tagName === 'INPUT' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.requestSubmit() }
      }}>
        <h2>{first ? 'Choose a password' : 'Welcome back'}</h2>
        <p>{first ? 'It protects your brain when other devices connect. Use at least 8 characters.' : 'Enter your ZER0 password.'}</p>
        <input type="text" name="username" autoComplete="username" value="owner" readOnly hidden />
        <input type="password" aria-label="Password" placeholder="Password" autoFocus required minLength={first ? 8 : undefined} autoComplete={first ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} />
        {first && <input type="password" aria-label="Password again" placeholder="Password again" required autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} />}
        {first && coded && <><input type="text" aria-label="Setup code" placeholder="Setup code" required autoComplete="off" autoCapitalize="characters" value={code} onChange={e => setCode(e.target.value)} />
          <p>The code proves this is your server. In ZER0's container, run <code>zer0 code</code>. On Proxmox: <code>pct exec NUMBER -- zer0 code</code>, with your container's number in place of NUMBER.</p></>}
        {error && <div role="alert" className="bad">{error}</div>}
        <button className="primary" disabled={busy}>{first ? 'Save and open' : 'Open'}</button>
      </form>
    </div>
  )
}

applyScale()
createRoot(document.getElementById('root')!).render(<App />)
