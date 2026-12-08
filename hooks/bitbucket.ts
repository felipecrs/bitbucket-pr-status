import type { PrCi, PrState } from '../types'

// Bitbucket Cloud is moving SSH checkouts to ssh.bitbucket.org, while HTTPS and the API stay
// on their hosts, so any bitbucket.org host matches: bitbucket.org[:/] covers every remote form.
export const parseRemote = (url: string): { workspace: string; repo: string } | null => {
  const m = url.match(/bitbucket\.org[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/)
  return m && m[1] !== undefined && m[2] !== undefined ? { workspace: m[1], repo: m[2] } : null
}

export type PrSummary = { id: number; title: string; state: string; links: { html: { href: string } } }
export type Participant = { role: string; approved: boolean; state: string | null }
export type BuildStatus = { state: string; name?: string }

// The module has no Node: base64 by hand, for the app-password Basic auth header.
const b64 = (s: string) => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let out = ''
  for (let i = 0; i < s.length; i += 3) {
    const b0 = s.charCodeAt(i)
    const b1 = i + 1 < s.length ? s.charCodeAt(i + 1) : 0
    const b2 = i + 2 < s.length ? s.charCodeAt(i + 2) : 0
    out += A.charAt(b0 >> 2) + A.charAt(((b0 & 3) << 4) | (b1 >> 4))
    out += (i + 1 < s.length ? A.charAt(((b1 & 15) << 2) | (b2 >> 6)) : '=') + (i + 2 < s.length ? A.charAt(b2 & 63) : '=')
  }
  return out
}

// `git credential fill` answers with key=value lines; both keys must be there for a usable credential.
export const parseCredential = (out: string): { username: string; password: string } | null => {
  const user = /^username=(.*)$/m.exec(out)?.[1]
  const pass = /^password=(.*)$/m.exec(out)?.[1]
  return user !== undefined && pass !== undefined ? { username: user, password: pass } : null
}

export const authHeader = (options: Readonly<Record<string, unknown>>) => {
  const token = options.bitbucket_token
  if (typeof token !== 'string' || token === '') return undefined
  const username = options.bitbucket_username
  return typeof username === 'string' && username !== '' ? `Basic ${b64(`${username}:${token}`)}` : `Bearer ${token}`
}

export const summarize = (values: BuildStatus[]): PrCi => ({
  failed: values.filter(s => s.state === 'FAILED').map(s => s.name ?? 'build'),
  running: values.filter(s => s.state === 'INPROGRESS').length,
  ok: values.filter(s => s.state === 'SUCCESSFUL').length,
})