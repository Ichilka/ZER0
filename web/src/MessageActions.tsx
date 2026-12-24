import { useState } from 'react'
import { Check, Copy, Quote, Speaker, Stop } from './icons'
import { speak, stopSpeaking, useSpeaking } from './voice'

const ago = (time: number) => {
  const m = Math.floor((Date.now() / 1000 - time) / 60)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : new Date(time * 1000).toLocaleDateString()
}

export async function copyText(text: string, fail: (message: string) => void) {
  try { await navigator.clipboard.writeText(text); return true } catch { fail("Your browser didn't allow copying."); return false }
}

/** Copy, read aloud and reply, shown when the pointer is on a message. */
export function MessageActions({ id, text, time, reply, fail }: { id: string; text: string; time: number; reply: (text: string) => void; fail: (message: string) => void }) {
  const [copied, setCopied] = useState(false), speaking = useSpeaking() === id
  return <div className="msgacts">
    <button type="button" aria-label="Copy" title="Copy" onClick={async () => { if (await copyText(text, fail)) { setCopied(true); setTimeout(() => setCopied(false), 1500) } }}>{copied ? <Check /> : <Copy />}</button>
    <button type="button" aria-label={speaking ? 'Stop reading' : 'Read aloud'} title={speaking ? 'Stop reading' : 'Read aloud'} onClick={() => { if (speaking) stopSpeaking(); else speak(text, id).catch((e: Error) => fail(e.message)) }}>{speaking ? <Stop /> : <Speaker />}</button>
    <button type="button" aria-label="Reply to this" title="Reply to this" onClick={() => reply(text)}><Quote /></button>
    <span>{ago(time)}</span>
  </div>
}
