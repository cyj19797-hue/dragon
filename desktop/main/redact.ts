// 서버(server/app/main.py)가 거절하는 주소, 경로, 인증정보를 보내기 전에 가린다.
// 서버보다 넓게 가리는 것은 괜찮지만 좁으면 분석이 거절된다.
const w = '\\p{L}\\p{N}_'
const patterns = [
  // 인증정보: 이름 뒤의 값은 어디까지인지 알 수 없어 줄 끝까지 가린다.
  '-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----[\\s\\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY-----|$)',
  '(?:\\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|secret|password|passwd)|비밀번호|인증\\s*토큰)["\']?\\s*[:=]\\s*\\S[^\\n]*',
  '\\bBearer\\s+[^\\s,;]+',
  `\\b(?:sk-[${w}-]{16,}|gh[pousr]_[${w}]{16,}|github_pat_[${w}]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16})`,
  `\\beyJ[${w}-]+\\.[${w}-]+\\.[${w}-]+`,
  // 주소와 경로
  // 폴더 이름에 공백이 있을 수 있어, 흔한 시작 위치의 경로는 같은 줄의 확장자까지 가린다.
  `(?:~|(?<![${w}.\\/)\\]%])\\/(?:Users|home|Volumes)|\\b[a-z]:)[\\\\/][^\\n,"'<>\`|)\\]]{0,200}?\\.[${w}]{1,8}(?![${w}])`,
  '\\b[a-z][a-z\\d+.-]*:\\/\\/[^\\s,"\'<>)\\]]*',
  '\\b(?:www\\.|mailto:)[^\\s,"\'<>)\\]]*',
  '\\b[a-z]:[\\\\/][^\\s,"\'<>)\\]]*',
  '\\\\\\\\[^\\s,"\'<>)\\]]*',
  '~\\/[^\\s,"\'<>`)\\]]*',
  // 글자나 숫자 바로 뒤의 /는 날짜나 단위(12/28, 9만/2인)로 본다.
  `(?<![${w}.\\/)\\]%])\\/[${w}.\\/~@+\\-][^\\s,"'<>\`)\\]]*`
].map(source => new RegExp(source, 'giu'))

export function redact(text: string) {
  let result = text
  let before
  // 한 곳을 가리면 붙어 있던 글자가 새로 규칙에 걸릴 수 있어 더 바뀌지 않을 때까지 가린다.
  do {
    before = result
    for (const pattern of patterns) result = result.replace(pattern, '[가림]')
  } while (result !== before)
  return result
}
