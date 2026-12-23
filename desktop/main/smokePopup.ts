import { BrowserWindow, type Menu } from 'electron'
import { closePopup, isPopup, showPopup } from './popup'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const popups = () => BrowserWindow.getAllWindows().filter(isPopup)
const settle = () => new Promise(resolve => setTimeout(resolve, 150))

/** 자료를 열 때 뜨는 팝업이 하나만 뜨고, 포커스를 빼앗지 않고, 끌어서 옮길 수 있고, × 버튼으로만 닫히는지 확인한다. */
export async function checkPopup(win: BrowserWindow, menu: Menu) {
  const wasVisible = win.isVisible()
  const showWindow = win.show
  win.show = () => win.showInactive()
  try {
    win.showInactive()
    await showPopup({
      title: '<img src=x> 팀플 발표', summary: '서론 슬라이드를 채웠어요.',
      recent: { text: '논문을 보고 발표로 돌아왔어요.', labels: ['발표', '논문', '발표'] },
      stoppedAt: '12번 슬라이드를 편집하고 있었어요', next: '그래프 완성하기'
    })
    const [popup] = popups()
    assert(!!popup && popup.isVisible() && !win.isVisible(), 'Popup did not replace the window')
    assert(!popup.isFocused() && !popup.isFocusable() && popup.isAlwaysOnTop(), 'Popup can take the focus')
    const { text, images, fits } = await popup.webContents.executeJavaScript(`({ text: document.body.innerText,
      images: document.images.length, fits: document.body.getBoundingClientRect().height <= innerHeight + 1 })`)
    assert(images === 0 && fits && ['<img src=x> 팀플 발표', '서론 슬라이드', '논문을 보고', '발표 → 논문 → 발표', '12번 슬라이드', '그래프 완성하기'].every(part => text.includes(part)), 'Unexpected popup content')

    // 연달아 열어도 마지막 하나만 남는다. 요약이 없으면 그 줄을 빼고 보여 준다.
    await Promise.all([showPopup({ title: '하나' }), showPopup({ title: '둘', summary: null, next: ' ' })])
    assert(popups().length === 1 && BrowserWindow.getAllWindows().length === 2, 'More than one popup')
    const last: string = await popups()[0].webContents.executeJavaScript('document.body.innerText')
    assert(last.includes('둘') && !last.includes('먼저 할 일'), 'Unexpected last popup')

    // 내용은 창을 끄는 자리라 눌러도 닫히지 않는다. × 버튼을 누르면 닫히고 앱 창은 숨은 채로 있다.
    const click = (x: number, y: number) => {
      for (const type of ['mouseDown', 'mouseUp'] as const) popups()[0].webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
      return settle()
    }
    const { regions, x, y } = await popups()[0].webContents.executeJavaScript(`(() => {
      const button = document.querySelector('button')
      const box = button.getBoundingClientRect()
      return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2),
        regions: [document.documentElement, button].map(item => getComputedStyle(item).getPropertyValue('app-region')).join() }
    })()`)
    assert(regions === 'drag,no-drag' && popups()[0].isMovable(), `Popup cannot be dragged: ${regions}`)
    await click(30, 20)
    assert(popups().length === 1 && popups()[0].isVisible(), 'Click on the content closed the popup')
    await click(x, y)
    assert(!popups().length && !win.isVisible(), 'Close button did not close the popup')

    // 앱에서 고른 모드를 따라간다. 기본은 다크모드다.
    const background = async () => {
      await showPopup({ title: '셋' })
      return await popups()[0].webContents.executeJavaScript('getComputedStyle(document.documentElement).backgroundColor') as string
    }
    const toggleTheme = () => win.webContents.executeJavaScript(`document.querySelector('.controls .theme').click()`)
    assert(await background() === 'rgb(31, 33, 41)', 'Popup is not dark by default')
    await toggleTheme()
    assert(await background() === 'rgb(245, 245, 244)', 'Popup did not follow the light theme')
    await toggleTheme()
    assert(await background() === 'rgb(31, 33, 41)', 'Popup did not return to the dark theme')

    // 앱을 다시 열면 팝업 대신 앱 창이 나온다.
    menu.getMenuItemById('open')?.click()
    await settle()
    assert(!popups().length && win.isVisible(), 'Popup stayed after opening the app')
  } finally {
    closePopup()
    win.show = showWindow
    if (!wasVisible) win.hide()
  }
}
