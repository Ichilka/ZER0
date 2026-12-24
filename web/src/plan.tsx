/* A second way to connect Claude can be added here. This copy connects with an API key only. */
type Status = { signedIn: boolean; plan?: string; server?: boolean; ctid?: string }

export const PLAN = null as null | { about: string; setup: string; spending: string; lives: string }

export function PlanSignIn(_: { status: Status; check: () => Promise<void> }) { return null }
