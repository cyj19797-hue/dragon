import type { ArchiveGroup, Category } from '../shared/archive'

// 파일철을 꺼내기 전에도 탭의 그림으로 분류를 찾을 수 있다.
const icons: Record<Category, string> = {
  학업: 'M1 9l11-5 11 5-11 5z M5 11v6q7 5 14 0v-6 M22 10v7',
  업무: 'M3 7h18v13H3z M8 7V4h8v3 M3 11q9 5 18 0 M12 13v2',
  여행: 'M3 10l7 1 8-8q3-2 3 2l-6 8 1 8-2 1-4-7-5 3-2-1 3-4-4-2z',
  쇼핑: 'M5 8h14l2 13H3z M9 11V6a3 3 0 0 1 6 0v5',
  생활: 'M2 11l10-9 10 9 M5 9v12h5v-7h4v7h5V9',
  기타: 'M5 12h1 M12 12h1 M19 12h1'
}

export function folderName(key: string, monthly: boolean) {
  if (!monthly) return key || '미분류'
  if (!key) return '날짜 모름'
  const [year, month] = key.split('-')
  return `${year}년 ${Number(month)}월`
}

interface Props {
  groups: ArchiveGroup[]
  monthly: boolean
  total: number
  onOpen: (key: string) => void
}

const colors = ['#e4b668', '#9dc881', '#409c72', '#167453', '#f2c456', '#e38950', '#a59d83']

export default function ArchiveBox({ groups, monthly, total, onOpen }: Props) {
  return <svg className="archive-box" viewBox="0 0 500 370" role="group" aria-label="보관 파일철"
    stroke="#27291f" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round">
    <defs>
      <pattern id="cardboard" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
        <circle cx="2" cy="2" r=".85" fill="#302114" stroke="none" />
      </pattern>
      <linearGradient id="kraft" x2="1" y2="1">
        <stop stopColor="#daca9d" /><stop offset="1" stopColor="#bea67c" />
      </linearGradient>
      <linearGradient id="paper" x2="0" y2="1">
        <stop stopColor="#fff8c7" stopOpacity=".14" /><stop offset=".48" stopColor="#382610" stopOpacity=".16" />
      </linearGradient>
      <clipPath id="box-opening">
        <path d="M22 0H478V154L338 264 22 220Z" />
      </clipPath>
    </defs>
    <path d="M15 319l322 46 154-117-318-41Z" fill="#413422" stroke="none" opacity=".12" />
    <path d="M22 220L162 110 478 154 338 264Z" fill="#594c38" />
    <path d="M22 220L162 110V219Z" fill="#958061" />
    <g clipPath="url(#box-opening)">
      {groups.map(({ key, items }, index) => {
        const depth = groups.length === 1 ? .5 : index / (groups.length - 1)
        const tab = 12 + 186 * depth
        const outline = `M0 8Q0 0 8 0H${tab}q5 0 8-6l6-12q2-5 8-5h34q6 0 8 5l6 12q3 6 8 6H284q8 0 8 8v230H0Z`
        const name = folderName(key, monthly)
        const ink = index === 2 || index === 3 ? '#fff9df' : '#302d20'
        const edge = `hsl(from ${colors[index]} h calc(s * .8) calc(l * .67))`
        return <g key={key} className="archive-folder" data-group={key} role="button" tabIndex={0}
          aria-label={`${name} ${items.length}건`} transform={`translate(${35 + 120 * depth} ${197 - 96 * depth}) skewY(8)`}
          onClick={() => onOpen(key)} onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onOpen(key)
            }
          }}>
          {/* 그림만 위로 올리고 마우스 영역은 원래 자리에 둬서 양방향으로 넘길 수 있게 한다. */}
          <path d={outline} fill="transparent" stroke="none" />
          <g className="folder-paper" pointerEvents="none" stroke={edge}>
            <path d={outline} transform="translate(3 1)" fill={edge} />
            <path d={outline} fill={colors[index]} />
            <path d={outline} fill="url(#paper)" stroke="none" />
            {monthly || !key
              ? <text x={tab + 39} y="-4" textAnchor="middle" fill={ink} stroke="none" fontWeight="700">{monthly && key ? key.slice(5) : '?'}</text>
              : <path transform={`translate(${tab + 29} -21) scale(.84)`} fill="none" stroke={ink}
                strokeWidth={key === '기타' ? 4 : 2} d={icons[key as Category]} />}
            <g className="folder-label" fill={ink} stroke="none">
              <text x="21" y="48" fontSize="32" fontWeight="800" letterSpacing="-1">{name}</text>
              <text x="269" y="46" textAnchor="end" fontSize="18" fontWeight="600">{items.length}건</text>
            </g>
          </g>
        </g>
      }).reverse()}
    </g>
    <g aria-hidden="true">
      <path d="M338 264L478 154V244L338 354Z" fill="#826b50" />
      <path d="M338 264L478 154V244L338 354Z" fill="url(#cardboard)" opacity=".46" stroke="none" />
      <g transform="translate(22 220) skewY(8)">
        <rect width="316" height="90" fill="url(#kraft)" />
        <rect width="316" height="90" fill="url(#cardboard)" opacity=".15" stroke="none" />
        <rect x="109" y="16" width="98" height="18" rx="9" fill="#604e36" />
        <rect x="112" y="21" width="92" height="11" rx="5" fill="#413725" stroke="none" />
        <rect x="85" y="45" width="146" height="30" rx="3" fill="#fff6da" strokeWidth="1.7" />
        <path d="M94 60h15m98 0h15" strokeWidth="1.5" />
        <text x="158" y="66" textAnchor="middle" stroke="none" fill="#302d20" fontWeight="700">총 {total}건</text>
      </g>
    </g>
  </svg>
}
