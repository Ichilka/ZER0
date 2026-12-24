/** Bars that follow the microphone, or move on their own while ZER0 talks (no `level`). */
export default function Wave({ level, bars = 8 }: { level?: number; bars?: number }) {
  return <span className={'wave' + (level === undefined ? ' own' : '')} aria-hidden="true">
    {Array.from({ length: bars }, (_, i) => <span key={i} style={level === undefined ? { animationDelay: (i * 0.09).toFixed(2) + 's' } : { transform: `scaleY(${0.2 + Math.min(1, level * (0.5 + ((i * 5) % 8) / 8))})` }} />)}
  </span>
}
