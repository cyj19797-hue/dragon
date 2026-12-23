import { symlinkSync } from 'node:fs'

/** 파일 링크를 만든다. Windows에서 권한이 없으면 false를 반환하고, 링크를 쓰는 검사만 건너뛴다. */
export function linkFile(target: string, path: string) {
  try {
    symlinkSync(target, path)
    return true
  } catch (error) {
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    console.warn('SKIP: 파일 링크를 만들 권한이 없어 링크 검사를 건너뛰어요.')
    return false
  }
}
