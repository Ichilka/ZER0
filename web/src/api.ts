export type Group = { id: string; name: string; color: string; count: number }
export type NoteRow = { path: string; title: string; group: string; links: number; local: boolean; updated: number }
export type Activity = { date: string; time: string; text: string }
export type Brain = { vault: string; revision: string; groups: Group[]; notes: NoteRow[]; links: [number, number][]; activity: Activity[] }
export type Note = { path: string; text: string; version: string; filedBy: string; updated: number; local: boolean; localByRule: boolean }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function api<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  } catch {
    throw new ApiError(0, "Can't reach ZER0. Check that it's running.")
  }
  const data = await r.json().catch(() => null)
  if (r.status === 401) window.dispatchEvent(new Event('zer0-signed-out'))
  if (!r.ok) throw new ApiError(r.status, typeof data?.detail === 'string' ? data.detail : `Something went wrong (${r.status}).`)
  return data as T
}
