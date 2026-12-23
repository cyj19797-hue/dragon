import { BrowserWindow } from 'electron'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** 자동 정리의 진행 표시를 예시 장면으로 확인한다. Main은 아직 진행 상태를 보내지 않아 preload 없이 브라우저 미리보기처럼 연다. */
export async function checkProgress(page: string) {
  const win = new BrowserWindow({ show: false, width: 720, height: 470 })
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const until = async (test: string, message: string) => {
    for (let i = 0; i < 250; i++) {
      if (await run(`!!(${test})`)) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error(message)
  }
  const button = `document.querySelector('[popovertarget="activity"]')`
  const sheet = `document.querySelector('#activity')`
  const show = async (scene: string, label: string, dot: string) => {
    await win.loadFile(page, { query: { scene } })
    await until(`${button} && document.querySelectorAll('[data-work]').length === 3`, `Scene did not load: ${scene}`)
    assert(await run(`${button}.textContent === '${label}' && ${button}.querySelector('.dot').className.trim() === '${dot}'`), `Unexpected label: ${scene}`)
  }
  try {
    await show('classifying', '작업 분류 중…', 'dot busy')
    assert(await run(`[...${sheet}.querySelectorAll('button')].some(item => item.textContent === '정리 중…' && item.disabled)`), 'Second request is allowed')
    await show('summarizing', '요약 중 2/3', 'dot busy')
    assert(await run(`document.querySelectorAll('.work .mark').length === 1 && document.querySelector('.work:has([data-work="club"]) .mark').textContent === '요약 중' &&
      ${sheet}.querySelector('.steps').textContent === '분류 ✓요약 2/3완료' && !/\\d/.test(document.querySelector('.spoken').textContent)`), 'Running work is not marked')
    await show('norecord', '기록 중', 'dot')
    assert(await run(`${sheet}.textContent.includes('새로 정리할 기록이 없어요') && !document.querySelector('.mark, .steps')`), 'Empty result is not shown')
    await show('done', '정리 완료', 'dot')
    await until(`${button}.textContent === '기록 중'`, 'Done label did not go back')

    // 세 건 중 한 건이 실패하면 그 작업에 표시가 붙고, 열어도 이전 요약이 남는다.
    await show('partial', '2개 완료 · 1개 실패', 'dot off')
    assert(await run(`document.querySelector('.work:has([data-work="club"]) .mark').textContent === '요약 실패'`), 'Failed work is not marked')
    await run(`[...${sheet}.querySelectorAll('.progress li button')].find(item => item.textContent === '동아리 회비 정리').click()`)
    await until(`document.querySelector('.opened:not([hidden]) .tidy-failed')`, 'Failed work did not open with a notice')
    assert(await run(`document.querySelector('.tidy-failed').textContent.includes('이전 요약을 보여 드려요') && !!document.querySelector('.summary').textContent`), 'Previous summary disappeared')
    // 다시 시도해 성공하면 모든 실패 표시가 사라진다.
    await run(`document.querySelector('.tidy-failed button').click()`)
    await until(`!document.querySelector('.tidy-failed') && ${button}.textContent.startsWith('요약 중')`, 'Retry did not start')
    await until(`${button}.textContent === '정리 완료' && !${sheet}.querySelector('.lost')`, 'Failure remained after retry')
    await run(`document.querySelector('.back').click()`)
    await until(`document.querySelector('.works')`, 'Sections did not open')
    assert(await run(`!document.querySelector('.mark')`), 'Mark remained after retry')

    // 자동으로 다시 시도할 작업에는 버튼이 없다.
    await show('partial-auto', '2개 완료 · 1개 실패', 'dot off')
    assert(await run(`/자동으로 다시 시도해요 · \\d+초 후/.test(${sheet}.textContent) &&
      ![...${sheet}.querySelectorAll('button')].some(item => item.textContent === '다시 시도')`), 'Automatic retry has a button')
  } finally {
    win.destroy()
  }
}
