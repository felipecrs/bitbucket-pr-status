export type PrCi = { failed: string[]; running: number; ok: number }

export type PrState = {
  id: number
  title: string
  url: string
  approvals: number
  changesRequested: number
  ci: PrCi
}

declare module 'claude-code' {
  interface PluginState {
    'bitbucket-pr-status': { pr: PrState | null }
  }
}