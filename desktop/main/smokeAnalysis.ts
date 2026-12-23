import type { BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { AnalysisError, Briefing, Preview, WorkState } from '../shared/state'
import { mockState } from './mockState'
import { redact } from './redact'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** 외부 대신 이 PC에 띄운 가짜 서버로 보낸다. 끝나면 예시 작업과 환경 변수를 되돌린다. */
export async function checkAnalysis(
  win: BrowserWindow, dir: string, reopen: () => Promise<void>, edit: (key: string, action: string) => void
) {
  for (const [text, expected] of [
    ['표는 https://example.org/a?b=1 참고', '표는 [가림] 참고'], ['파일 /Users/me/표.csv, 끝', '파일 [가림], 끝'],
    ['/한글/경로', '[가림]'], ['C:\\Users\\me 와 \\\\server\\x', '[가림] 와 [가림]'], ['비밀번호: 가나 다\n다음 줄', '[가림]\n다음 줄'],
    [`키 sk-${'a'.repeat(20)}`, '키 [가림]'], ['Bearer abc.def', '[가림]'],
    ['`/Users/me/표.csv` 참고', '`[가림]` 참고'], ['~/Documents/a.md', '[가림]'], ['(/etc/hosts)', '([가림])'],
    ['위치 /Users/me/My Docs/표 1.csv 확인', '위치 [가림] 확인'], ['C:\\My Docs\\a.txt 확인', '[가림] 확인'],

    [`www.x.kr"sk-${'a'.repeat(20)}`, '[가림]"[가림]'], [`secret=x\n${'x'}AKIA${'A'.repeat(16)}`, `[가림]\nxAKIA${'A'.repeat(16)}`], ['가격 12/28, 1박 9만/2인', '가격 12/28, 1박 9만/2인']
  ]) assert(redact(text) === expected, `Unexpected redaction: ${redact(text)}`)

  const run = (code: string) => win.webContents.executeJavaScript(code)
  const getState = (): Promise<WorkState> => run('window.ieoon.getState()')
  const { workId, briefing } = mockState
  assert(!!workId && !!briefing, 'Analysis check needs the example work')
  const file = join(dir, 'works', `${workId}.json`)
  const saved = readFileSync(file, 'utf8')
  const previous = (await getState()).workId
  const { IEOON_SERVER_URL, IEOON_ACCESS_TOKEN } = process.env

  const requests: { url?: string; headers: IncomingHttpHeaders; body: string }[] = []
  let reply: (response: ServerResponse) => void = () => {}
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    requests.push({ url: request.url, headers: request.headers, body })
    reply(response)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const send = (body: unknown, status = 200, headers: Record<string, string> = { 'X-Briefing-Mode': 'live' }) => {
    reply = response => { response.writeHead(status, headers).end(typeof body === 'string' ? body : JSON.stringify(body)) }
  }

  try {
    const data = JSON.parse(saved)
    data.sources.push({ id: 'recent-app', kind: 'app', title: '브라우저', evidence: '가격표\n예약 조건' })
    data.sources.push({ id: 'recent-doc', kind: 'doc', title: '비교표', evidence: '비교표.xlsx' })
    data.recent = [{ sourceId: 'recent-app', line: 1 }, { sourceId: 'recent-doc', line: 1 }, { sourceId: 'recent-app', line: 2 }]
    data.sources[0].evidence = `/Users/me/표.csv\n${data.sources[0].evidence}`
    writeFileSync(file, JSON.stringify(data))
    await run(`window.ieoon.selectWork(${JSON.stringify(workId)})`)
    await reopen()
    const before = await getState()
    const ids = before.sources.map(({ id }) => id)
    const preview = (...args: unknown[]): Promise<Preview> =>
      run(`window.ieoon.preview(${args.map(value => JSON.stringify(value)).join(', ')})`)
    const analyze = (id: unknown): Promise<Briefing | AnalysisError> => run(`window.ieoon.analyze(${JSON.stringify(id)})`)
    const codeOf = (result: Briefing | AnalysisError) => 'error' in result ? result.error.code : null
    const attempt = async () => codeOf(await analyze((await preview(workId, ids)).previewId))

    for (const args of [['missing', ids], [workId, []], [workId, null], [workId, ['missing']], [workId, [ids[0], 'missing']]]) {
      assert(await preview(...args).then(() => false, () => true), 'Invalid preview was accepted')
    }

    // 미리보기는 아무것도 보내지 않으며, 보여 준 내용만 그대로 보낸다.
    process.env.IEOON_SERVER_URL = base
    delete process.env.IEOON_ACCESS_TOKEN
    assert(await attempt() === 'UNAUTHORIZED' && requests.length === 0, 'Request was sent without a token')
    process.env.IEOON_ACCESS_TOKEN = 'test-token'
    process.env.IEOON_SERVER_URL = 'http://example.org'
    assert(await attempt() === 'AI_UNAVAILABLE', 'Unencrypted server was accepted')
    process.env.IEOON_SERVER_URL = base

    const stale = await preview(workId, ids)
    const one = await preview(workId, [ids[0]])
    assert(!one.payload.recent && stale.payload.recent?.[2].line === 2, 'Recent references escaped source selection')
    assert(one.payload.sources.length === 1 && one.payload.sources[0].evidence.startsWith('[가림]'), 'Preview is not the redacted selection')
    assert(codeOf(await analyze(stale.previewId)) === 'OUTDATED' && codeOf(await analyze(null)) === 'OUTDATED', 'Old preview was accepted')
    assert(requests.length === 0, 'Preview sent a request')

    const answer: Briefing = {
      workId, revision: before.revision, tasksRevision: before.tasksRevision,
      summary: [{ text: '새 요약이에요.', sourceIds: [ids[0]] }],
      suggestions: [{ key: 'k', evidenceHash: 'h', action: '새 할 일', reason: '이유', sourceIds: [ids[0]] }], question: null
    }
    // 실패하면 이전 요약을 유지한다.
    const failures: [string, unknown, number?, Record<string, string>?][] = [
      ['UNAUTHORIZED', {}, 401], ['INVALID_INPUT', {}, 422], ['RATE_LIMITED', {}, 429], ['INVALID_MODEL_OUTPUT', {}, 502],
      ['AI_UNAVAILABLE', {}, 503], ['TIMEOUT', {}, 504], ['AI_UNAVAILABLE', {}, 500],
      ['AI_UNAVAILABLE', '', 302, { Location: `${base}/other` }],
      ['INVALID_MODEL_OUTPUT', '{broken'], ['INVALID_MODEL_OUTPUT', answer, 200, {}],
      ['INVALID_MODEL_OUTPUT', { ...answer, revision: before.revision + 1 }], ['INVALID_MODEL_OUTPUT', { ...answer, workId: 'x' }],
      ['INVALID_MODEL_OUTPUT', { ...answer, summary: [] }],
      ['INVALID_MODEL_OUTPUT', { ...answer, summary: [{ text: 'x', sourceIds: ['missing'] }] }],
      ['INVALID_MODEL_OUTPUT', { ...answer, summary: [{ text: 'x', sourceIds: [] }] }],
      ['INVALID_MODEL_OUTPUT', { ...answer, suggestions: Array(4).fill(answer.suggestions[0]) }],
      ['INVALID_MODEL_OUTPUT', { ...answer, suggestions: Array(2).fill(answer.suggestions[0]) }],
      ['INVALID_MODEL_OUTPUT', { ...answer, question: { id: 'q', text: '?', options: [{ sourceId: ids[0], label: 'a' }] } }]
    ]
    for (const [code, body, status, headers] of failures) {
      send(body, status, headers)
      assert(await attempt() === code, `Expected ${code} for ${status ?? 200} ${JSON.stringify(body).slice(0, 80)}`)
    }
    assert(requests.every(({ url }) => url === '/api/briefing'), 'Redirect was followed')
    assert(isDeepStrictEqual(await getState(), before), 'Failed analysis changed state')

    // 기다리는 동안 할 일이 바뀌면 늦은 응답을 버린다.
    reply = response => {
      edit(briefing.suggestions[0].key, '기다리는 동안 고침')
      response.writeHead(200, { 'X-Briefing-Mode': 'live' }).end(JSON.stringify(answer))
    }
    assert(await attempt() === 'OUTDATED', 'Late response was accepted')
    const edited = await getState()
    assert(isDeepStrictEqual(edited.briefing, before.briefing) && edited.tasks.length === 1, 'Late response replaced the user edit')

    // 먼저 보낸 분석이 늦게 끝나면 그사이 저장된 새 결과를 유지한다.
    const rerun = { ...answer, recentText: '예약 조건을 보고 있었어요.', tasksRevision: edited.tasksRevision }
    const held: ServerResponse[] = []
    reply = response => { held.push(response) }
    const slow = attempt()
    for (let tries = 0; tries < 150 && !held.length; tries++) await new Promise(resolve => setTimeout(resolve, 20))
    send({ ...rerun, summary: [{ text: '나중에 보낸 요약', sourceIds: [ids[0]] }] })
    assert(await attempt() === null, 'Second analysis failed')
    held[0].writeHead(200, { 'X-Briefing-Mode': 'live' }).end(JSON.stringify(rerun))
    assert(await slow === 'OUTDATED', 'Older analysis replaced a newer one')
    const latest = await getState()
    assert(latest.briefing?.recentText === rerun.recentText, 'Recent sentence not saved')
    assert(latest.briefing?.summary[0].text === '나중에 보낸 요약', 'Newer briefing was lost')

    // 저장에 실패하면 이전 요약을 유지한다.
    const next = rerun
    send(next)
    renameSync(file, `${file}.bak`)
    mkdirSync(file)
    assert(await attempt() === 'SAVE_FAILED', 'Failed save was reported as success')
    rmdirSync(file)
    renameSync(`${file}.bak`, file)
    assert(isDeepStrictEqual(await getState(), latest), 'Failed save changed state')

    // 성공: 보여 준 내용만 보내고, 약속한 필드만 저장하며, 재실행 후에도 남는다.
    send({ ...next, extra: 'x' })
    requests.length = 0
    const { previewId, payload } = await preview(workId, ids)
    const results = await Promise.all([analyze(previewId), analyze(previewId)])
    assert(isDeepStrictEqual(results[0], next) && codeOf(results[1]) === 'OUTDATED' && requests.length === 1, 'Preview was not sent exactly once')
    assert(isDeepStrictEqual(JSON.parse(requests[0].body), payload), 'Sent content differs from the preview')
    assert(requests[0].headers.authorization === 'Bearer test-token' && !requests[0].body.includes('/Users'), 'Unexpected request')
    const after = await getState()
    assert(isDeepStrictEqual(after, { ...edited, briefing: next, mode: 'live', briefingAt: after.briefingAt }) &&
      after.briefingAt !== edited.briefingAt, 'Briefing was not saved')
    await reopen()
    assert(isDeepStrictEqual(await getState(), after), 'Briefing was not restored')
    const shown = await run(`new Promise(resolve => {
      let left = 100
      const check = () => {
        const recent = document.querySelector('.summary + .recent')
        if (recent || !--left) resolve(recent?.textContent ?? '')
        else setTimeout(check, 20)
      }
      check()
    })`)
    assert(shown.includes(rerun.recentText) && shown.endsWith('예약 조건'), 'Recent context missing under summary')

    // 짧은 이동과 왕복은 자료 자체만 보내고 최근 순서는 로컬에 남긴다.
    for (const recent of [data.recent.slice(0, 1), data.recent.slice(0, 2), [data.recent[0], data.recent[1], data.recent[0]]]) {
      writeFileSync(file, JSON.stringify({ ...data, recent }))
      await reopen()
      assert(!('recent' in (await preview(workId, ids)).payload), 'Simple activity triggered extra AI context')
    }
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
    assert(await attempt() === 'AI_UNAVAILABLE', 'Stopped server was not reported')
  } finally {
    server.close()
    for (const [name, value] of Object.entries({ IEOON_SERVER_URL, IEOON_ACCESS_TOKEN })) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  writeFileSync(file, saved)
  await reopen()
  await run(`window.ieoon.selectWork(${JSON.stringify(previous)})`)
  await reopen()
}
