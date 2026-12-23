// PDF 분석은 별도 프로세스에서 한다. 손상된 파일 때문에 멈추거나 꺼져도 앱은 그대로다.
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import type { PdfLine, PdfPages } from './pdfText'

const maxLines = 60
const packageDir = dirname(createRequire(__filename).resolve('pdfjs-dist/package.json'))

// pdf.js는 Electron의 하위 프로세스를 브라우저로 본다. 파일을 Node 방식으로 읽게 한다.
Object.defineProperty(process, 'type', { value: 'browser' })

async function read(path: string, wanted: number[]): Promise<PdfPages> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({
    data: new Uint8Array(await readFile(path)), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0,
    // 한글 PDF가 쓰는 글자표. 인터넷에서 받지 않고 함께 설치된 파일을 쓴다.
    cMapUrl: join(packageDir, 'cmaps') + sep, cMapPacked: true, standardFontDataUrl: join(packageDir, 'standard_fonts') + sep
  } as Parameters<typeof pdfjs.getDocument>[0])
  try {
    const pdf = await task.promise
    const pages: PdfPages['pages'] = {}
    for (const at of new Set(wanted)) {
      if (at < 1 || at > pdf.numPages) continue
      const { items } = await (await pdf.getPage(at)).getTextContent()
      const lines: PdfLine[] = []
      let text = ''
      let size = 0
      const push = () => {
        if (text.trim() && lines.length < maxLines) lines.push({ text: text.trim().slice(0, 300), size: Math.round(size * 10) / 10 })
        text = ''
        size = 0
      }
      for (const item of items) {
        if (!('str' in item)) continue
        text += item.str
        if (item.str.trim()) size = Math.max(size, item.height)
        if (item.hasEOL) push()
      }
      push()
      pages[at] = lines
    }
    return { count: pdf.numPages, pages }
  } finally {
    await task.destroy()
  }
}

process.parentPort.on('message', ({ data }: { data: { id: number; path: string; pages: number[] } }) => {
  // 오류에는 경로나 내용이 들어 있을 수 있어 실패했다는 것만 알린다.
  read(data.path, data.pages).then(
    result => process.parentPort.postMessage({ id: data.id, result }),
    () => process.parentPort.postMessage({ id: data.id }))
})
