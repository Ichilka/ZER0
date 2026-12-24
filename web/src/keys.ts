export const KEY_LIST = [
  ['palette', 'Search and commands', 'Find a note'], ['talk', 'Push to talk', 'Hold to dictate, release to stop'],
  ['newchat', 'New chat', 'Start fresh; the vault stays attached'], ['view', 'Graph / list', 'Switch the brain view'],
  ['chat', 'Conversation', 'Open or close the conversation panel'], ['layout', 'Edit layout', 'Move and remove panel sections'],
  ['ingest', 'Ingest this', 'Tell the Scribe to file the current chat'], ['stop', 'Stop', 'Stop whatever is running'], ['settings', 'Settings', 'Open this page'],
] as const
export const KEYS: Record<string, string> = { palette: 'Ctrl+K', talk: 'Ctrl+Shift+Space', newchat: 'Alt+N', view: 'Ctrl+G', chat: 'Ctrl+J', layout: 'Ctrl+L', ingest: 'Ctrl+Shift+I', stop: 'Esc', settings: 'Ctrl+,' }
/** Browsers never hand these to a page. */
export const TAKEN = ['Ctrl+N', 'Ctrl+T', 'Ctrl+W', 'Ctrl+Shift+N', 'Ctrl+Shift+T', 'Ctrl+Shift+W', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Alt+F4']

/** "Ctrl+Shift+I" for a key press, or null while only Ctrl, Shift or Alt is down. The Mac's Cmd counts as Ctrl. */
export function combo(e: KeyboardEvent | React.KeyboardEvent): string | null {
  let k = e.key
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead'].includes(k) && !(k === 'Dead' && e.altKey)) return null
  if (e.altKey && /^Key[A-Z]$/.test(e.code)) k = e.code[3] // Alt changes the letter on some keyboards
  k = k === ' ' ? 'Space' : k === 'Escape' ? 'Esc' : k.length === 1 ? k.toUpperCase() : k
  return [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', k].filter(Boolean).join('+')
}
