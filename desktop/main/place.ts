/** 문서에서 마지막으로 보거나 편집하던 곳. */
export interface Place {
  unit: 'slide' | 'page' | 'sheet'
  at: number
  /** 전체 개수. */
  of?: number
  /** 시트 이름. */
  name?: string
}

export const isPlace = (value: unknown): value is Place => {
  const place = value as Place | null
  return typeof place === 'object' && place !== null && ['slide', 'page', 'sheet'].includes(place.unit) &&
    Number.isSafeInteger(place.at) && place.at > 0 && (place.of === undefined || Number.isSafeInteger(place.of)) &&
    (place.name === undefined || typeof place.name === 'string')
}

/** 화면과 AI에 보여 줄 말. 예: 7번 슬라이드 (전체 12장) */
export function describePlace({ unit, at, of, name }: Place) {
  if (unit === 'sheet') return name ? `‘${name}’ 시트` : `${at}번째 시트`
  const total = of && of >= at ? ` (전체 ${of}${unit === 'slide' ? '장' : '쪽'})` : ''
  return unit === 'slide' ? `${at}번 슬라이드${total}` : `${at}쪽${total}`
}

/** 웹페이지에서 보던 스크롤 위치와 그때의 페이지 길이. */
export interface Scroll {
  y: number
  height: number
}
export const isScroll = (value: unknown): value is Scroll => {
  const { y, height } = (value ?? {}) as Scroll
  return [y, height].every(size => Number.isSafeInteger(size) && size >= 0 && size < 1e8) && height > 0
}
