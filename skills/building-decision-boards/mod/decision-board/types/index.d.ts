// decision-board mod가 $.state에 두는 값의 계약
export type Row = { id: string; title: string; state: string; live: boolean; lastActivityAt: string; note: string; cwd: string; waits: string }
export type Option = { key: string; label?: string; title: string; points?: string[]; tradeoff?: string; mine?: boolean }
export type Item = {
  id: string; project: string; issue: string; short: string; title: string
  context: string[]; options: Option[]; mineText: string
  owner: string; targetSession: string; targetTitle: string; createdAt: string
  links: { label: string; url: string }[]
}
export type Dec = {
  choice?: string; note?: string; savedAt?: string; submittedAt?: string
  routedAt?: string; routeFailedAt?: string; routeError?: string; version: number
}
export type Project = { key: string; name: string; prefix: string; order: number; paths: string[]; issueUrl: string }
export type BoardData = {
  sessions: Row[]; items: Item[]; decs: Record<string, Dec>; projects: Project[]
  done: Record<string, { at: string; text: string }[]>
  at: string; error: string
}
export type BoardView = {
  mode: 'board' | 'item' | 'summary'; id: string
  pick: Record<string, string>; memo: Record<string, string>; msg: string
}

declare module 'claude-code' {
  interface PluginState {
    'decision-board': { data: Shaped<BoardData>; view: Shaped<BoardView> }
  }
}
