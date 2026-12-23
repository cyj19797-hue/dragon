import { useState } from 'react'
import { MAX_PINS } from './workList'

const PIN_KEY = 'ieoon.pins'

// 저장 공간을 쓸 수 없어도 고정하지 않은 채로 보인다.
function savedPins(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PIN_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** 고정한 작업의 ID를 고정한 순서대로 준다. 첫 화면과 연 작업이 함께 쓴다. 지운 작업은 뺀다. */
export function usePins(works: { id: string }[]) {
  const [saved, setSaved] = useState(savedPins)
  const pins = saved.filter(pin => works.some(({ id }) => id === pin))

  function toggle(id: string) {
    const next = pins.includes(id) ? pins.filter(pin => pin !== id) : [...pins, id]
    setSaved(next)
    try {
      localStorage.setItem(PIN_KEY, JSON.stringify(next))
    } catch { /* 저장하지 못하면 앱을 켜 둔 동안만 고정한다. */ }
  }
  return { pins, toggle }
}

/** 작업을 첫 화면 맨 앞에 고정하는 핀. */
export default function Pin({ id, title, pins, onToggle }: { id: string; title: string; pins: string[]; onToggle: (button: HTMLButtonElement) => void }) {
  const pinned = pins.includes(id)
  const full = !pinned && pins.length >= MAX_PINS
  return <button className="pin" aria-pressed={pinned} aria-label={`${title} 앞에 고정`} disabled={full}
    title={full ? `${MAX_PINS}개까지 고정할 수 있어요.` : pinned ? '고정 풀기' : '앞에 고정'}
    onClick={event => onToggle(event.currentTarget)}>
    <svg width="16" height="16" viewBox="0 0 16 16" fill={pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5.5 1.5h5M6.5 1.5v5L4 9.5h8L9.5 6.5v-5M8 9.5v5" /></svg>
  </button>
}
