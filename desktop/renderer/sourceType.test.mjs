import assert from 'node:assert/strict'
import test from 'node:test'
import { sourceType } from './sourceType.ts'

test('자료 배지는 실제 파일 형식을 쓰고, 모르면 확장자나 종류를 쓴다', () => {
  const label = (kind, ext) => sourceType({ kind, ext })
  assert.deepEqual(['pdf', 'xlsx', 'hwp', 'epub', 'constructor'].map(ext => label('doc', ext)), ['PDF', 'Excel', '한글', 'EPUB', 'CONSTRUCTOR'])
  assert.deepEqual(['csv', 'md', 'txt'].map(ext => label('file', ext)), ['CSV', 'Markdown', 'TXT'])
  assert.deepEqual(['file', 'web', 'app', 'doc'].map(kind => label(kind)), ['파일', '웹', '앱', '문서'])
})
