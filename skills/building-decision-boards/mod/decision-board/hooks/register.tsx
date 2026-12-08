import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { BoardData, BoardView, Dec, Item, Project, Row } from '../types'

// 통합 결정 대기함 보조 프로그램(총괄 조율 세션에 둔다).
// - 패널(/board): 왼쪽은 프로젝트별 이슈 칸반(앱 세션 상태 기준), 오른쪽은 모든 결정. 결정을 누르면 패널 안에서 고르고 저장한다.
// - 전달: "완료하고 보내기"가 남긴 submittedAt을 보고, 결정을 맡은 이슈 세션(items.session → 없으면 owner, 곧 총괄 세션)에
//   building-decision-boards "반영하기"와 같은 원문으로 보낸다. 선점은 decisions의 routedAt을 if_version으로 건다.
// - 실시간 상태: 앱 세션 목록을 live/sessions에 쓴다. 휴대폰용 Artifact 페이지가 이것을 읽는다.
// - 여러 세션에 떠도 $.store 잠금(심장 박동)으로 한 세션만 전달·기록한다. 패널은 어느 세션에서나 그린다.
// 대기함 주소는 공개 저장소에 넣지 않는다: 스킬의 local/board.json {"url": ...}에서 읽는다.

const PANE = 'board'
const TICK_MS = 30_000
const LIVE_EVERY = 2          // 틱 2번(1분)마다 세션 상태 기록
const LEASE_MS = 120_000      // 심장 박동이 이보다 오래되면 다른 세션이 넘겨받는다
const WIDE = 150              // 이 칸 수 이상이면 칸반과 결정을 나란히

const EMPTY: BoardData = { sessions: [], items: [], decs: {}, projects: [], done: {}, at: '', error: '' }
const dataAtom = atom({ plugin: 'decision-board', key: 'data' } as const, EMPTY, { shape: 'data-2' })
const viewAtom = atom({ plugin: 'decision-board', key: 'view' } as const,
  { mode: 'board', id: '', pick: {}, memo: {}, msg: '' } as BoardView, { shape: 'view-1' })

type Doc = { id: string; data: Record<string, any>; version: number }

function textOf(r: any): string {
  if (!r) return ''
  if (typeof r.text === 'string') return r.text
  const c = r.content || r.result
  if (Array.isArray(c)) return c.map((b: any) => (b && typeof b.text === 'string' ? b.text : '')).join('')
  return ''
}
function isFail(r: any): boolean {
  return !r || 'deny' in r && !!r.deny || r.isError === true
}
function str(v: unknown): string { return typeof v === 'string' ? v : '' }
function ago(iso: string, now: number): string {
  const t = Date.parse(iso); if (!t) return ''
  const m = Math.round((now - t) / 60000)
  if (m < 1) return '방금'
  if (m < 60) return m + '분 전'
  if (m < 60 * 24) return Math.round(m / 60) + '시간 전'
  return Math.round(m / 1440) + '일 전'
}

// 결정 하나의 단계: wait(안 고름) · saved(고름) · sent(보냄) · failed(전달 실패) · routed(전달됨)
type Phase = 'wait' | 'saved' | 'sent' | 'failed' | 'routed'
function phaseOf(d: Dec | undefined): Phase {
  if (!d || !d.choice) return 'wait'
  const sv = d.savedAt || ''
  if (d.routedAt && d.routedAt >= sv) return 'routed'
  if (d.submittedAt && d.submittedAt >= sv) return d.routeFailedAt && d.routeFailedAt >= d.submittedAt ? 'failed' : 'sent'
  return 'saved'
}
const PHASE_TEXT: Record<Phase, string> = { wait: '대기', saved: '고름', sent: '보냄', failed: '전달 실패', routed: '전달됨' }
const PHASE_COLOR: Record<Phase, string> = { wait: 'inactive', saved: 'success', sent: 'suggestion', failed: 'warning', routed: 'inactive' }

// 칸반 단계(앱 세션 상태 기준)
type Stage = 'ask' | 'hub' | 'work' | 'done' | 'rest'
const STAGES: { key: Stage; title: string; color: string }[] = [
  { key: 'ask', title: '내 답 필요', color: 'error' },
  { key: 'hub', title: '총괄 차례', color: 'warning' },
  { key: 'work', title: '작업 중', color: 'suggestion' },
  { key: 'done', title: '끝남·확인 전', color: 'success' },
  { key: 'rest', title: '쉬는 중', color: 'inactive' },
]
function openItemsFor(row: Row, d: BoardData): Item[] {
  return d.items.filter(it => {
    const p = phaseOf(d.decs[it.id])
    if (p !== 'wait' && p !== 'saved' && p !== 'failed') return false
    return it.targetSession === row.id || (!it.targetSession && (it.targetTitle || it.owner) === row.title)
  })
}
function stageOf(row: Row, d: BoardData): Stage {
  if (row.state === 'needs_input' || row.state === 'failed' || row.waits === 'user' || openItemsFor(row, d).length) return 'ask'
  if (row.waits === 'coordinator' || row.waits === 'hub') return 'hub'
  if (row.state === 'working') return 'work'
  if (row.state === 'unread') return 'done'
  return 'rest'
}
// 프로젝트 소속: ① 제목의 이슈 키 접두어 ② 작업 폴더가 projects/<키>.paths 중 하나로 시작 ③ OPS
function projectOf(row: Row, projects: Project[]): string {
  const m = /^([A-Z][A-Z0-9]+)-\d+/.exec(row.title)
  if (m) {
    const p = projects.find(x => (x.prefix || x.key) === m[1])
    if (p) return p.key
  }
  if (row.cwd) {
    const p = projects.find(x => x.paths.some(q => q && (row.cwd === q || row.cwd.startsWith(q.replace(/\/$/, '') + '/'))))
    if (p) return p.key
  }
  const other = projects.find(x => x.key === 'OPS')
  return other ? other.key : '기타'
}

// session.start에서 만든 기능 묶음($는 담을 수 없어 쓰는 기능만 함수로 감싼다)
type Api = {
  root: string
  fsRead: (p: string) => Promise<string>
  tool: (a: any) => Promise<any>
  mcp: (server: string, tool: string, args: any) => Promise<any>
  storeGet: (k: string, o?: any) => Promise<any>
  storeSet: (k: string, v: any, o?: any) => Promise<any>
  id: () => Promise<string>
  send: (a: any) => Promise<any>
  submit: (text: string) => Promise<any>
  toast: (t: string) => void
  getData: () => Promise<BoardData>
  setData: (f: (d: BoardData) => BoardData) => Promise<unknown>
  getView: () => Promise<BoardView>
  setView: (f: (v: BoardView) => BoardView) => Promise<unknown>
}
let S: Api = null as any
let url = ''
let me = ''

async function boardUrl(): Promise<string> {
  if (url) return url
  const root = S.root
  const cands = [
    `${root}/../../local/board.json`,
    `${root}/../../../skills/building-decision-boards/local/board.json`,
  ]
  for (const p of cands) {
    try { const j = JSON.parse(await S.fsRead(p)); if (typeof j.url === 'string' && j.url.startsWith('https://')) { url = j.url; return url } } catch {}
  }
  return ''
}
async function db(args: Record<string, unknown>): Promise<any> {
  return S.tool({ tool: 'ArtifactData', url: await boardUrl(), ...args } as any)
}
async function list(collection: string): Promise<Doc[]> {
  const r: any = await db({ action: 'list', collection, query: { limit: 1000 } })
  if (isFail(r)) throw new Error('list ' + collection + ' 실패: ' + (r?.deny || textOf(r)).slice(0, 200))
  const docs = r?.result?.db_read?.docs
  if (Array.isArray(docs)) {
    // 목록 결과의 data가 비어 오는 경우가 있어, 본문(text)의 JSON 줄로 채운다
    const byText: Record<string, any> = {}
    for (const line of textOf(r).split('\n')) {
      if (!line.startsWith('{')) continue
      try { const j = JSON.parse(line); if (j && j.id) byText[j.id] = j } catch {}
    }
    return docs.map((d: any) => ({ id: d.id, version: d.version, data: (d.data && Object.keys(d.data).length ? d.data : byText[d.id]?.data) || {} }))
  }
  return []
}
async function sessionsRaw(): Promise<any[]> {
  const r: any = await S.mcp('ccd_session_mgmt', 'list_sessions', { limit: 100 })
  const t = textOf(r)
  // 본문은 JSON 배열 뒤에 안내 글이 붙어 올 수 있다: 맨 앞 '['부터 줄 머리의 ']'까지만 읽는다
  const a = t.indexOf('[')
  const m = a >= 0 ? t.slice(a).match(/^\]/m) : null
  if (a >= 0 && m && m.index !== undefined) {
    try { const j = JSON.parse(t.slice(a, a + m.index + 1)); if (Array.isArray(j)) return j } catch {}
  }
  await S.storeSet('lastSessionsRaw', { at: new Date().toISOString(), head: t.slice(0, 300) })
  return []
}
async function lead(): Promise<boolean> {
  const held: any = await S.storeGet('leader', { isVersioned: true })
  const v = held?.value
  const now = Date.now()
  if (v && v.host !== me && now - (v.beatAt || 0) < LEASE_MS) return false
  const r: any = await S.storeSet('leader', { host: me, beatAt: now }, { ifVersion: held?.version ?? 0 })
  return !!r?.isSet
}
// 이슈 키(PROJ-123) → 그 프로젝트 issueUrl 링크. Markdown 글에는 [키](주소)로 바꿔 넣는다
function issueHref(key: string, projects: Project[]): string {
  const m = /^([A-Z][A-Z0-9]*)-\d+$/.exec(key)
  const p = m ? projects.find(x => (x.prefix || x.key) === m[1] && !!x.issueUrl) : undefined
  return p ? p.issueUrl + key : ''
}
function mdLinks(s: string, projects: Project[]): string {
  return s.replace(/\b[A-Z][A-Z0-9]*-\d+\b/g, k => { const u = issueHref(k, projects); return u ? `[${k}](${u})` : k })
}
function optText(item: any, key: string): string {
  if (key === 'other') return '다른 의견'
  const o = (Array.isArray(item.options) ? item.options : []).find((x: any) => x && x.key === key)
  return o ? `${o.label ? o.label + ': ' : ''}${o.title}` : key
}
function toItem(doc: Doc): Item | null {
  const x = doc.data
  if (!str(x.title) || !Array.isArray(x.options) || !x.options.length) return null
  return {
    id: doc.id, project: str(x.project), issue: str(x.issue), short: str(x.short) || str(x.title), title: str(x.title),
    context: Array.isArray(x.context) ? x.context.filter((c: unknown) => typeof c === 'string') : [],
    options: x.options.filter((o: any) => o && typeof o.key === 'string').map((o: any) => ({
      key: o.key, label: str(o.label), title: str(o.title) || o.key,
      points: Array.isArray(o.points) ? o.points.filter((p: unknown) => typeof p === 'string') : [],
      tradeoff: str(o.tradeoff), mine: !!o.mine,
    })),
    mineText: str(x.mineText), owner: str(x.owner), targetSession: str(x.session) || str(x.targetSession), targetTitle: str(x.targetTitle),
    createdAt: str(x.createdAt),
    links: (Array.isArray(x.links) ? x.links : []).filter((l: any) => l && typeof l.label === 'string' && typeof l.url === 'string' && l.url.startsWith('https://')).map((l: any) => ({ label: l.label, url: l.url })),
  }
}

// 저장소와 앱 세션 목록을 읽어 패널 상태를 새로 만든다
async function refresh(all?: any[]): Promise<BoardData> {
  const [items, decs, projs, stats] = await Promise.all([list('items'), list('decisions'), list('projects'), list('status').catch(() => [] as Doc[])])
  const raw = all ?? await sessionsRaw()
  // status/<키>: 총괄 세션이 쓰는 사람 말(note)·차례(waitsFor)·최근 끝낸 일(recentDone). 상태(state)는 앱 세션 목록이 기준
  const notes: Record<string, string> = {}
  const waits: Record<string, string> = {}
  const done: Record<string, { at: string; text: string }[]> = {}
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString()
  for (const s of stats) {
    for (const r of (Array.isArray(s.data.sessions) ? s.data.sessions : [])) {
      if (!r || !r.id) continue
      if (r.note) notes[r.id] = String(r.note)
      if (r.waitsFor) waits[r.id] = String(r.waitsFor)
    }
    done[s.id] = (Array.isArray(s.data.recentDone) ? s.data.recentDone : [])
      .filter((x: any) => x && typeof x.text === 'string' && str(x.at) >= weekAgo)
      .map((x: any) => ({ at: str(x.at), text: x.text }))
      .sort((a: any, b: any) => (a.at < b.at ? 1 : -1))
  }
  const data: BoardData = {
    sessions: raw.filter(x => x && !x.isArchived && typeof x.sessionId === 'string').map(x => ({
      id: x.sessionId, title: str(x.title), state: str(x.state), live: x.live !== false,
      lastActivityAt: str(x.lastActivityAt), note: notes[x.sessionId] || '', cwd: str(x.cwd), waits: waits[x.sessionId] || '',
    })),
    items: items.map(toItem).filter((x): x is Item => !!x),
    decs: Object.fromEntries(decs.map(d => [d.id, { ...(d.data as any), version: d.version }])),
    projects: projs.map(p => ({ key: p.id, name: str(p.data.name) || p.id, prefix: str(p.data.prefix) || p.id, order: Number(p.data.order) || 99, paths: Array.isArray(p.data.paths) ? p.data.paths.filter((q: unknown) => typeof q === 'string') : [], issueUrl: str(p.data.issueUrl).startsWith('https://') ? str(p.data.issueUrl) : '' }))
      .sort((a, b) => a.order - b.order),
    done,
    at: new Date().toISOString(), error: '',
  }
  await S.setData(() => data)
  return data
}

async function route(d: BoardData, all: any[]) {
  const itemById: Record<string, Item> = {}
  for (const it of d.items) itemById[it.id] = it
  for (const [id, s] of Object.entries(d.decs)) {
    const it = itemById[id]
    if (!it || !s.choice || !s.submittedAt || !s.savedAt) continue
    if (s.submittedAt < s.savedAt) continue
    if (s.routedAt && s.routedAt >= s.savedAt) continue
    // 한 번 실패한 보내기는 다시 "완료하고 보내기"를 누를 때까지 재시도하지 않는다
    if (s.routeFailedAt && s.routeFailedAt >= s.submittedAt) continue
    const live = all.filter(x => x && !x.isArchived)
    const target = (it.targetSession && live.find(x => x.sessionId === it.targetSession))
      || live.find(x => x.title === (it.targetTitle || it.owner))
    const to = target ? String(target.title) : (it.targetTitle || it.owner)
    const now = new Date().toISOString()
    const claim: any = await db({ action: 'update', collection: 'decisions', doc_id: id, data: { routedAt: now, routedTo: to, routedBy: 'decision-board', routeError: { __delete__: true }, routeFailedAt: { __delete__: true } }, if_version: s.version })
    if (isFail(claim)) continue
    const text = `통합 대기함 결정 전달: [${id}] ${it.short} / 선택: ${optText(it, s.choice)} / 메모: ${s.note || '없음'}`
    let ok = false
    let why = ''
    if (target) {
      // 앱 세션 목록의 id(local_…)는 문자열 주소로 보낸다({ sessionId }는 CLI 쪽 id만 받는다)
      try { const sent: any = await S.send({ to: String(target.sessionId), text } as any); ok = sent?.isDelivered !== false; why = sent?.reason || '' } catch (err) { why = String(err) }
    } else if (!it.targetSession) {
      // 받을 이슈 세션이 없으면 총괄 세션(이 mod가 도는 세션) 몫이다. 앱 세션 목록은 자기 자신을 빼고 주므로
      // owner 이름으로는 찾을 수 없다: 이 세션 대화에 직접 넣는다
      try { await S.submit(text + (to ? ` (받을 세션: ${to})` : '')); ok = true } catch (err) { why = String(err) }
    } else why = `받을 세션 "${to}"을(를) 찾지 못함(보관됐거나 끝남)`
    if (!ok) {
      const cur: any = await db({ action: 'get', collection: 'decisions', doc_id: id })
      const ver = cur?.result?.db_read?.docs?.[0]?.version ?? cur?.result?.db_read?.version
      await db({ action: 'update', collection: 'decisions', doc_id: id, data: { routedAt: { __delete__: true }, routedTo: { __delete__: true }, routedBy: { __delete__: true }, routeError: why.slice(0, 300), routeFailedAt: new Date().toISOString() }, ...(ver ? { if_version: ver } : {}) })
      S.toast(`대기함 전달 실패: ${it.short} (${why.slice(0, 80)})`)
    }
  }
}
async function writeLive(all: any[]) {
  const rows = all.filter(x => x && !x.isArchived).map(x => ({ id: x.sessionId, title: x.title, state: x.state || '', live: x.live !== false, lastActivityAt: x.lastActivityAt || '', startedBy: x.startedBy || '', cwd: x.cwd || '' }))
  const cur = await list('live')
  const doc = cur.find(x => x.id === 'sessions')
  await db({ action: 'set', collection: 'live', doc_id: 'sessions', data: { updatedAt: new Date().toISOString(), host: me, sessions: rows }, ...(doc ? { if_version: doc.version } : {}) })
  const r = cur.find(x => x.id === 'router')
  await db({ action: 'set', collection: 'live', doc_id: 'router', data: { beatAt: new Date().toISOString(), host: me }, ...(r ? { if_version: r.version } : {}) })
}

let n = 0
let busy = false
async function tick(force = false) {
  if (busy) return
  busy = true
  try {
    if (!me) me = await S.id()
    if (!(await boardUrl())) return
    const all = await sessionsRaw()
    const d = await refresh(all)
    // 점검용 집계: 칸반 단계별 세션 수와 결정 수
    const byStage: Record<string, string[]> = {}
    for (const r of d.sessions) (byStage[stageOf(r, d) + '/' + projectOf(r, d.projects)] ||= []).push(r.title.slice(0, 30))
    await S.storeSet('lastData', { at: d.at, items: d.items.length, decs: Object.keys(d.decs).length, projects: d.projects.map(p => p.key), byStage })
    if (await lead()) {
      await route(d, all)
      if (force || n % LIVE_EVERY === 0) await writeLive(all)
      n++
    }
    await S.storeSet('lastTick', { host: me, at: new Date().toISOString() })
  } catch (err) {
    const msg = String(err).slice(0, 300)
    await S.setData(d => ({ ...d, error: msg }))
    await S.storeSet('lastError', { host: me, at: new Date().toISOString(), error: msg })
  } finally { busy = false }
}

// 패널 동작: 고르기·저장·보내기
async function saveDecision(id: string) {
  const v = await S.getView()
  const d = await S.getData()
  const it = d.items.find(x => x.id === id)
  const pick = v.pick[id] || d.decs[id]?.choice
  if (!it || !pick) { await S.setView(x => ({ ...x, msg: '선택지를 먼저 고르세요' })); return }
  const cur = d.decs[id]
  const data = { choice: pick, note: (v.memo[id] ?? cur?.note ?? '').trim(), savedAt: new Date().toISOString(), owner: it.targetTitle || it.owner, project: it.project, issue: it.issue }
  const r: any = await db({ action: cur ? 'update' : 'set', collection: 'decisions', doc_id: id, data, ...(cur ? { if_version: cur.version } : {}) })
  if (isFail(r)) { await S.setView(x => ({ ...x, msg: '저장 실패: 다른 곳에서 바뀌었을 수 있어 새로 읽었습니다. 다시 저장해 주세요' })); await refresh(); return }
  await refresh()
  const d2 = await S.getData()
  const next = d2.items.find(x => phaseOf(d2.decs[x.id]) === 'wait')
  await S.setView(x => ({ ...x, mode: next ? 'item' : 'summary', id: next ? next.id : '', msg: '저장했습니다' }))
}
async function sendAll() {
  const d = await S.getData()
  const targets = d.items.filter(it => { const p = phaseOf(d.decs[it.id]); return p === 'saved' || p === 'failed' })
  if (!targets.length) { await S.setView(x => ({ ...x, msg: '새로 보낼 결정이 없습니다' })); return }
  const now = new Date().toISOString()
  let ok = 0
  for (const it of targets) {
    const cur = d.decs[it.id]
    const r: any = await db({ action: 'update', collection: 'decisions', doc_id: it.id, data: { submittedAt: now }, if_version: cur?.version })
    if (!isFail(r)) ok++
  }
  await S.setView(x => ({ ...x, msg: `${ok}건을 보냈습니다. 맡은 세션에 바로 전달합니다` }))
  await tick(true)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const out = await next(e)
    S = {
      root: $.plugin.root,
      fsRead: p => $.fs.read(p),
      tool: a => $.tool.call(a),
      mcp: (server, tool, args) => $.mcp.call(server, tool, args),
      storeGet: (k, o) => $.store.get(k, o),
      storeSet: (k, v, o) => $.store.set(k, v, o),
      id: () => $.session.id(),
      send: a => $.session.send(a),
      submit: text => $.prompt.submit({ text }),
      toast: t => { $.ui.toast(t) },
      getData: () => read($, dataAtom),
      setData: f => update($, dataAtom, f),
      getView: () => read($, viewAtom),
      setView: f => update($, viewAtom, f),
    }
    await $.command.register({ name: 'board', description: '통합 현황: 프로젝트별 이슈 칸반과 결정 패널을 엽니다 (/board full 은 창 전체)' })
    $.clock.every(TICK_MS, () => { void tick() })
    void tick()
    // 총괄 세션에 두는 mod이므로 시작할 때 패널을 옆에 연다
    void $.ui.open({ id: PANE, title: '통합 현황' })
    return out
  })

  on('command.run', { command: 'board' }, async ($, e) => {
    const full = /full|전체/.test(e.args || '')
    const r: any = await $.ui.open({ id: PANE, title: '통합 현황', ...(full ? { placement: 'full' as const } : {}) })
    void tick()
    return { text: r?.isPlaced === false ? `패널을 열 수 없는 화면입니다(${r.reason || ''}).` : '통합 현황 패널을 열었습니다.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Markdown, Link } = $.ui.resolve(e)
    const d = await read($, dataAtom)
    const v = await read($, viewAtom)
    const cols = (e.props as any)?.bodyColumns ?? e.viewport?.columns ?? 100
    const now = Date.now()
    const setView = (f: (x: BoardView) => BoardView) => update($, viewAtom, f)

    const decided = d.items.filter(it => phaseOf(d.decs[it.id]) !== 'wait').length
    const pending = d.items.filter(it => { const p = phaseOf(d.decs[it.id]); return p === 'saved' || p === 'failed' }).length
    const rowsByStage: Record<Stage, Row[]> = { ask: [], hub: [], work: [], done: [], rest: [] }
    for (const r of d.sessions) rowsByStage[stageOf(r, d)].push(r)

    // 위 띠: 숫자와 갱신 시각
    const top = (
      <Box flexDirection="row" gap={2} flexWrap="wrap" alignItems="center">
        <Text size="heading" weight="semibold">통합 현황</Text>
        <Text color="error" weight="semibold">고를 결정 {d.items.length - decided}</Text>
        <Text color="error">내 답 필요 이슈 {rowsByStage.ask.length}</Text>
        <Text color="warning">총괄 차례 {rowsByStage.hub.length}</Text>
        <Text color="suggestion">작업 중 {rowsByStage.work.length}</Text>
        <Text color="success">확인 전 {rowsByStage.done.length}</Text>
        <Text dimColor>{d.at ? ago(d.at, now) + ' 갱신' : '읽는 중…'}</Text>
        <Button key="reload" label="새로 읽기" onPress={() => { void tick() }} />
        {d.error ? <Text color="warning" wrap="truncate">{'읽기 오류: ' + d.error}</Text> : null}
      </Box>
    )

    // 결정 목록
    const decList = (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text weight="semibold">결정</Text>
          <Text dimColor>{d.items.length}건 · 고름 {decided}</Text>
        </Box>
        {d.projects.concat(d.items.some(it => !d.projects.find(p => p.key === it.project)) ? [{ key: '', name: '기타', prefix: '', order: 99, paths: [] }] : [])
          .map(p => {
            const its = d.items.filter(it => p.key ? it.project === p.key : !d.projects.find(q => q.key === it.project))
            if (!its.length) return null
            return (
              <Box key={'dp-' + p.key} flexDirection="column">
                <Text dimColor weight="medium">{p.name} {its.length}</Text>
                {its.map(it => {
                  const ph = phaseOf(d.decs[it.id])
                  return (
                    <Button key={'d-' + it.id} plain onPress={() => setView(x => ({ ...x, mode: 'item', id: it.id, msg: '' }))}>
                      <Text color={PHASE_COLOR[ph]}>{'[' + PHASE_TEXT[ph] + '] '}</Text>{it.short}<Text dimColor>{' · ' + (it.issue || it.project)}</Text>
                    </Button>
                  )
                })}
              </Box>
            )
          })}
        {d.items.length === 0 ? <Text dimColor>기다리는 결정이 없습니다.</Text> : null}
        <Button key="go-summary" variant="primary" label={`보낼 내용 확인 (${pending})`} onPress={() => setView(x => ({ ...x, mode: 'summary', msg: '' }))} />
      </Box>
    )

    // 칸반: 줄 = 프로젝트, 칸 = 단계
    const projKeys = d.projects.map(p => p.key)
    const extra = d.sessions.some(r => !projKeys.includes(projectOf(r, d.projects))) ? ['기타'] : []
    const colW = Math.max(16, Math.floor(((cols >= WIDE ? cols - 52 : cols) - 6) / (STAGES.length + 1)))
    const card = (r: Row) => {
      const its = openItemsFor(r, d)
      return (
        <Button key={'s-' + r.id} plain onPress={() => { void $.mcp.call('ccd_window', 'open_session_in', { session_id: r.id, target: 'split' }) }}>
          <Text dimColor={!r.live}>{r.title}</Text>
          <Text dimColor>{' · ' + ago(r.lastActivityAt, now) + (its.length ? ' · 결정 ' + its.length + '건' : '') + (r.state === 'failed' ? ' · 오류' : '')}</Text>
          {r.note ? <Text dimColor>{' — ' + r.note}</Text> : null}
        </Button>
      )
    }
    const kanban = (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1}>
          {STAGES.map(st => (
            <Box key={'h-' + st.key} width={colW}><Text color={st.color} weight="semibold">{st.title} {rowsByStage[st.key].length}</Text></Box>
          ))}
          <Box key="h-recent" width={colW}><Text weight="semibold">최근 끝낸 일 (7일)</Text></Box>
        </Box>
        {d.projects.map(p => ({ key: p.key, name: p.name })).concat(extra.map(k => ({ key: k, name: '기타' }))).map(p => {
          const rows = d.sessions.filter(r => projectOf(r, d.projects) === p.key)
          const recent = d.done[p.key] || []
          if (!rows.length && !recent.length) return null
          return (
            <Box key={'p-' + p.key} flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
              <Text weight="semibold">{p.name} <Text dimColor>{rows.length}개 세션</Text></Text>
              <Box flexDirection="row" gap={1}>
                {STAGES.map(st => {
                  const cell = rows.filter(r => stageOf(r, d) === st.key)
                  const shown = st.key === 'rest' ? cell.slice(0, 6) : cell
                  return (
                    <Box key={'c-' + p.key + st.key} width={colW} flexDirection="column">
                      {shown.map(card)}
                      {cell.length > shown.length ? <Text dimColor>{'+' + (cell.length - shown.length) + '개 더'}</Text> : null}
                    </Box>
                  )
                })}
                <Box key={'c-' + p.key + 'recent'} width={colW} flexDirection="column">
                  {recent.slice(0, 5).map((x, i) => <Text key={'r-' + p.key + i} dimColor>{ago(x.at, now) + ' · ' + x.text}</Text>)}
                  {recent.length > 5 ? <Text dimColor>{'+' + (recent.length - 5) + '건 더'}</Text> : null}
                </Box>
              </Box>
            </Box>
          )
        })}
        {d.sessions.length === 0 ? <Text dimColor>세션 목록을 읽는 중입니다.</Text> : null}
      </Box>
    )

    // 결정 상세
    const detail = () => {
      const idx = d.items.findIndex(x => x.id === v.id)
      const it = d.items[idx]
      if (!it) return <Text dimColor>그 결정은 이제 없습니다.</Text>
      const cur = d.decs[it.id]
      const pick = v.pick[it.id] ?? cur?.choice ?? ''
      const ph = phaseOf(cur)
      const go = (i: number) => { const t = d.items[i]; if (t) void setView(x => ({ ...x, id: t.id, msg: '' })) }
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="back" label="목록" onPress={() => setView(x => ({ ...x, mode: 'board', msg: '' }))} />
            <Button key="prev" label="이전" onPress={() => go(idx - 1)} />
            <Button key="next" label="다음" onPress={() => go(idx + 1)} />
            <Text dimColor>{'결정 ' + (idx + 1) + ' / ' + d.items.length + ' · ' + (it.issue || it.project)}</Text>
            <Text color={PHASE_COLOR[ph]}>{PHASE_TEXT[ph]}</Text>
          </Box>
          <Text size="heading" weight="semibold">{it.title}</Text>
          {(() => {
            const keys = Array.from(new Set((it.issue + ' ' + it.title).match(/\b[A-Z][A-Z0-9]*-\d+\b/g) || [])).filter(k => issueHref(k, d.projects) && !(it.links || []).some(l => l.label.includes(k)))
            const ls = (it.links || []).concat(keys.map(k => ({ label: k, url: issueHref(k, d.projects) })))
            return ls.length ? (
              <Box flexDirection="row" gap={2} flexWrap="wrap">
                <Text dimColor>관련 이슈</Text>
                {ls.map(l => <Link key={'l-' + l.url} href={l.url} label={l.label} />)}
              </Box>
            ) : null
          })()}
          {it.context.length ? <Markdown text={it.context.map(c => '- ' + mdLinks(c, d.projects)).join('\n')} /> : null}
          <Text weight="semibold">선택지</Text>
          {it.options.concat([{ key: 'other', label: '다른 의견', title: '아래 메모에 직접 적습니다', points: [], tradeoff: '', mine: false }]).map((o, i) => (
            <Box key={'o-' + o.key} flexDirection="column" borderStyle="round" borderColor={pick === o.key ? 'success' : 'subtle'} paddingX={1}>
              <Button key={'pick-' + o.key} plain hotkey={i < 9 ? String(i + 1) : undefined} onPress={() => setView(x => ({ ...x, pick: { ...x.pick, [it.id]: o.key }, msg: '' }))}>
                <Text color={pick === o.key ? 'success' : 'inactive'}>{pick === o.key ? '● ' : '○ '}</Text>
                {o.label ? <Text dimColor>{o.label + (o.mine ? ' · 추천' : '') + '  '}</Text> : null}
                <Text weight="semibold">{o.title}</Text>
              </Button>
              {(o.points || []).length ? <Markdown text={(o.points || []).map(p => '- ' + mdLinks(p, d.projects)).join('\n')} /> : null}
              {o.tradeoff ? <Text dimColor>{o.tradeoff}</Text> : null}
            </Box>
          ))}
          {it.mineText ? <Text color="success">{'추천 의견: ' + it.mineText}</Text> : null}
          <Input key={'memo-' + it.id} rows={3} label="메모" placeholder='선택 사항 · "다른 의견"이면 여기에 적어 주세요'
            value={v.memo[it.id] ?? cur?.note ?? ''} submitLabel="저장"
            onInput={val => { void setView(x => ({ ...x, memo: { ...x.memo, [it.id]: val } })) }}
            onSubmit={() => { void saveDecision(it.id) }} />
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="save" variant="primary" label="저장하고 다음" onPress={() => { void saveDecision(it.id) }} />
            <Text dimColor>{v.msg || (cur?.savedAt ? ago(cur.savedAt, now) + ' 저장됨' : '아직 저장하지 않음')}</Text>
          </Box>
          {ph === 'failed' && cur?.routeError ? <Text color="warning">{'전달 실패: ' + cur.routeError}</Text> : null}
        </Box>
      )
    }

    // 보낼 내용
    const summary = () => {
      const chosen = d.items.filter(it => phaseOf(d.decs[it.id]) !== 'wait')
      const left = d.items.filter(it => phaseOf(d.decs[it.id]) === 'wait')
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="back2" label="목록" onPress={() => setView(x => ({ ...x, mode: 'board', msg: '' }))} />
            <Text size="heading" weight="semibold">고른 결정 보내기</Text>
          </Box>
          <Text dimColor>고른 결정은 맡은 이슈 세션에 고른 내용 그대로 전달됩니다. 고르지 않은 결정은 그대로 기다립니다.</Text>
          {chosen.map(it => {
            const s = d.decs[it.id]; const ph = phaseOf(s)
            return (
              <Box key={'sum-' + it.id} flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
                <Button key={'sumgo-' + it.id} plain onPress={() => setView(x => ({ ...x, mode: 'item', id: it.id, msg: '' }))}>
                  <Text color={PHASE_COLOR[ph]}>{'[' + PHASE_TEXT[ph] + '] '}</Text><Text weight="semibold">{it.short}</Text><Text dimColor>{' → ' + (d.sessions.find(r => r.id === it.targetSession)?.title || it.targetTitle || it.owner)}</Text>
                </Button>
                <Text>{optText(it, s?.choice || '')}</Text>
                {s?.note ? <Text dimColor>{'메모: ' + s.note}</Text> : null}
              </Box>
            )
          })}
          {left.length ? <Text weight="semibold">{'아직 고르지 않은 결정 ' + left.length + '건'}</Text> : null}
          {left.map(it => (
            <Button key={'left-' + it.id} plain onPress={() => setView(x => ({ ...x, mode: 'item', id: it.id, msg: '' }))}>
              {it.short}<Text dimColor>{' · ' + (it.issue || it.project) + ' — 고르러 가기'}</Text>
            </Button>
          ))}
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="send" variant="primary" label={`완료하고 보내기 (${pending})`} onPress={() => { void sendAll() }} />
            <Text dimColor>{v.msg}</Text>
          </Box>
        </Box>
      )
    }

    const main = v.mode === 'item' ? detail() : v.mode === 'summary' ? summary() : null
    if (main) {
      return <Box flexDirection="column" gap={1} paddingX={1}>{top}{main}</Box>
    }
    return cols >= WIDE
      ? (
        <Box flexDirection="column" gap={1} paddingX={1}>
          {top}
          <Box flexDirection="row" gap={2}>
            <Box flexGrow={1} flexDirection="column">{kanban}</Box>
            <Box width={48} flexDirection="column">{decList}</Box>
          </Box>
        </Box>
      )
      : <Box flexDirection="column" gap={1} paddingX={1}>{top}{decList}{kanban}</Box>
  })
}
