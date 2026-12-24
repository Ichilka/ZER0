import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api } from './api'

const RATE = 16000
/** Sound louder than this counts as talking (a guess; it rises with a noisy room). */
const QUIETEST = 0.012

type Piece = { samples: Float32Array; level: number; talking: boolean }

/** Opens the chosen microphone and passes 16 kHz pieces to `on`. Returns a function that closes it. */
async function capture(on: (p: Piece) => void): Promise<() => void> {
  if (!navigator.mediaDevices) throw new Error('The microphone needs a secure (https) address on this device.')
  const mic = localStorage.getItem('zer0.mic')
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, ...(mic ? { deviceId: { ideal: mic } } : {}) } })
  } catch (e) {
    throw new Error((e as Error).name === 'NotAllowedError' ? 'The browser blocked the microphone. Allow it for this page, then try again.' : 'No microphone found.')
  }
  const audio = new AudioContext()
  const wake = () => { audio.resume().catch(() => {}) }
  window.addEventListener('pointerdown', wake) // iPhones only start sound after a tap
  const close = () => { window.removeEventListener('pointerdown', wake); stream.getTracks().forEach(t => t.stop()); audio.close().catch(() => {}) }
  try {
    await audio.audioWorklet.addModule('/recorder.js')
    const node = new AudioWorkletNode(audio, 'zer0-recorder'), step = audio.sampleRate / RATE
    let floor = QUIETEST / 3
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      const from = e.data, samples = new Float32Array(Math.floor(from.length / step))
      let sum = 0
      for (let i = 0; i < samples.length; i++) {
        const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step))
        let v = 0
        for (let j = a; j < b; j++) v += from[j]
        samples[i] = v / (b - a); sum += samples[i] ** 2
      }
      const level = Math.sqrt(sum / (samples.length || 1)), talking = level > Math.max(QUIETEST, floor * 3)
      if (!talking) floor = floor * 0.9 + level * 0.1
      on({ samples, level: Math.min(1, level * 8), talking })
    }
    audio.createMediaStreamSource(stream).connect(node)
    node.connect(audio.destination) // it stays silent; this keeps it running
    wake()
  } catch (e) { close(); throw e }
  return close
}

function wav(pieces: Float32Array[]): Blob {
  const n = pieces.reduce((t, p) => t + p.length, 0), view = new DataView(new ArrayBuffer(44 + n * 2))
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true)
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, n * 2, true)
  let at = 44
  for (const p of pieces) for (const v of p) { view.setInt16(at, Math.max(-1, Math.min(1, v)) * 32767, true); at += 2 }
  return new Blob([view], { type: 'audio/wav' })
}

async function hear<T>(pieces: Float32Array[], how: 'final' | 'quick' | 'wake'): Promise<T> {
  const r = await fetch('/api/voice/hear' + (how === 'final' ? '' : `?${how}=1`), { method: 'POST', body: wav(pieces) })
  const data = await r.json().catch(() => null)
  if (r.status === 401) window.dispatchEvent(new Event('zer0-signed-out'))
  if (!r.ok) throw new Error(data?.detail ?? "ZER0 couldn't hear that.")
  return data as T
}

// --- dictation ---

type Take = { pieces: Float32Array[]; close?: () => void; over: boolean }

export type Dictation = { on: boolean; finishing: boolean; text: string; level: number; start: (handsFree?: boolean) => void; stop: (send: boolean) => void; cancel: () => void }

/** `done` gets the final words. `handsFree` stops by itself after a pause and sends. */
export function useDictation(done: (text: string, send: boolean) => void, fail: (message: string) => void): Dictation {
  const [state, set] = useState({ on: false, finishing: false, text: '', level: 0 })
  const rec = useRef<Take | null>(null)
  const latest = useRef({ done, fail })
  latest.current = { done, fail }

  const end = () => { const r = rec.current; rec.current = null; if (r) { r.over = true; r.close?.() } return r }
  const cancel = () => { end(); set({ on: false, finishing: false, text: '', level: 0 }) }
  const stop = async (send: boolean) => {
    const r = end()
    if (!r) return
    set(s => ({ ...s, on: false, finishing: true, level: 0 }))
    try {
      const { text } = await hear<{ text: string }>(r.pieces, 'final')
      if (text) latest.current.done(text, send)
    } catch (e) { latest.current.fail((e as Error).message) }
    set({ on: false, finishing: false, text: '', level: 0 })
  }
  const start = async (handsFree = false) => {
    if (rec.current) return
    stopSpeaking()
    const r: Take = { pieces: [], over: false }
    rec.current = r
    set({ on: true, finishing: false, text: '', level: 0 })
    let length = 0, quiet = 0, spoke = false, asked = 0, waiting = false
    try {
      const close = await capture(p => {
        if (r.over) return
        r.pieces.push(p.samples); length += p.samples.length
        quiet = p.talking ? 0 : quiet + p.samples.length
        spoke ||= p.talking
        set(s => ({ ...s, level: p.level }))
        if (length > RATE * 115) return void stop(handsFree)
        if (handsFree && spoke && quiet > RATE * 1.6) return void stop(true)
        if (handsFree && !spoke && length > RATE * 6) return cancel()
        // The words so far, as often as the server can keep up.
        if (!waiting && spoke && length - asked > RATE * 1.2) {
          waiting = true; asked = length
          hear<{ text: string | null }>(r.pieces.slice(), 'quick').then(x => { if (!r.over && x.text !== null) set(s => ({ ...s, text: x.text! })) }, () => {}).finally(() => { waiting = false })
        }
      })
      if (r.over) close(); else r.close = close
    } catch (e) { cancel(); latest.current.fail((e as Error).message) }
  }
  useEffect(() => () => { end() }, [])
  return { ...state, start, stop, cancel }
}

// --- "Hey Zero" ---

/** While `on`, listens for a sentence that starts with "Hey Zero" and passes on the rest ("" if nothing followed). */
export function useWake(on: boolean, heard: (command: string) => void, fail: (message: string) => void) {
  const latest = useRef({ heard, fail })
  latest.current = { heard, fail }
  useEffect(() => {
    if (!on) return
    let over = false, close = () => {}, pieces: Float32Array[] = [], length = 0, quiet = 0, talking = 0, busy = false
    capture(p => {
      if (over || document.hidden) { pieces = []; length = talking = 0; return }
      pieces.push(p.samples); length += p.samples.length
      quiet = p.talking ? 0 : quiet + p.samples.length
      if (p.talking) talking += p.samples.length
      if (!talking) { while (pieces.length > 4) length -= pieces.shift()!.length; return } // keep the moment before speech
      if (quiet < RATE * 0.8 && length < RATE * 10) return
      const clip = pieces, long = talking
      pieces = []; length = talking = quiet = 0
      if (busy || long < RATE * 0.3) return
      busy = true
      hear<{ command: string | null }>(clip, 'wake').then(x => { if (!over && x.command !== null) latest.current.heard(x.command) }, () => {}).finally(() => { busy = false })
    }).then(c => { if (over) c(); else close = c }, e => latest.current.fail((e as Error).message))
    return () => { over = true; close() }
  }, [on])
}

// --- speaking ---

let speaking: string | null = null, turn = 0, out: AudioContext | null = null, playing: AudioBufferSourceNode | null = null
const watchers = new Set<() => void>()
const show = (key: string | null) => { speaking = key; watchers.forEach(f => f()) }

/** Call during a tap or key press, so the browser allows sound later. */
export function unlockSound() {
  out ??= new AudioContext()
  out.resume().catch(() => {})
}

export function stopSpeaking() {
  turn++
  try { playing?.stop() } catch { /* already finished */ }
  playing = null
  if (speaking !== null) show(null)
}

async function sound(text: string, voice?: string): Promise<AudioBuffer> {
  const r = await fetch('/api/voice/say', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice: voice ?? '' }) })
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail ?? "ZER0 couldn't speak that.")
  return out!.decodeAudioData(await r.arrayBuffer())
}

/** Reads `text` aloud. With `auto`, long or structured answers are left as text. `key` says what is being read. */
export async function speak(text: string, key: string, { auto = false, voice }: { auto?: boolean; voice?: string } = {}) {
  stopSpeaking()
  unlockSound()
  const mine = ++turn
  const { sentences } = await api<{ sentences: string[] }>('/api/voice/plan', 'POST', { text, auto })
  if (mine !== turn || !sentences.length) return
  show(key)
  try {
    let next = sound(sentences[0], voice)
    for (let i = 0; i < sentences.length; i++) {
      const audio = await next
      if (mine !== turn) return
      if (i + 1 < sentences.length) { next = sound(sentences[i + 1], voice); next.catch(() => {}) }
      await new Promise<void>(done => {
        playing = out!.createBufferSource()
        playing.buffer = audio; playing.connect(out!.destination); playing.onended = () => done(); playing.start()
      })
      if (mine !== turn) return
    }
  } finally { if (mine === turn) show(null) }
}

export const useSpeaking = () => useSyncExternalStore(f => { watchers.add(f); return () => { watchers.delete(f) } }, () => speaking)
