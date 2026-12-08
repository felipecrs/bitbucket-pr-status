import { expect, mock, test } from 'claude-code/testing'

import { parseRemote } from './bitbucket'

const PULL_REQUESTS = JSON.stringify({
  values: [
    { id: 42, title: 'Fix the cache', state: 'OPEN', links: { html: { href: 'https://bitbucket.org/ws/repo/pull-requests/42' } } },
    { id: 41, title: 'Older one', state: 'DECLINED', links: { html: { href: 'https://bitbucket.org/ws/repo/pull-requests/41' } } },
  ],
})
const DETAIL = JSON.stringify({
  id: 42,
  participants: [
    { role: 'REVIEWER', approved: true, state: 'approved' },
    { role: 'PARTICIPANT', approved: false, state: null },
  ],
})
const ok = JSON.stringify({ values: [{ state: 'SUCCESSFUL', name: 'build' }] })
const failing = JSON.stringify({ values: [{ state: 'SUCCESSFUL', name: 'build' }, { state: 'FAILED', name: 'test' }] })
const CREDENTIAL = 'protocol=https\nhost=bitbucket.org\nusername=stored\npassword=secret\n'

// Everything the band reads from `$`, answered as the engine would; `calls` records each fetch
// and `git` each `git credential fill`. `statuses` is read per fetch, so a test can change it
// between ticks of the mocked clock.
const wire = (on: any, remote: string, statuses: () => string) => {
  const calls: { url: string; auth?: string }[] = []
  const git: { stdin?: string; prompt?: string }[] = []
  const toasts: string[] = []
  const clock = mock.clock(on)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_: any, e: any) => {
    const argv = e.argv as string[]
    if (argv.includes('credential')) {
      git.push({ stdin: e.init?.stdin, prompt: e.init?.env?.GIT_TERMINAL_PROMPT })
      return { value: { exitCode: 0, stdout: CREDENTIAL, stderr: '' } }
    }
    const stdout = argv.includes('remote') ? `${remote}\n` : argv.includes('--abbrev-ref') ? 'feature\n' : 'abc123\n'
    return { value: { exitCode: 0, stdout, stderr: '' } }
  })
  on('http.fetch', (_: any, e: any) => {
    calls.push({ url: e.url, auth: e.init?.headers?.Authorization })
    const text = e.url.includes('/statuses') ? statuses() : e.url.includes('/pullrequests/42') ? DETAIL : PULL_REQUESTS
    return { value: { status: 200, ok: true, headers: {}, text } }
  })
  on('ui.toast', (_: any, e: any) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  return { calls, git, toasts, clock }
}

const begin = async ($: any) => {
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // The session.start hook starts the first refresh without waiting for it; a run of ticks settles it.
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

const mount = async ($: any, surface: 'desktop' | 'terminal' = 'desktop') =>
  (await $.ui.mount({ plugin: 'bitbucket-pr-status', component: 'AbovePrompt', surface, props: { hasSurvey: false, bodyColumns: 80 } })) as any

const all = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join('|')

test('every Bitbucket remote form parses, others do not', () => {
  expect(parseRemote('git@ssh.bitbucket.org:ws/repo.git')).toEqual({ workspace: 'ws', repo: 'repo' })
  expect(parseRemote('git@bitbucket.org:ws/repo.git')).toEqual({ workspace: 'ws', repo: 'repo' })
  expect(parseRemote('ssh://git@ssh.bitbucket.org/ws/repo.git')).toEqual({ workspace: 'ws', repo: 'repo' })
  expect(parseRemote('https://bitbucket.org/ws/repo.git')).toEqual({ workspace: 'ws', repo: 'repo' })
  expect(parseRemote('git@github.com:ws/repo.git')).toBeNull()
})

test('the band shows the branch pull request and its CI on every surface', async ($: any, on: any) => {
  const { calls } = wire(on, 'git@ssh.bitbucket.org:ws/repo.git', () => failing)
  await begin($)
  expect(calls.map(c => c.url)).toEqual([
    'https://api.bitbucket.org/2.0/repositories/ws/repo/pullrequests?q=source.branch.name%3D%22feature%22',
    'https://api.bitbucket.org/2.0/repositories/ws/repo/pullrequests/42',
    'https://api.bitbucket.org/2.0/repositories/ws/repo/commit/abc123/statuses',
  ])
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await mount($, surface)
    const text = await all(ui)
    expect(text).toContain('#42')
    expect(text).toContain('Fix the cache')
    expect(text).toContain('1 approved')
    expect(text).toContain('CI 1 failed')
    await ui.unmount()
  }
})

test('the configured username and token become a Basic auth header', { options: { bitbucket_username: 'user', bitbucket_token: 'token' } }, async ($: any, on: any) => {
  const { calls, git } = wire(on, 'git@bitbucket.org:ws/repo.git', () => ok)
  await begin($)
  expect(calls.map(c => c.auth)).toEqual(['Basic dXNlcjp0b2tlbg==', 'Basic dXNlcjp0b2tlbg==', 'Basic dXNlcjp0b2tlbg=='])
  expect(git).toEqual([])
})

test('a stored git credential authorizes the API when no options are set', async ($: any, on: any) => {
  const { calls, git } = wire(on, 'git@bitbucket.org:ws/repo.git', () => ok)
  await begin($)
  expect(git).toEqual([{ stdin: 'protocol=https\nhost=bitbucket.org\n\n', prompt: '0' }])
  expect(calls.map(c => c.auth)).toEqual(['Bearer secret', 'Bearer secret', 'Bearer secret'])
})

test('a non-Bitbucket checkout fetches nothing and draws no row', async ($: any, on: any) => {
  const { calls } = wire(on, 'git@github.com:ws/repo.git', () => ok)
  await begin($)
  expect(calls).toEqual([])
  const ui = await mount($)
  expect(await all(ui)).toBe('')
  await ui.unmount()
})

test('a build that turns failed toasts once', async ($: any, on: any) => {
  let statuses = ok
  const { toasts, clock } = wire(on, 'git@bitbucket.org:ws/repo.git', () => statuses)
  await begin($)
  expect(toasts).toEqual([])
  statuses = failing
  await clock.advance(60_000)
  for (let i = 0; i < 20; i++) await Promise.resolve()
  expect(toasts).toEqual(['CI failed on #42: test'])
})