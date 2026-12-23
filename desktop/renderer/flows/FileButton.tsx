export interface Files {
  pick: () => void
  /** 추천 목록에서 고른 파일을 등록한다. */
  add: (ids: string[]) => void
  picking: boolean
  error: string
  paused: boolean
}

export default function FileButton({ pick, picking, error, paused, primary }: Files & { primary?: boolean }) {
  return <>
    <button className={primary ? 'primary' : undefined} disabled={picking || paused} onClick={pick}
      title={paused ? '기록을 재개하면 파일을 고를 수 있어요.' : undefined}
      aria-describedby={error ? 'files-error' : undefined}>{picking ? '등록하는 중' : '파일 선택'}</button>
    {error && <p id="files-error" className="error" role="alert">{error}</p>}
  </>
}
