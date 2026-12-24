/** The size of the whole interface on this device. */
export const SIZES = [[0.9, 'Smaller'], [1, 'Default'], [1.15, 'Larger'], [1.3, 'Largest']] as const

export const scale = () => { const n = Number(localStorage.getItem('zer0.scale')); return SIZES.some(s => s[0] === n) ? n : 1 }

export function applyScale(size = scale()) {
  localStorage.setItem('zer0.scale', String(size))
  document.documentElement.style.setProperty('--ui', String(size))
  document.documentElement.style.zoom = String(size)
}
