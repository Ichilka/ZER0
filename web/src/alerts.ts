import type { Settings } from './hub'

export function quietNow(quiet: string) {
  const [from, to] = quiet.split('-').map(Number), h = new Date().getHours()
  return !!quiet && (h >= from || h < to)
}
/** May this kind of alert pop up now? */
export const pops = (s: Settings, kind: keyof Settings['alerts']) => s.alerts.pop && s.alerts[kind] && !quietNow(s.quiet)

export function chime() {
  try {
    const c = new AudioContext()
    ;[660, 880].forEach((f, i) => {
      const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * 0.13
      o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.4)
    })
    setTimeout(() => c.close(), 900)
  } catch { /* no sound on this device */ }
}
/** Sound, and a system notification when ZER0 isn't on screen. */
export function ping(s: Settings, kind: keyof Settings['alerts'], title: string, body: string) {
  if (!s.alerts[kind] || quietNow(s.quiet)) return
  if (s.alerts.sound) chime()
  if (s.alerts.pop && document.hidden && !localStorage.getItem('zer0.push') && 'Notification' in window && Notification.permission === 'granted') {
    try { const n = new Notification(title, { body, tag: 'zer0-' + kind }); n.onclick = () => { window.focus(); n.close() } } catch { /* some phones refuse */ }
  }
}
