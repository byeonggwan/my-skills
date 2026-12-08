import { expect, test } from 'claude-code/testing'

import type { BoardData, BoardView } from '../types'

// 엔진 대신 상태 저장소를 흉내 낸다
function seed(on: any, data: BoardData, view: BoardView) {
  const box: Record<string, { value: unknown; version: number }> = { data: { value: { shape: 'data-2', value: data }, version: 1 }, view: { value: { shape: 'view-1', value: view }, version: 1 } }
  on('state.get', (_: any, e: any) => ({ value: box[e.key] ?? { value: undefined, version: 0 } }))
  on('state.set', (_: any, e: any) => { const cur = box[e.key]?.version ?? 0; box[e.key] = { value: e.value, version: cur + 1 }; return { value: { isSet: true, version: cur + 1 } } })
  return box
}
const VIEW: BoardView = { mode: 'board', id: '', pick: {}, memo: {}, msg: '' }

const DATA: BoardData = {
  sessions: [
    { id: 'local_a', title: 'PROJ-642 서버 패키지 취약점', state: 'idle', live: true, lastActivityAt: '2026-12-08T01:00:00Z', note: '', cwd: '', waits: '' },
    { id: 'local_b', title: 'PROJ-719 그래프 구현', state: 'working', live: true, lastActivityAt: '2026-12-08T02:00:00Z', note: '', cwd: '', waits: '' },
    { id: 'local_c', title: 'APP-115 플러그인 전환', state: 'needs_input', live: true, lastActivityAt: '2026-12-08T02:00:00Z', note: '', cwd: '', waits: '' },
    { id: 'local_d', title: '머신 용량 정리', state: 'unread', live: false, lastActivityAt: '2026-12-07T02:00:00Z', note: '', cwd: '', waits: '' },
  ],
  items: [{
    id: 'proj-642-x', project: 'PROJ', issue: 'PROJ-642', short: '남은 5건', title: '남은 5건을 언제 정리할까요?',
    context: ['배경 한 줄'], options: [{ key: 'after', label: '권장안', title: '머지 뒤 정리', points: ['PR #126'], tradeoff: '깔끔함', mine: true }, { key: 'now', label: '대안', title: '지금 정리', points: [], tradeoff: '', mine: false }],
    mineText: '머지 뒤가 낫습니다', owner: '', targetSession: 'local_a', targetTitle: 'PROJ-642 서버 패키지 취약점', createdAt: '2026-12-07T00:00:00Z',
  }],
  decs: {},
  projects: [
    { key: 'PROJ', name: '제품 (PROJ)', prefix: 'PROJ', order: 1, paths: [] },
    { key: 'APP', name: '앱 (APP)', prefix: 'APP', order: 2, paths: [] },
    { key: 'OPS', name: '운영·기타 (OPS)', prefix: 'OPS', order: 3, paths: [] },
  ],
  done: { PROJ: [{ at: '2026-12-08T01:00:00Z', text: '끝낸 일 하나' }] },
  at: '2026-12-08T02:00:00Z', error: '',
}
const PANE = (cols: number) => ({
  plugin: 'decision-board', component: 'Pane', requestId: 'board', surface: 'desktop',
  props: { title: '통합 현황', isFocused: false, bodyColumns: cols, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
}) as const

test('칸반과 결정 목록을 그린다', async ($, on) => {
  seed(on, DATA, VIEW)
  for (const cols of [200, 90]) {
    const ui = await $.ui.mount(PANE(cols) as any)
    expect((await ui.find({ type: 'Text', text: /내 답 필요 이슈 2/ }))).toBeTruthy()
    expect((await ui.find({ key: 'd-proj-642-x' }))).toBeTruthy()
    expect((await ui.find({ key: 's-local_c' }))).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /운영·기타/ }))).toBeTruthy()
    // 최근 끝낸 일 칸은 12-08 사용자 요청으로 뺐다
    expect((await ui.find({ type: 'Text', text: /끝낸 일 하나/ }))).toBeFalsy()
    await ui.unmount()
  }
})

test('결정을 누르면 상세가 열리고 선택지를 고를 수 있다', async ($, on) => {
  const box = seed(on, DATA, VIEW)
  const ui = await $.ui.mount(PANE(200) as any)
  await ui.press({ key: 'd-proj-642-x' })
  await ui.unmount()
  const ui2 = await $.ui.mount(PANE(200) as any)
  expect(await ui2.find({ type: 'Text', text: '남은 5건을 언제 정리할까요?' })).toBeTruthy()
  await ui2.press({ key: 'pick-after' })
  await ui2.unmount()
  const ui3 = await $.ui.mount(PANE(200) as any)
  expect((await ui3.find({ type: 'Text', text: '● ' }))).toBeTruthy()
  expect(await ui3.find({ key: 'save' })).toBeTruthy()
  await ui3.unmount()
  expect((box.view?.value as any).value.pick['proj-642-x']).toBe('after')
})
