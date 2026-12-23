import { useState } from 'react'

const THEME_KEY = 'ieoon.theme'

/** 저장한 모드를 화면에 적용한다. 기본은 다크모드이고, 저장 공간을 쓸 수 없어도 다크모드로 보인다. */
export function applySavedTheme() {
  try {
    if (localStorage.getItem(THEME_KEY) === 'light') document.documentElement.dataset.theme = 'light'
  } catch { /* 다크모드로 둔다. */ }
}

/** 라이트모드와 다크모드를 바꾸는 버튼. 미니 팝업은 main/popup.ts가 <html data-theme>을 읽어 따라간다. */
export default function Theme({ hidden }: { hidden: boolean }) {
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === 'light')

  function toggle() {
    const theme = light ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    setLight(!light)
    try {
      localStorage.setItem(THEME_KEY, theme)
    } catch { /* 저장하지 못하면 앱을 켜 둔 동안만 적용한다. */ }
  }

  const label = light ? '다크모드로 바꾸기' : '라이트모드로 바꾸기'
  return <button className="quiet theme" hidden={hidden} aria-label={label} title={label} onClick={toggle}>
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={light
        ? 'M13.5 9.5A5.8 5.8 0 0 1 6.5 2.5a5.8 5.8 0 1 0 7 7z'
        : 'M10.8 8a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0zM8 1.2v1.3M8 13.5v1.3M1.2 8h1.3M13.5 8h1.3M3.2 3.2l.9.9M11.9 11.9l.9.9M3.2 12.8l.9-.9M11.9 4.1l.9-.9'} />
    </svg>
  </button>
}
