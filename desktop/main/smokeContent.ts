import { BrowserWindow } from 'electron'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { recentOf } from '../shared/recent'
import { createActivity, type Sample } from './activity'
import { excerptPage, excerptPdf } from './excerpts'
import { createHandover, mergeWindows, type Group } from './handover'
import { appLauncher, openSources } from './openSources'
import { createPdfReader } from './pdfText'
import { popupOf } from './popup'
import { createWebReceiver } from './webReceiver'
import { openStore } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const preview = 'com.apple.Preview'
const chrome = 'com.google.Chrome'
const origin = 'chrome-extension://lhdilobahelnlnmfhnmekenhacefdjbk'

/** 쪽마다 제목과 본문이 있는 가상 PDF를 만든다. */
async function makePdf(pages: [string, string][]) {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  try {
    const html = pages.map(([title, body]) => `<section style="break-after:page"><h1>${title}</h1><p>${body}</p></section>`).join('')
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<meta charset="utf-8">${html}`)}`)
    return await win.webContents.printToPDF({})
  } finally {
    win.destroy()
  }
}

/** 동의, PDF와 웹 발췌, 같은 이름의 파일 구분, 삭제를 가상 자료로 확인한다. */
export async function checkContent(base: string) {
  const home = realpathSync.native(mkdtempSync(join(base, 'content-')))
  for (const name of ['os', 'db']) mkdirSync(join(home, name))
  const os = join(home, 'os', 'Lect1.pdf')
  const db = join(home, 'db', 'Lect1.pdf')
  const lecture = join(home, 'os', 'Lect5-1.pdf')
  const scan = join(home, 'os', '스캔.pdf')
  const filler = '이 쪽의 설명은 시험을 위해 만든 가상 문장이며 충분히 길게 적었습니다. 문의 010-1234-5678 test@example.com'
  writeFileSync(os, await makePdf([['운영체제', '1장 프로세스 개요'], ['프로세스 상태', filler]]))
  writeFileSync(db, await makePdf([['데이터베이스', '1장 관계 모델'], ['SQL 조인', filler]]))
  writeFileSync(lecture, await makePdf([['운영체제', '5장 CPU 스케줄링'], ['스케줄링 기준', filler], ['FCFS와 SJF 평균 대기 시간', filler]]))
  writeFileSync(scan, await makePdf([['', '']]))

  const pdf = createPdfReader()
  const known = await excerptPdf(pdf.read, lecture, 3)
  assert(known?.lines[0] === '첫 쪽: 운영체제 · 5장 CPU 스케줄링' && known.lines[1] === '3쪽: FCFS와 SJF 평균 대기 시간', 'Unexpected PDF excerpt')
  assert(known.lines[2].includes('[가림]') && !/010|test@/.test(known.lines.join()) && Array.from(known.topic).length <= 150, 'Contact was not hidden')
  const unknown = await excerptPdf(pdf.read, lecture)
  assert(unknown?.lines.length === 1 && unknown.lines[0].startsWith('첫 쪽: '), 'First page was treated as the last position')
  assert((await excerptPdf(pdf.read, lecture, 9))?.lines.length === 1, 'Missing page was used')
  assert(await excerptPdf(pdf.read, scan, 1) === undefined, 'Scanned page has an excerpt')
  const broken = join(home, '손상.pdf')
  writeFileSync(broken, 'not a pdf')
  assert(await excerptPdf(pdf.read, broken, 1) === undefined, 'Broken file has an excerpt')
  // 고친 파일은 예전 글을 다시 쓰지 않는다.
  const changing = join(home, '수정.pdf')
  writeFileSync(changing, await makePdf([['처음 제목', filler]]))
  await excerptPdf(pdf.read, changing, 1)
  writeFileSync(changing, await makePdf([['바뀐 제목', `${filler} ${filler}`]]))
  assert((await excerptPdf(pdf.read, changing, 1))?.lines[0] === '1쪽: 바뀐 제목', 'Changed file used an old excerpt')
  assert(!!excerptPage('본문')?.lines[0] && !excerptPage(' 12 34 '), 'Unexpected page excerpt')

  const file = join(home, 'activity.json')
  let time = Date.now() - 60 * 60_000
  let front: Sample | null = null
  const activity = createActivity({ file, sample: async () => front, idle: () => 0, now: () => time })
  const use = async (sample: Sample, seconds = 60) => {
    front = sample
    for (let passed = 0; passed < seconds; passed += 5) {
      time += 5000
      await activity.tick()
    }
  }
  const view = (path: string, title: string, page?: string): Sample => ({ app: '미리보기', bundle: preview, title: page ? `${title} – ${page}페이지` : title, path })
  const site: Sample = { app: 'Google Chrome', bundle: chrome, title: 'CPU 스케줄링 계산 예제 - Chrome' }

  // 웹 수신: 동의하기 전에는 닫혀 있고, 확장과 연결 코드만 받는다.
  const web = createWebReceiver({ activity, port: 0, file: join(home, 'web.json') })
  activity.consent()
  web.sync()
  assert(!web.address(), 'Web receiver opened before consent')
  activity.setContent(true)
  web.sync()
  for (let count = 0; !web.address() && count < 100; count++) await new Promise(resolve => setTimeout(resolve, 10))
  const { port } = web.address() as AddressInfo
  let token = ''
  const send = (path: string, body?: object, headers: Record<string, string> = {}) => new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    const call = request({ host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', headers: { ...(body && { Origin: origin }), Authorization: `Bearer ${token}`, ...headers } }, response => {
      let text = ''
      response.on('data', chunk => { text += chunk })
      response.on('end', () => resolve({ status: response.statusCode!, body: JSON.parse(text || '{}') as Record<string, unknown> }))
    })
    call.on('error', reject)
    call.end(body && JSON.stringify(body))
  })
  const code = web.issueCode()
  assert((await send('/pair', { code }, { Origin: 'https://example.org' })).status === 403, 'Website could pair')
  assert((await send('/pair', { code }, { Host: 'evil.example' })).status === 403, 'Rebound host could pair')
  assert((await send('/pair', { code: 'wrong' })).status === 401 && (await send('/session')).status === 401, 'Unpaired request was accepted')
  token = (await send('/pair', { code })).body.token as string
  assert(!!token && (await send('/pair', { code })).status === 401, 'Code was used twice')
  assert((await send('/start', { workId: 'auto', origins: ['http://example.org'] })).status === 422, 'HTTP site was allowed')
  const { sessionId } = (await send('/start', { workId: 'auto', origins: ['https://example.org'] })).body
  const page = {
    workId: 'auto', sessionId, eventId: 'e1', url: 'https://example.org/cpu', pageKey: 'a'.repeat(32), exact: true,
    title: 'CPU 스케줄링 계산 예제', excerpt: '도착 시간으로 FCFS와 SJF의 평균 대기 시간을 구해 보자. https://example.org/secret', capturedAt: new Date().toISOString()
  }
  assert((await send('/activity', { ...page, url: 'https://example.com/cpu' })).status === 403, 'Unknown site was read')
  assert((await send('/activity', { ...page, url: 'https://example.org/login' })).status === 422, 'Login page was read')
  assert((await send('/activity', { ...page, title: '로그인' })).status === 422, 'Private title was read')
  assert((await send('/activity', { ...page, url: 'https://example.org/cpu?id=1' })).status === 422, 'Query was accepted')
  const receipt = await send('/activity', page)
  assert(receipt.status === 200 && (await send('/activity', page)).body.revision === receipt.body.revision, 'Page was not saved once')

  // 글과 따로 위치만 받는다. 허용하지 않은 사이트의 위치는 받지 않는다.
  const place = { workId: 'auto', sessionId, origin: 'https://example.org', pageKey: page.pageKey, y: 1200, height: 5000 }
  assert((await send('/place', { ...place, origin: 'https://example.com' })).status === 403, 'Unknown site position was saved')
  assert((await send('/place', { ...place, y: -1 })).status === 422, 'Broken position was saved')
  assert((await send('/place', place)).status === 200 && activity.placeOf(page.pageKey)?.y === 1200, 'Position was not saved')
  web.restore(page.pageKey, activity.placeOf(page.pageKey)!)
  const [target] = (await send('/session')).body.restores as { pageKey: string; y: number }[]
  assert(target.pageKey === page.pageKey && target.y === 1200, 'Scroll was not requested')
  // 다시 켜도 토큰과 기록이 이어진다. 파일에는 토큰을 그대로 두지 않는다.
  const kept = readFileSync(join(home, 'web.json'), 'utf8')
  assert(!kept.includes(token) && kept.includes(String(sessionId)), 'Unexpected connection file')
  const reopened = createWebReceiver({ activity, port: 0, file: join(home, 'web.json') })
  assert(reopened.status().connected && reopened.status().recording, 'Connection was lost after restart')
  // 모든 사이트를 골라도 민감한 곳은 앱에서 한 번 더 막는다.
  const open = (await send('/start', { workId: 'auto', origins: [], all: true })).body.sessionId
  const anywhere = { ...page, sessionId: open, eventId: 'e2', url: 'https://example.com/a', pageKey: 'd'.repeat(32), title: '다른 글' }
  assert((await send('/activity', anywhere)).status === 200, 'All sites were not allowed')
  assert((await send('/activity', { ...anywhere, eventId: 'e3', url: 'https://mail.google.com/a' })).status === 422, 'Mail site was read')
  activity.removeAllSites()
  assert((await send('/activity', { ...anywhere, eventId: 'e4' })).status === 403 && activity.pages().length === 1, 'Withdrawn sites remained')

  // 웹-PDF-MVP.md 1절의 다섯 활동. 이름이 같은 두 파일과 다시 연 파일을 구분한다.
  await use(view(os, 'Lect1.pdf', '2/2'))
  await use(view(lecture, 'Lect5-1.pdf', '3/3'))
  await use(site)
  await use(view(db, 'Lect1.pdf', '2/2'))
  await use(view(lecture, 'Lect5-1.pdf', '3/3'))
  const windows = mergeWindows(activity.pending())
  assert(windows.length === 4 && windows.filter(({ title }) => title === 'Lect1.pdf').length === 2, 'Same named files were merged')

  const store = openStore(join(home, 'store'))
  const sent: string[] = []
  let during = () => {}
  const handover = createHandover({
    activity, getStore: () => store, notify: () => {}, pdf, home, retryDelays: [],
    group: async body => {
      sent.push(JSON.stringify(body))
      during()
      const { activities } = body as { activities: { id: string; topicExcerpt?: string }[] }
      const about = (word: string) => activities.filter(({ topicExcerpt }) => topicExcerpt?.includes(word)).map(({ id }) => id)
      const works: Group[] = [
        { workId: null, title: '운영체제 공부', activityIds: [...new Set([...about('운영체제'), ...about('SJF')])] },
        { workId: null, title: '데이터베이스 공부', activityIds: about('데이터베이스') }
      ]
      return { body: { works: works.filter(({ activityIds }) => activityIds.length) } }
    },
    analyze: async () => ({ error: { code: 'TIMEOUT', message: '' } })
  })
  await handover.run()
  const find = (title: string) => {
    const { id } = store.getState().works.find(item => item.title === title)!
    return store.getWork(id)
  }
  const study = find('운영체제 공부')
  const other = find('데이터베이스 공부')
  assert(study.data.sources.map(({ title }) => title).sort().join() === 'CPU 스케줄링 계산 예제,Lect1,Lect5-1', 'Unexpected sources')
  assert(other.data.sources.length === 1 && other.data.sources[0].evidence.includes('SQL 조인') && !JSON.stringify(study.data.sources).includes('데이터베이스'), 'Subjects were mixed')
  assert(!sent[0].includes(home) && !sent[0].includes('https:') && !sent[0].includes('010-'), 'Private value was sent')
  assert(study.data.sources.every(({ evidence }) => Array.from(evidence).length <= 500), 'Evidence is too long')
  const recent = recentOf({ ...study.data, workId: study.id })
  assert(recent?.labels.join() === 'Lect5-1.pdf,CPU 스케줄링 계산 예제,Lect5-1.pdf' && recent.detail === '3쪽 · FCFS와 SJF 평균 대기 시간', 'Last topic was lost')
  const doc = study.data.sources.find(({ title }) => title === 'Lect5-1')!
  assert(popupOf(study, [doc.id]).stoppedAt === 'Lect5-1 3쪽 (전체 3쪽) · FCFS와 SJF 평균 대기 시간', 'Popup lost the topic')
  assert(store.getWeb(study.id)[0].scroll?.y === 1200, 'Scroll position was lost')
  const states = JSON.stringify(store.getAllStates())
  assert(!states.includes(home) && !states.includes('https://example.org/cpu'), 'Location was sent to the screen')

  // 웹페이지는 읽었던 브라우저에서 다시 연다.
  const opened: string[] = []
  const { openPage } = appLauncher
  appLauncher.openPage = async (bundle, url) => { opened.push(`${bundle} ${url}`) }
  const link = study.data.sources.find(({ kind }) => kind === 'web')!
  await openSources([], [], [], [link.id], store.getWeb(study.id)).finally(() => { appLauncher.openPage = openPage })
  assert(opened.join() === `${chrome} https://example.org/cpu`, 'Web page was not opened')

  // 위치를 못 읽은 날에는 전에 알던 쪽의 글을 쓴다.
  await use(view(lecture, 'Lect5-1.pdf'), 90)
  await handover.run()
  const again = store.getAllStates().filter(({ sources }) => sources.some(({ evidence }) => evidence.includes('3쪽: FCFS')))
  assert(again.length === 2, 'Known position was lost')

  // 정리하는 동안 동의를 거두면 결과를 쓰지 않는다. 읽어 둔 글은 모두 지우고 이름과 위치는 남긴다.
  await use(view(db, 'Lect1.pdf', '1/2'), 90)
  const count = store.getState().works.length
  const { revision } = store.getWork(study.id).data
  during = () => {
    activity.setContent(false)
    pdf.clear()
    store.dropExcerpts(() => true, true)
    web.sync()
  }
  await handover.run()
  during = () => {}
  assert(store.getState().works.length === count && !web.address() && !web.status().connected, 'Withdrawn consent was ignored')
  const left = JSON.stringify(openStore(join(home, 'store')).getAllStates().filter(({ workId }) => [study.id, other.id].includes(workId!)))
  assert(!/프로세스 상태|첫 쪽|평균 대기|SQL/.test(left) && left.includes('마지막 위치: 3쪽'), 'Excerpt remained after withdrawal')
  assert(store.getWork(study.id).data.revision > revision && !readFileSync(file, 'utf8').includes('도착 시간'), 'Saved page remained')
  sent.length = 0
  await handover.run()
  assert(sent.length === 1 && !sent[0].includes('topicExcerpt'), 'Content was sent without consent')

  // 멈춘 동안에는 아무것도 받지 않는다.
  activity.setContent(true)
  activity.setPaused(true)
  assert(!activity.addPage({ id: 'b'.repeat(32), origin: 'https://example.org', title: '새 글', excerpt: '본문' }), 'Paused page was saved')
  pdf.clear()
  web.close()
}
