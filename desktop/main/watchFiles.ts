import { watch, type FSWatcher } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const settleMs = 300

/**
 * 등록한 파일이 저장되면 onSaved에 그 경로를 모아 알린다.
 * 편집기가 임시 파일로 바꿔치기해 저장해도 놓치지 않게 파일이 아니라 폴더를 본다.
 */
export function createFileWatcher(onSaved: (paths: string[]) => void) {
  const watchers = new Map<string, FSWatcher>()
  let registered = new Map<string, string>()
  const saved = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  // macOS는 같은 이름을 자모가 분리된 형태로 알려 줄 수 있다.
  const keyOf = (path: string) => path.normalize('NFC')

  function flush() {
    const paths = [...saved]
    saved.clear()
    if (paths.length) onSaved(paths)
  }

  function notice(folder: string, name: string | null) {
    const paths = name === null
      ? [...registered.values()].filter(path => dirname(path) === folder)
      : [registered.get(keyOf(join(folder, basename(name))))]
    for (const path of paths) if (path) saved.add(path)
    if (!saved.size) return
    // 저장 한 번에 여러 알림이 오므로 잠잠해진 뒤 한 번만 읽는다.
    clearTimeout(timer)
    timer = setTimeout(flush, settleMs)
  }

  function drop(folder: string) {
    watchers.get(folder)?.close()
    watchers.delete(folder)
  }

  /** 감시할 파일 목록을 바꾼다. 열지 못한 폴더는 다음 호출 때 다시 시도한다. */
  return function sync(paths: string[]) {
    registered = new Map(paths.map(path => [keyOf(path), path]))
    const folders = new Set(paths.map(path => dirname(path)))
    for (const folder of [...watchers.keys()]) if (!folders.has(folder)) drop(folder)
    for (const folder of folders) {
      if (watchers.has(folder)) continue
      try {
        const watcher = watch(folder, (_, name) => notice(folder, name))
        watcher.on('error', () => drop(folder))
        watchers.set(folder, watcher)
      } catch {
        console.warn('폴더의 변경을 감지하지 못해요. 창을 다시 활성화하면 재시도해요.')
      }
    }
  }
}
