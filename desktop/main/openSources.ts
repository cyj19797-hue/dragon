import { shell } from 'electron'
import type { OpenResult } from '../shared/state'
import { resolveSourcePath } from './sourceFile'

/** 등록된 파일만 기본 앱으로 연다. 화면에는 경로나 원래 오류 대신 자료 ID만 돌려준다. */
export async function openSources(files: { id: string; path: string }[], sourceIds: unknown): Promise<OpenResult> {
  if (!Array.isArray(sourceIds) || !sourceIds.length || !sourceIds.every(id => typeof id === 'string')) {
    throw new Error('열 자료를 골라 주세요.')
  }
  const result: OpenResult = { opened: [], failed: [] }
  for (const id of new Set<string>(sourceIds)) {
    try {
      const file = files.find(item => item.id === id)
      if (!file) throw new Error('Unknown source')
      // 등록한 뒤 다른 종류의 파일로 바뀌었을 수 있어 열기 직전에 다시 확인한다.
      const message = await shell.openPath(resolveSourcePath(file.path))
      if (message) throw new Error(message)
      result.opened.push(id)
    } catch {
      result.failed.push(id)
    }
  }
  return result
}
