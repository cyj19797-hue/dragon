import { shell } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { OpenResult } from '../shared/state'
import { documentOpener, resolveDocument, type Place } from './places'
import { resolveSourcePath } from './sourceFile'
import { showChromeTab } from './webAddress'
import { openWindowsApp } from './windows'

const run = promisify(execFile)
// 테스트가 실제 앱을 띄우지 않도록 바꿔 끼울 수 있게 둔다.
export const appLauncher = {
  open: async (bundle: string) => {
    if (process.platform === 'win32') await openWindowsApp(bundle)
    else await run('/usr/bin/open', ['-b', bundle], { timeout: 5000 })
  },
  openPage: async (bundle: string, url: string) => {
    if (!['https:', 'http:'].includes(new URL(url).protocol)) throw new Error('Unexpected address')
    if (await showChromeTab(bundle, url)) return
    if (process.platform === 'darwin') await run('/usr/bin/open', ['-b', bundle, url], { timeout: 5000 })
    else await shell.openExternal(url)
  }
}

/** 등록된 파일은 기본 앱으로, 문서는 쓰던 앱의 마지막 위치로 연다. 화면에는 경로나 원래 오류 대신 자료 ID만 돌려준다. */
export async function openSources(
  files: { id: string; path: string }[], apps: { id: string; bundle: string; url?: string }[],
  docs: { id: string; path: string; bundle: string; place?: Place }[], sourceIds: unknown,
  web: { id: string; bundle: string; url?: string }[] = []
): Promise<OpenResult> {
  if (!Array.isArray(sourceIds) || !sourceIds.length || !sourceIds.every(id => typeof id === 'string')) {
    throw new Error('열 자료를 골라 주세요.')
  }
  const result: OpenResult = { opened: [], failed: [] }
  for (const id of new Set<string>(sourceIds)) {
    try {
      const app = apps.find(item => item.id === id)
      if (app) {
        if (app.url) await appLauncher.openPage(app.bundle, app.url)
        else await appLauncher.open(app.bundle)
        result.opened.push(id)
        continue
      }
      const page = web.find(item => item.id === id)
      if (page) {
        // 주소에 물음표가 있던 페이지는 다른 화면이 열릴 수 있어 브라우저만 앞으로 가져온다.
        if (!page.url) await appLauncher.open(page.bundle)
        else await appLauncher.openPage(page.bundle, page.url)
        result.opened.push(id)
        continue
      }
      const doc = docs.find(item => item.id === id)
      if (doc) {
        // 등록한 뒤 다른 파일을 가리키는 링크로 바뀌었으면 열지 않는다.
        if (resolveDocument(doc.path) !== doc.path) throw new Error('Document was replaced')
        if (['darwin', 'win32'].includes(process.platform)) {
          await documentOpener.open(doc.path, doc.bundle, doc.place)
          // 이동하지 못해도 문서는 열렸다.
          if (doc.place) await documentOpener.go(doc.path, doc.bundle, doc.place).catch(() => {})
        } else {
          const message = await shell.openPath(doc.path)
          if (message) throw new Error(message)
        }
        result.opened.push(id)
        continue
      }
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
