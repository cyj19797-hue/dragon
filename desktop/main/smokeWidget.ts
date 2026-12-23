import type { BrowserWindow } from 'electron'

/** 창 크기를 바꾸면 화면이 빈틈이나 넘침 없이 따라오고, 접었다 펴면 크기가 돌아오는지 확인한다. */
export async function checkWidget(win: BrowserWindow) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const until = async (test: () => boolean | Promise<boolean>, message: string) => {
    for (let i = 0; i < 100; i++) {
      if (await test()) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error(`${message}: ${JSON.stringify(win.getBounds())}`)
  }
  const sized = (width: number, height: number) => {
    const now = win.getBounds()
    // 화면 배율에 따라 1px 정도 달라질 수 있다.
    return Math.abs(now.width - width) <= 2 && Math.abs(now.height - height) <= 2
  }
  const fills = (selector: string) => run(`(() => {
    const box = document.querySelector('${selector}').getBoundingClientRect()
    return Math.abs(box.width - document.querySelector('.panel').clientWidth) <= 1 && box.height >= innerHeight - 1 &&
      document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight
  })()`)
  const click = (selector: string) => run(`document.querySelector('${selector}').click()`)

  if (!win.isResizable()) throw new Error('Window is not resizable')
  const visible = win.isVisible()
  // 숨긴 창은 화면 크기를 갱신하지 않는다.
  win.showInactive()
  const original = win.getBounds()
  if (await run(`!!document.querySelector('.back')?.checkVisibility()`)) await click('.back')
  await until(() => run(`!!document.querySelector('.works')`), 'Sections did not open')
  // 가리킨 섹션만 넓어지고, 마우스가 나가면 모두 같은 너비로 돌아온다.
  win.setSize(1000, 640)
  await run('document.activeElement?.blur()')
  const widths = (): Promise<number[]> => run(`[...document.querySelectorAll('.work')].map(item => item.getBoundingClientRect().width)`)
  const equal = async () => {
    const all = await widths()
    return Math.max(...all) - Math.min(...all) <= 1
  }
  // 검사하는 동안 실제 마우스가 움직이면 가리킨 위치가 바뀌므로 확인할 때마다 다시 보낸다.
  await until(async () => {
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 990, y: 300 })
    const all = await widths()
    return all.at(-1)! > 1.5 * all[0]
  }, 'Hovered section did not grow')
  await until(async () => {
    win.webContents.sendInputEvent({ type: 'mouseLeave', x: -10, y: -10 })
    return equal()
  }, 'Sections are not equal without hover')
  for (const selector of ['.works', '.handover']) {
    if (selector === '.handover') {
      await click('[data-work][aria-current]')
      await until(() => run(`document.querySelector('.back').checkVisibility()`), 'Work did not open')
    }
    for (const [width, height] of [[1000, 640], [720, 470], [420, 600], [360, 320]]) {
      win.setSize(width, height)
      await until(async () => sized(width, height) && await run(`Math.abs(innerWidth - ${width}) <= 2`) && await fills(selector),
        `${selector} does not fill ${width}x${height}`)
    }
  }
  win.setSize(800, 500)
  await until(() => sized(800, 500), 'Resize failed')
  await click('.controls [aria-expanded="true"]')
  await until(() => sized(340, 58) && !win.isResizable(), 'Fold did not shrink the window')
  await click('.pill')
  await until(() => sized(800, 500) && win.isResizable(), 'Unfold did not restore the size')
  win.setBounds(original)
  if (!visible) win.hide()
}
