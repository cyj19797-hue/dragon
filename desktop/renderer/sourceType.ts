import type { WorkState } from '../shared/state'

type Source = WorkState['sources'][number]

const KINDS: Record<Source['kind'], string> = { file: '파일', web: '웹', app: '앱', doc: '문서' }
const TYPES: Record<string, string> = {
  pdf: 'PDF', csv: 'CSV', txt: 'TXT', md: 'Markdown',
  xlsx: 'Excel', xls: 'Excel', xlsm: 'Excel', docx: 'Word', doc: 'Word', pptx: 'PowerPoint', ppt: 'PowerPoint',
  hwp: '한글', hwpx: '한글', cell: '한셀', show: '한쇼', numbers: 'Numbers', key: 'Keynote', pages: 'Pages'
}

/** 자료 배지의 글. 모르는 확장자는 대문자로 그대로 보이고, 확장자가 없으면 자료의 종류를 쓴다. */
export const sourceType = ({ kind, ext }: Pick<Source, 'kind' | 'ext'>) =>
  ext ? Object.hasOwn(TYPES, ext) ? TYPES[ext] : ext.toUpperCase() : KINDS[kind]
