import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { Cards, ConnectClaude, MicTest, NEW, ready, REPLIES, VaultChoice, vaultBody, VoicePick, type Choice, type Claude } from './bits'
import { PLAN } from './plan'
import { cap } from './hub'

export type SetupInfo = { done: boolean; starter: string; brains: string }
type Conflict = { line: string; why: string }
type Kind = 'starter' | 'guided' | 'own' | 'keep'
const QUESTIONS = [['What do you mostly use AI for?', 'e.g. IT work, research, side projects, meal planning'], ['When is a big model worth it?', 'e.g. coding, long documents, anything with money'], ['What should always be filed to the brain?', 'e.g. fixes, decisions, research']]
const AGENTS = [['librarian', 'Librarian', 'Finds the notes that matter and hands them to the AI with your question. Read-only.'], ['scribe', 'Scribe', 'Files finished answers, fixes and decisions as notes. The only agent that writes.']]
const PRESETS = [['daily-briefing', 'Daily Briefing', 'A short summary each weekday morning.'], ['research-helper', 'Research Helper', 'Looks things up on the web and links its sources.']] as const
/** Nothing is saved until "Open the brain" on the last step. */
export default function Setup({ info, done }: { info: SetupInfo; done: () => void }) {
  const [step, setStep] = useState(1), [vault, setVault] = useState<Choice>(NEW), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [claude, setClaude] = useState<Claude | null>(null)
  const [picked, setPicked] = useState<Kind | null>(null), [answers, setAnswers] = useState(['', '', '']), [written, setWritten] = useState(''), [asking, setAsking] = useState(true)
  const [own, setOwn] = useState<{ name: string; text: string } | null>(null), [clashes, setClashes] = useState<Conflict[]>([])
  const [on, setOn] = useState(['librarian', 'scribe']), [reply, setReply] = useState('text'), [voice, setVoice] = useState('am_michael'), [speed, setSpeed] = useState(1)
  const file = useRef<HTMLInputElement>(null), head = useRef<HTMLHeadingElement>(null)
  const check = () => api<Claude>('/api/claude').then(setClaude, () => setClaude({ signedIn: false }))
  useEffect(() => { check() }, [])
  useEffect(() => { if (step > 1) head.current?.focus() }, [step])
  const has = vault.kind === 'open' && !!vault.look?.rules, kind: Kind = picked === 'keep' && !has ? 'starter' : picked ?? (has ? 'keep' : 'starter')
  const can = step === 1 ? ready(vault) : step === 3 ? (kind === 'guided' ? !asking && !!written.trim() : kind === 'own' ? !!own : true) : true

  const write = async () => {
    setBusy(true); setError('')
    try { const r = await api<{ text: string; conflicts: Conflict[] }>('/api/setup/write', 'POST', { answers }); setWritten(r.text); setAsking(false) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  const read = async (f?: File) => {
    setError('')
    if (!f) return
    if (!/\.(md|txt)$/i.test(f.name) || f.size > 40_000) return setError('Pick a .md or .txt file of at most 40 KB.')
    const text = (await f.text()).replace(/\r\n/g, '\n')
    if (!text.trim() || text.includes('\0')) return setError("That file is empty, or it isn't text.")
    try { setClashes((await api<{ conflicts: Conflict[] }>('/api/setup/check', 'POST', { text })).conflicts); setOwn({ name: f.name, text }) } catch (e) { setError((e as Error).message) }
  }
  const finish = async (sample = false) => {
    setBusy(true); setError('')
    const rules = sample || kind === 'starter' ? { kind: 'starter' } : kind === 'keep' ? { kind } : { kind: 'text', text: kind === 'own' ? own!.text : written }
    try { await api('/api/setup', 'POST', { vault: sample ? { kind: 'sample' } : vaultBody(vault), rules, agents: on, reply, voice, speed }); if (reply !== 'text') localStorage.setItem('zer0.askwake', '1'); done() } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const H = (t: string) => <h1 ref={head} tabIndex={-1}>{t}</h1>
  const kinds: [Kind, string, string][] = [...(has ? [['keep', 'Keep the vault’s file', 'It already has an ORCHESTRATOR.md.'] as [Kind, string, string]] : []), ['starter', has ? 'Starter' : 'Starter (recommended)', 'Simple rules that work for most people.'], ['guided', 'Answer 3 questions', 'ZER0 tailors the rules to you.'], ['own', 'Use my own file', 'Already have one? Bring it.']]
  const from = { starter: 'starter', guided: 'from your answers', own: 'your file', keep: "the vault's own" }[kind]

  return <div className="setup"><div className="logo big">ZER0</div><div className="stepno">First-time setup · step {step} of 6</div>
    <div className="dots" aria-hidden="true">{[1, 2, 3, 4, 5, 6].map(n => <span key={n} className={n <= step ? 'on' : ''} />)}</div>
    <div className="setupbox">
      {step === 1 && <>{H('Set up your brain')}<p>ZER0 keeps everything in an Obsidian vault: plain Markdown files on your own computer. Every AI you connect shares it.</p>
        <VaultChoice value={vault} set={setVault} brains={info.brains} />
        <div className="note1">Just looking? <button type="button" className="link" disabled={busy} onClick={() => finish(true)}>Try ZER0 with made-up notes first</button>. You can open your own vault later in Settings.</div></>}
      {step === 2 && <>{H('Connect your AI')}<p>Claude is the only one for now. More come later in Settings › Providers.</p>
        <div className="stack"><div className={'box' + (claude?.signedIn ? ' good' : '')}><div className="srow bare"><span className="grow"><b>Claude</b><span>{claude?.mode === 'plan' && PLAN ? PLAN.about : 'Claude Code, with your Anthropic API key'}</span></span><span className={'state' + (claude?.signedIn ? ' ok' : '')}>{!claude ? 'Checking…' : claude.signedIn ? 'Connected' : 'Not connected'}</span></div>
          {claude && (!claude.signedIn || claude.mode === 'api') && <ConnectClaude status={claude} check={check} />}</div>
          {['ChatGPT', 'Gemini', 'Grok', 'Other AI, or a model on your own computer'].map(n => <div key={n} className="box faint"><div className="srow bare"><span className="grow"><b>{n}</b></span><span className="later">Later</span></div></div>)}</div>
        <div className="note1">{claude?.mode === 'plan' && PLAN ? PLAN.setup : 'An API key is billed for each use. Quick questions and filing go to the smallest model, which costs the least.'}{claude && !claude.signedIn && ' You can also continue and connect it later.'}</div></>}
      {step === 3 && <>{H('Pick your orchestrator')}<p>Every prompt goes to it first. ZER0 picks the right model size for the job.</p>
        <div className="cards"><div className="pick radio" aria-current="true"><i /><span><b>Claude</b><span>{!claude?.signedIn ? 'Not connected yet' : claude.mode === 'plan' ? `Your ${cap(claude.plan ?? 'Claude')} plan` : 'Your API key'}</span></span></div></div>
        <div className="note1">You have one AI, so it orchestrates.</div>
        <div className="cap up">Its instructions (<span className="mono">ORCHESTRATOR.md</span>)</div>
        <Cards value={kind} set={k => { setPicked(k as Kind); setError('') }} options={kinds} />
        {kind === 'starter' && <><pre className="rules">{info.starter}</pre><div className="note1">Plain rules anyone can read. Edit it any time; it lives in your vault.</div></>}
        {kind === 'keep' && <div className="note1">Nothing changes. You can read and edit it in Settings › Vault.</div>}
        {has && kind !== 'keep' && <div className="note1">The vault's current file moves to its Archive folder.</div>}
        {kind === 'guided' && (asking ? <><div className="stack up">{QUESTIONS.map(([question, hint], i) => <label className="lab" key={question}>{question}<input value={answers[i]} maxLength={600} placeholder={hint} onChange={e => setAnswers(a => a.map((x, k) => k === i ? e.target.value : x))} /></label>)}</div>
          <div className="inline up"><span className="note1 grow">Claude turns your answers into ORCHESTRATOR.md. You check it before it's saved.</span><button type="button" className="btn soft" disabled={busy || !claude?.signedIn || !answers.some(a => a.trim())} onClick={write}>{busy ? 'Writing…' : 'Write my rules'}</button></div>{claude && !claude.signedIn && <div className="note1">This needs Claude. Connect it in step 2, or use the starter.</div>}</>
          : <><div className="inline up"><span className="note1 grow">What Claude wrote from your answers. You can edit it here.</span><button type="button" className="btn quiet mini" disabled={busy} onClick={() => setAsking(true)}>Edit answers</button><button type="button" className="btn quiet mini" disabled={busy} onClick={write}>{busy ? 'Writing…' : 'Write again'}</button></div><textarea className="rules" aria-label="Your rules" value={written} maxLength={40000} onChange={e => setWritten(e.target.value)} /></>)}
        {kind === 'own' && <><input ref={file} type="file" accept=".md,.txt" hidden onChange={e => { read(e.target.files?.[0]); e.target.value = '' }} />
          {!own ? <button type="button" className="dash" onClick={() => file.current?.click()} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); read(e.dataTransfer.files[0]) }}>Choose a .md or .txt file, or drop it here<span>Any plain rules work. ZER0 saves it to your vault as ORCHESTRATOR.md.</span></button>
            : <><div className="found"><span className="chip mono">MD</span><span className="grow"><b>{own.name}</b><span>{Math.max(1, Math.round(own.text.length / 1024))} KB · saved as ORCHESTRATOR.md</span></span><button type="button" className="btn quiet mini" onClick={() => { setOwn(null); setClashes([]) }}>Choose another</button></div><pre className="rules">{own.text}</pre>
              {clashes.length > 0 && <div className="warnbox">{clashes.length === 1 ? '1 line conflicts' : `${clashes.length} lines conflict`} with a hard rule. ZER0 keeps the hard rule:{clashes.map((c, i) => <div key={i}>"{c.line}": {c.why}</div>)}</div>}</>}</>}</>}
      {step === 4 && <>{H('Pick your starter agents')}<p>Agents are helpers that work in the background. These two run the brain; the rest are optional presets.</p>
        <div className="stack">{AGENTS.map(([id, n, d]) => { const y = on.includes(id); return <button type="button" key={id} className="pick agentpick" role="switch" aria-checked={y} onClick={() => setOn(y ? on.filter(x => x !== id) : [...on, id])}><span className="grow"><b>{n}<small className="rec">recommended</small></b><span>{d}</span></span><span className={'toggle fake' + (y ? ' on' : '')}><i /></span></button> })}
          {PRESETS.map(([id, n, d]) => { const y = on.includes(id); return <button type="button" key={id} className="pick agentpick" role="switch" aria-checked={y} onClick={() => setOn(y ? on.filter(x => x !== id) : [...on, id])}><span className="grow"><b>{n}</b><span>{d}</span></span><span className={'toggle fake' + (y ? ' on' : '')}><i /></span></button> })}</div>
        <div className="note1">Each one becomes a file in <span className="mono">agents/</span>.</div></>}
      {step === 5 && <>{H('Talk and listen')}<p>Choose how answers come back. Speech is worked out on the computer ZER0 runs on. You can turn on “Hey Zero” later in Settings.</p>
        <div className="cap">Answers</div><Cards value={reply} set={setReply} options={REPLIES} /><div className="cap up">Voice</div><div className="box"><VoicePick value={voice} set={setVoice} /><label className="setspeed">Speaking speed<input type="range" min={0.7} max={1.6} step={0.05} value={speed} onChange={e => setSpeed(Number(e.target.value))} /><span className="mono">{speed.toFixed(2)}×</span></label></div>
        <div className="cards two2 up"><MicTest /><div className="tile"><b>Push to talk</b><span>Hold to talk. Change it in Settings › Keyboard shortcuts.</span><span className="chip mono">Ctrl+Shift+Space</span></div></div></>}
      {step === 6 && <>{H("You're set")}<p>Your vault opens every time ZER0 starts.</p>
        <div className="box">{[['Vault', vault.kind === 'new' ? `${vault.name} (new)` : `${vault.look?.name} (existing)`], ...(vault.kind === 'open' ? [['Local only', vault.private.join(', ') || 'nothing yet']] : []), ['Connected', claude?.signedIn ? 'Claude' : 'none yet'], ['Orchestrator', 'Claude'], ['Instructions', `ORCHESTRATOR.md (${from})`], ['Agents', AGENTS.filter(a => on.includes(a[0])).map(a => a[1]).join(', ') || 'none'], ['Answers', `${{ auto: 'Auto', voice: 'Always speak', text: 'Text only' }[reply]} · ${cap(voice)} voice`]].map(([k, v]) => <div className="srow sum" key={k}><span>{k}</span><b>{v}</b></div>)}</div>
        <div className="note1">Try saying: "What can you do?" or "Remember that my backup runs at noon."</div></>}
      {error && <div role="alert" className="bad up">{error}</div>}
      <div className="setupfoot"><button type="button" className="backlink" disabled={step === 1 || busy} onClick={() => { setError(''); setStep(step - 1) }}>← Back</button>
        {step < 6 ? <button type="button" className="primary" disabled={!can || busy} onClick={() => { setError(''); setStep(step + 1) }}>Continue</button> : <button type="button" className="primary" disabled={busy} onClick={() => finish()}>{busy ? 'Setting up…' : 'Open the brain'}</button>}</div>
    </div></div>
}
