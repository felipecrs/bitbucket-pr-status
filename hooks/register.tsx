import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import { authHeader, parseCredential, parseRemote, summarize, type BuildStatus, type Participant, type PrSummary } from './bitbucket'

import type { PrState } from '../types'

const pr = atom({ plugin: 'bitbucket-pr-status', key: 'pr' } as const, null)
let authWarned = false

const api = async ($: EngineInterface, path: string, auth?: string) => {
  const res = await $.http.fetch(`https://api.bitbucket.org/2.0${path}`, { timeoutMs: 5000, ...(auth ? { headers: { Authorization: auth } } : {}) }).catch(() => undefined)
  if (!res) return null
  if (res.status === 401 && !authWarned) {
    authWarned = true
    $.ui.toast('bitbucket-pr-status: the Bitbucket API answered 401; set the bitbucket_username and bitbucket_token plugin options, or store a working credential for bitbucket.org in the git credential helper')
  }
  return res.ok ? (JSON.parse(res.text) as unknown) : null
}

// The plugin options win; without them the git credential store (osxkeychain, manager, ...)
// is asked for the HTTPS credential of bitbucket.org, so a stored one needs no options at all.
// A credential helper may store an OAuth token (Git Credential Manager does), which the API
// answers as Bearer only; an app password goes through the options instead.
const resolveAuth = async ($: EngineInterface, cwd: string, options: PluginOptions) => {
  const configured = authHeader(options)
  if (configured) return configured
  const ran = await $.process.run(['git', 'credential', 'fill'], {
    cwd,
    stdin: 'protocol=https\nhost=bitbucket.org\n\n',
    // Prompts are off: with nothing stored the call fails instead of asking the person.
    env: { GIT_TERMINAL_PROMPT: '0' },
    timeoutMs: 5000,
  }).catch(() => undefined)
  const cred = ran && ran.exitCode === 0 ? parseCredential(ran.stdout) : null
  return cred ? `Bearer ${cred.password}` : undefined
}

const refresh = async ($: EngineInterface, cwd: string, options: PluginOptions) => {
  let next: PrState | null = null
  const ran = await $.process.run(['git', 'remote', 'get-url', 'origin'], { cwd }).catch(() => undefined)
  const where = ran && ran.exitCode === 0 ? parseRemote(ran.stdout.trim()) : null
  if (where) {
    const branch = await $.process.run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], { cwd }).catch(() => undefined)
    const name = branch && branch.exitCode === 0 ? branch.stdout.trim() : ''
    if (name !== '' && name !== 'HEAD') {
      const auth = await resolveAuth($, cwd, options)
      const list = (await api($, `/repositories/${where.workspace}/${where.repo}/pullrequests?q=${encodeURIComponent(`source.branch.name="${name}"`)}`, auth)) as { values?: PrSummary[] } | null
      // The q filter ignores the state parameter, so the newest OPEN pull request is picked here.
      const open = ((list?.values ?? []).filter(p => p.state === 'OPEN').sort((a, b) => b.id - a.id))[0]
      if (open) {
        // Participants only come with the single pull request, not from the collection.
        const detail = (await api($, `/repositories/${where.workspace}/${where.repo}/pullrequests/${open.id}`, auth)) as { participants?: Participant[] } | null
        const head = await $.process.run(['git', 'rev-parse', 'HEAD'], { cwd }).catch(() => undefined)
        const statuses = head && head.exitCode === 0 ? ((await api($, `/repositories/${where.workspace}/${where.repo}/commit/${head.stdout.trim()}/statuses`, auth)) as { values?: BuildStatus[] } | null) : null
        next = {
          id: open.id,
          title: open.title,
          url: open.links.html.href,
          approvals: (detail?.participants ?? []).filter(p => p.role === 'REVIEWER' && p.approved).length,
          changesRequested: (detail?.participants ?? []).filter(p => p.state === 'changes_requested').length,
          ci: summarize(statuses?.values ?? []),
        }
      }
    }
  }
  const prev = await read($, pr)
  await update($, pr, () => next)
  // A build that turned failed while this pull request was already shown is worth a nudge.
  if (next && prev && prev.id === next.id && next.ci.failed.length > 0 && prev.ci.failed.length === 0) {
    $.ui.toast(`CI failed on #${next.id}: ${next.ci.failed[0]}`)
  }
}

export const register: Register = (on, options) => {
  let cwd = '.'

  on('session.start', async ($, e, next) => {
    // A timer outlives its hook and must not read the session's directory per tick.
    cwd = await $.session.cwd()
    // The first refresh is awaited: the host rule allows a plugin's http.fetch only inside a
    // hook or timer dispatch, so one started detached here would be refused.
    await refresh($, cwd, options)
    $.clock.every(60_000, () => void refresh($, cwd, options))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, pr)
    if (!s || e.props.hasSurvey) return next(e)
    // Other modules share this slot: draw theirs below ours instead of replacing it.
    const below = await next(e).catch(() => undefined)
    const { Box, Text, Button } = $.ui.resolve(e)
    const width = e.surface === 'terminal' ? e.props.bodyColumns : undefined
    const ciText = s.ci.failed.length > 0 ? `CI ${s.ci.failed.length} failed` : s.ci.running > 0 ? `CI ${s.ci.running} running` : `CI ${s.ci.ok} ok`
    const ciColor = s.ci.failed.length > 0 ? ('error' as const) : s.ci.running > 0 ? undefined : ('success' as const)

    const view = (
      <Box flexDirection="row" alignItems="center" gap={1} width={width}>
        <Text bold>{`#${s.id}`}</Text>
        <Box flexGrow={1}>
          <Text wrap="truncate-end">{s.title}</Text>
        </Box>
        <Text dimColor>{`${s.approvals} approved`}</Text>
        {s.changesRequested > 0 && <Text color="error">{`${s.changesRequested} changes requested`}</Text>}
        <Text {...(ciColor === undefined ? {} : { color: ciColor })}>{ciText}</Text>
        <Button key="refresh" plain label="Refresh" onPress={() => void refresh($, cwd, options)} />
      </Box>
    )
    return below ? (
      <Box flexDirection="column">
        {view}
        {below}
      </Box>
    ) : view
  }).catch(($, e, next) => next(e))
}