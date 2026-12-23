import { shell } from 'electron'
import { spawn } from 'node:child_process'
import { readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, parse } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import type { Sample } from './activity'
import { isPlace, type Place } from './place'

/** Windows에는 번들 ID가 없어 실행 파일 이름으로 앱을 구분한다. 예: win.chrome */
const prefix = 'win.'
const timeoutMs = 8000
/** 처음에는 PowerShell이 준비되는 시간까지 기다린다. PC가 바쁘면 몇 초가 걸린다. */
const firstTimeoutMs = 30_000

// 한 줄을 받을 때마다 한 줄로 답한다. 앱이 꺼지면 입력이 끊겨 스스로 끝난다.
// 요청은 UTF-8 JSON을 base64로 바꿔 보내므로 값이 명령으로 실행되지 않는다.
const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Data
Add-Type -Namespace Ieoon -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr c, string k, string t);
[DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint id, ref Guid iid, [MarshalAs(UnmanagedType.IDispatch)] out object o);
public static object Native(IntPtr h) {
  var iid = new Guid("00020400-0000-0000-C000-000000000046");
  object found;
  return AccessibleObjectFromWindow(h, 0xFFFFFFF0, ref iid, out found) == 0 ? found : null;
}
'@
$chromium = 'chrome', 'chromium', 'msedge', 'whale', 'brave', 'vivaldi', 'opera'
$root = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ClassNameProperty), 'BrowserRootView'

$webPage = ''
$blocked = @{}
$blockedFor = ''
$webUntil = [DateTime]::MinValue
function New-Condition($property, $value) {
  New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::$property), $value
}
$inside = [Windows.Automation.TreeScope]::Descendants
$edit = New-Condition 'ControlTypeProperty' ([Windows.Automation.ControlType]::Edit)

function Read-Value($element) {
  $pattern = $null
  if ($element.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) { $pattern.Current.Value }
}

# 쪽 번호 칸 바로 뒤에 있는 전체 쪽수를 읽는다. 예: '/ 5', 'of 5'
function Read-Total($element) {
  $next = $element
  foreach ($step in 1..2) {
    $next = [Windows.Automation.TreeWalker]::ControlViewWalker.GetNextSibling($next)
    if (-not $next) { return $null }
    if ($next.Current.Name -match '^(?:/|of)?\\s*(\\d+)$') { return [int]$Matches[1] }
  }
  # 아무것도 돌려주지 않으면 JSON에 빈 객체가 들어간다.
  $null
}

# 막 켜진 Excel은 실행 중인 앱 목록에 없을 수 있어 창에서 바로 연결한다.
function Get-Excel($h) {
  $desk = [Ieoon.Win]::FindWindowEx($h, [IntPtr]::Zero, 'XLDESK', [NullString]::Value)
  $view = [Ieoon.Win]::FindWindowEx($desk, [IntPtr]::Zero, 'EXCEL7', [NullString]::Value)
  if ($desk -ne [IntPtr]::Zero -and $view -ne [IntPtr]::Zero) { [Ieoon.Win]::Native($view) }
}

# 열린 문서의 경로와 위치만 읽고 내용은 읽지 않는다. 앱이 바쁘거나 알려 주지 않으면 없는 것으로 본다.
function Read-Document($name, $h, $title) {
  try {
    if ($name -eq 'powerpnt') {
      $app = [Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application')
      $deck = $app.ActivePresentation
      $at = if ($app.SlideShowWindows.Count) { $app.SlideShowWindows.Item(1).View.Slide.SlideIndex } else { $app.ActiveWindow.View.Slide.SlideIndex }
      return @{ path = $deck.FullName; place = @{ unit = 'slide'; at = $at; of = $deck.Slides.Count } }
    }
    if ($name -eq 'excel') {
      $window = Get-Excel $h
      $sheet = $window.ActiveSheet
      $book = $sheet.Parent
      return @{ path = $book.FullName; place = @{ unit = 'sheet'; at = $sheet.Index; of = $book.Sheets.Count; name = $sheet.Name } }
    }
    if ($name -eq 'hshow') {
      foreach ($label in [Windows.Automation.AutomationElement]::FromHandle($h).FindAll($inside, (New-Condition 'ClassNameProperty' 'Label'))) {
        if ($label.Current.Name -match '^(?:슬라이드|Slide) (\\d+)\\s*/\\s*(\\d+)$') { return @{ place = @{ unit = 'slide'; at = [int]$Matches[1]; of = [int]$Matches[2] } } }
      }
    }
    if ($name -eq 'hpdf') {
      $bar = [Windows.Automation.AutomationElement]::FromHandle($h).FindFirst($inside, (New-Condition 'ClassNameProperty' 'StatusBarImpl'))
      $box = $bar.FindFirst($inside, $edit)
      return @{ place = @{ unit = 'page'; at = [int]$box.Current.Name; of = Read-Total $box } }
    }
    if ($chromium -contains $name -and ($script:webPage -ne "$h|$title" -or [DateTime]::UtcNow -gt $script:webUntil)) {
      # PDF의 제목은 파일 이름과 다를 수 있어 주소로 구분한다. 웹 주소는 돌려주지도 저장하지도 않는다.
      $window = [Windows.Automation.AutomationElement]::FromHandle($h)
      $address = Read-Value ($window.FindFirst($inside, (New-Condition 'ClassNameProperty' 'OmniboxViewViews')))
      if ($address -notmatch '^(?:file:///)?[a-z]:/[^?]*\\.pdf(?:#.*)?$') {
        # 같은 웹 페이지를 보는 동안에는 30초마다만 다시 확인한다. 여는 중이면 주소가 비어 있다.
        if ($address) { $script:webPage = "$h|$title"; $script:webUntil = [DateTime]::UtcNow.AddSeconds(30) }
        return @{}
      }
      # 이름까지 조건에 넣으면 Edge가 찾지 못한다.
      $box = $window.FindAll($inside, $edit) | Where-Object { $_.Current.Name -in '페이지 번호', 'Page number' } | Select-Object -First 1
      if (-not $box) { return @{ path = $address } }
      return @{ path = $address; place = @{ unit = 'page'; at = [int](Read-Value $box); of = Read-Total $box } }
    }
  } catch { }
  @{}
}

# 방금 연 문서가 준비됐으면 그 위치로 옮긴다. 다른 문서는 건드리지 않는다.
function Move-Document($ask) {
  $isOurs = { param($item) $item.FullName -eq $ask.path -or ($item.FullName -like 'http*' -and $item.Name -eq $ask.file) }
  try {
    if ($ask.name -eq 'powerpnt') {
      $app = [Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application')
      foreach ($deck in $app.Presentations) {
        if (-not (& $isOurs $deck) -or -not $deck.Windows.Count) { continue }
        if ($ask.at -gt $deck.Slides.Count) { return 'gone' }
        $deck.Windows.Item(1).Activate()
        $deck.Windows.Item(1).View.GotoSlide([int]$ask.at)
        return 'ok'
      }
    }
    if ($ask.name -eq 'excel') {
      $books = foreach ($process in Get-Process excel -ErrorAction SilentlyContinue) {
        $window = Get-Excel $process.MainWindowHandle
        if ($window) { $window.Application.Workbooks }
      }
      foreach ($book in $books) {
        if (-not (& $isOurs $book)) { continue }
        # 시트 순서가 바뀌었을 수 있어 이름으로 먼저 찾는다.
        $sheet = $book.Sheets | Where-Object { $ask.sheet -and $_.Name -eq $ask.sheet } | Select-Object -First 1
        if (-not $sheet -and $ask.at -le $book.Sheets.Count) { $sheet = $book.Sheets.Item([int]$ask.at) }
        if (-not $sheet) { return 'gone' }
        $book.Activate()
        $sheet.Activate()
        return 'ok'
      }
    }
  } catch { }
  'wait'
}

function Find-App($name) {
  $running = Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
  if ($running) { return $running.Path }
  foreach ($hive in 'HKCU:', 'HKLM:') {
    $entry = Get-Item -LiteralPath "$hive\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$name.exe" -ErrorAction SilentlyContinue
    if ($entry -and $entry.GetValue('')) { return $entry.GetValue('').Trim('"') }
  }
  $links = New-Object -ComObject WScript.Shell
  foreach ($folder in 'Programs', 'CommonPrograms') {
    foreach ($link in Get-ChildItem -LiteralPath ([Environment]::GetFolderPath($folder)) -Filter *.lnk -Recurse -ErrorAction SilentlyContinue) {
      $target = $links.CreateShortcut($link.FullName).TargetPath
      if ([IO.Path]::GetFileName($target) -eq "$name.exe") { return $target }
    }
  }
}

# 주소가 제외한 사이트인지 이 프로세스 안에서만 본다. 주소는 돌려주지 않는다. 확인하지 못했으면 읽지 않아야 하는 창으로 본다.
function Test-Open($h, $title, $sites) {
  $joined = $sites -join ' '
  if ($script:blockedFor -ne $joined -or $script:blocked.Count -gt 500) { $script:blocked = @{}; $script:blockedFor = $joined }
  $box = [Windows.Automation.AutomationElement]::FromHandle($h).FindFirst($inside, (New-Condition 'ClassNameProperty' 'OmniboxViewViews'))
  # 주소를 입력하는 중이면 지금 페이지의 주소가 아니다.
  if (-not $box -or $box.Current.HasKeyboardFocus) { return $false }
  $address = Read-Value $box
  if (-not $address) { return $false }
  if ($address -notmatch '^(?:file:///)?[a-z]:/') {
    $site = (($address -replace '^[a-z][a-z0-9+.\\-]*://', '') -split '[/?#]')[0] -replace '^.*@', '' -replace ':\\d+$', '' -replace '\\.$', ''
    foreach ($item in $sites) {
      if ($site -eq $item -or $site.EndsWith(".$item", [StringComparison]::OrdinalIgnoreCase)) { $script:blocked["$h|$title"] = $true; return $false }
    }
  }
  # 다른 주소로 옮기는 동안에는 제목이 아직 앞 페이지의 것이다.
  -not $script:blocked["$h|$title"]
}

function Read-Front($excluded, $window, $sites) {
  $h = if ($window) { [IntPtr][int64]$window } else { [Ieoon.Win]::GetForegroundWindow() }
  $id = [uint32]0
  [void][Ieoon.Win]::GetWindowThreadProcessId($h, [ref]$id)
  if (-not $id) { return $null }
  $process = [Diagnostics.Process]::GetProcessById([int]$id)
  $name = $process.ProcessName.ToLowerInvariant()
  foreach ($item in $excluded) { if ("${prefix}$name".StartsWith($item)) { return $null } }
  if ($chromium -contains $name) {
    # 시크릿 창은 제목에 표시가 없어 접근성 이름으로 구분한다. 확인하지 못하면 읽지 않는다.
    $view = [Windows.Automation.AutomationElement]::FromHandle($h).FindFirst([Windows.Automation.TreeScope]::Children, $root)
    if (-not $view -or -not $view.Current.Name -or $view.Current.Name -match '시크릿|Incognito|InPrivate|Private') { return $null }
  }
  $text = New-Object Text.StringBuilder 1024
  [void][Ieoon.Win]::GetWindowText($h, $text, 1024)
  if ($sites -and $chromium -contains $name) {
    if (-not (Test-Open $h $text.ToString() $sites)) { return $null }
    $after = New-Object Text.StringBuilder 1024
    [void][Ieoon.Win]::GetWindowText($h, $after, 1024)
    if ($after.ToString() -cne $text.ToString()) { return $null }
    $checked = $true
  }
  $app = ''
  try { $app = $process.MainModule.FileVersionInfo.FileDescription } catch { }
  if (-not $app) { $app = $process.ProcessName }
  $document = Read-Document $name $h $text.ToString()
  @{ name = $name; app = ($app.Trim() -replace '\\.exe$', ''); title = $text.ToString(); path = $document.path; place = $document.place; checked = [bool]$checked }
}

function Search-Index($home_, $condition) {
  $connection = New-Object Data.OleDb.OleDbConnection "Provider=Search.CollatorDSO;Extended Properties='Application=Windows'"
  try {
    $connection.Open()
    $command = $connection.CreateCommand()
    $scope = $home_.Replace('\\', '/').Replace("'", "''")
    $command.CommandText = "SELECT TOP 500 System.ItemUrl FROM SYSTEMINDEX WHERE SCOPE='file:$scope' AND ($condition)"
    $reader = $command.ExecuteReader()
    while ($reader.Read()) { ([string]$reader[0]) -replace '^file:', '' -replace '/', '\\' }
  } finally { $connection.Dispose() }
}

function Join-Names($column, $values) {
  ($values | ForEach-Object { "$column = '" + ([string]$_).Replace("'", "''") + "'" }) -join ' OR '
}

function Open-App($name) {
  $running = Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($running) {
    $h = $running.MainWindowHandle
    if ([Ieoon.Win]::IsIconic($h)) { [void][Ieoon.Win]::ShowWindow($h, 9) }
    # 뒤에서 도는 프로세스는 창을 앞으로 가져올 수 없어, 지금 앞에 있는 창의 입력에 잠시 붙는다.
    $id = [uint32]0
    $front = [Ieoon.Win]::GetWindowThreadProcessId([Ieoon.Win]::GetForegroundWindow(), [ref]$id)
    $self = [Ieoon.Win]::GetCurrentThreadId()
    [void][Ieoon.Win]::AttachThreadInput($self, $front, $true)
    try { [void][Ieoon.Win]::SetForegroundWindow($h) } finally { [void][Ieoon.Win]::AttachThreadInput($self, $front, $false) }
    return
  }
  foreach ($hive in 'HKCU:', 'HKLM:') {
    if (Test-Path -LiteralPath "$hive\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$name.exe") { Start-Process "$name.exe"; return }
  }
  $links = New-Object -ComObject WScript.Shell
  foreach ($folder in 'Programs', 'CommonPrograms') {
    foreach ($link in Get-ChildItem -LiteralPath ([Environment]::GetFolderPath($folder)) -Filter *.lnk -Recurse -ErrorAction SilentlyContinue) {
      if ([IO.Path]::GetFileName($links.CreateShortcut($link.FullName).TargetPath) -eq "$name.exe") { Start-Process -FilePath $link.FullName; return }
    }
  }
  $found = Get-Command "$name.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $found) { throw 'Unknown app' }
  Start-Process -FilePath $found.Source
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $answer = @{ ok = $true; value = $null }
  try {
    $ask = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
    if ($ask.command -eq 'front') { $answer.value = Read-Front $ask.excluded $ask.window $ask.sites }
    elseif ($ask.command -eq 'named') { $answer.value = @(Search-Index $ask.home (Join-Names 'System.FileName' $ask.names)) }
    elseif ($ask.command -eq 'recent') {
      $since = [DateTime]::UtcNow.AddDays(-7).ToString('yyyy-MM-dd HH:mm:ss')
      $answer.value = @(Search-Index $ask.home ('(' + (Join-Names 'System.FileExtension' $ask.extensions) + ") AND System.DateModified >= '$since'"))
    }
    elseif ($ask.command -eq 'started') {
      $answer.value = @(Get-CimInstance Win32_Process -Filter "Name = '$($ask.name).exe'" -Property CommandLine | ForEach-Object { [string]$_.CommandLine })
    }
    elseif ($ask.command -eq 'open') { Open-App $ask.name }
    elseif ($ask.command -eq 'openWith') {
      $app = Find-App $ask.name
      if ($app -and (Test-Path -LiteralPath $app)) { Start-Process -FilePath $app -ArgumentList ('"' + $ask.target + '"'); $answer.value = $true }
    }
    elseif ($ask.command -eq 'go') { $answer.value = Move-Document $ask }
    else { throw 'Unknown command' }
  } catch { $answer = @{ ok = $false } }
  [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 4 $answer))
  # 문서 앱을 붙잡고 있으면 사용자가 닫아도 끝나지 않는다.
  if ($ask.command -eq 'go' -or $ask.command -eq 'front') { [GC]::Collect(); [GC]::WaitForPendingFinalizers() }
}`

interface Helper {
  ask: (request: object) => Promise<unknown>
}
let helper: Helper | undefined

/** 요청을 하나씩 보낸다. 답이 없으면 프로세스를 버리고 다음 요청 때 새로 띄운다. */
function startHelper(): Helper {
  const path = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const child = spawn(path, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  let settle: ((line: string | null) => void) | undefined
  let queue: Promise<unknown> = Promise.resolve()
  let ended = false
  let ready = false
  const self: Helper = {
    ask(request) {
      const result = queue.then(() => new Promise<unknown>((resolve, reject) => {
        if (ended) return reject(new Error('Helper is not running'))
        const timer = setTimeout(end, ready ? timeoutMs : firstTimeoutMs)
        settle = line => {
          settle = undefined
          ready = true
          clearTimeout(timer)
          try {
            const answer = JSON.parse(line ?? 'null') as { ok: boolean; value?: unknown } | null
            if (answer?.ok) resolve(answer.value)
            else reject(new Error('Helper failed'))
          } catch (error) {
            reject(error)
          }
        }
        child.stdin.write(`${Buffer.from(JSON.stringify(request)).toString('base64')}\n`)
      }))
      queue = result.catch(() => {})
      return result
    }
  }
  function end() {
    if (ended) return
    ended = true
    if (helper === self) helper = undefined
    child.kill()
    settle?.(null)
  }
  child.on('error', end)
  child.on('exit', end)
  child.stdin.on('error', end)
  createInterface({ input: child.stdout }).on('line', line => settle?.(line))
  return self
}

const ask = (request: object) => (helper ??= startHelper()).ask(request)
const askPaths = async (request: object) => {
  const value = await ask({ ...request, home: homedir() })
  return Array.isArray(value) ? value.filter((path): path is string => typeof path === 'string') : []
}

const isLocal = (path: string) => /^[a-z]:[\\/]/i.test(path)

export const recentFolder = () => join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Recent')

/** Windows가 최근 문서로 남긴 바로가기. 바로가기의 수정 시각이 마지막으로 연 시각이다. */
export function readRecentLinks(folder: string, wanted: (name: string, openedAt: Date) => boolean) {
  const found: { path: string; openedAt: Date }[] = []
  let names: string[] = []
  try {
    names = readdirSync(folder).filter(name => name.toLowerCase().endsWith('.lnk'))
  } catch { /* 최근 문서를 끈 PC에는 폴더가 없을 수 있다. */ }
  for (const name of names) {
    try {
      const file = join(folder, name)
      const openedAt = statSync(file).mtime
      if (!wanted(name.slice(0, -4), openedAt)) continue
      const path = shell.readShortcutLink(file).target
      if (path) found.push({ path, openedAt })
    } catch { /* 깨졌거나 파일이 아닌 바로가기는 건너뛴다. */ }
  }
  return found
}

// 탐색기에서 확장자를 숨기면 창 제목에도 확장자가 없다. 앱이 여는 종류로만 찾는다.
const extensionsByApp: Record<string, string[]> = {
  notepad: ['txt', 'md', 'csv'], excel: ['xlsx', 'xls', 'xlsm', 'csv'], winword: ['docx', 'doc'], powerpnt: ['pptx', 'ppt'],
  hwp: ['hwp', 'hwpx'], hcell: ['cell', 'xlsx', 'xls', 'csv'], hshow: ['show', 'pptx', 'ppt'], acrobat: ['pdf'], acrord32: ['pdf'], sumatrapdf: ['pdf']
}
const browserNames = /^(?:chrome|chromium|msedge|whale|brave|vivaldi|opera|firefox|zen|arc)$/

/** 창 제목에서 열린 파일 이름의 후보를 만든다. 웹 페이지 제목은 파일 이름처럼 보여도 쓰지 않는다. */
export function fileNames(name: string, title: string): string[] {
  if (browserNames.test(name)) return []
  const text = title.normalize('NFC').replace(/^[●•*\s]+/, '').trim()
  // 한컴오피스는 파일 이름 뒤에 폴더를 붙인다. 예: '보고서.hwp [C:\\문서\\] - 한글'
  const hancom = /^(.+?)\s*\[([a-z]:\\[^\]]*)\]/i.exec(text)
  if (hancom) return [join(hancom[2], hancom[1])]
  const parts = text.split(/\s+[-–—]\s+/)
  // 파일 이름에도 ' - '가 들어갈 수 있어 긴 것부터 모두 후보로 둔다.
  const heads = parts.map((_, at) => text.split(/(\s+[-–—]\s+)/).slice(0, (parts.length - at) * 2 - 1).join('')
    .replace(/\s*\[[^\]]*\]$/, '').replace(/[●•*\s]+$/, ''))
  const known = extensionsByApp[name] ?? []
  return [...new Set(heads.flatMap(head => {
    if (!head || head.length > 200) return []
    if (/\.[a-z\d]{1,5}$/i.test(head) && (isAbsolute(head) || !/[\\/:*?"<>|]/.test(head))) return [head]
    return /[\\/:*?"<>|]/.test(head) ? [] : known.map(extension => `${head}.${extension}`)
  }))]
}

/** 앱을 띄울 때 함께 받은 파일 중 이름이 맞는 것만 고른다. 나머지 실행 인자는 쓰지 않는다. */
export function pathsIn(commands: string[], names: string[]) {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return commands.flatMap(command => names.flatMap(name =>
    command.normalize('NFC').match(new RegExp(`[a-z]:\\\\(?:[^"<>|?*:]*\\\\)?${escape(name)}(?=["\\s]|$)`, 'gi')) ?? []))
}

/** 색인과 실행 인자에서 후보를 찾는다. 색인이 꺼져 있어도 나머지로 찾는다. */
async function searchNamed(app: string, names: string[]) {
  const indexed = await askPaths({ command: 'named', names }).catch(() => [])
  const started = isAppName(app) ? await askPaths({ command: 'started', name: app }).catch(() => []) : []
  return [...indexed, ...pathsIn(started, names)]
}

// 와일드카드나 경로가 섞인 이름은 다른 프로그램을 가리킬 수 있다.
const isAppName = (name: string) => /^[\p{L}\p{N}_. +()-]+$/u.test(name) && !name.includes('..')

/** 창 제목과 이름이 같은 파일이 하나뿐일 때만 그 위치를 돌려준다. 여러 개면 어느 파일인지 알 수 없다. */
export async function findOpenFile(name: string, title: string, folder = recentFolder(), named = searchNamed) {
  const names = fileNames(name, title)
  if (!names.length) return undefined
  const key = (value: string) => value.normalize('NFC').toLowerCase()
  const wanted = new Set(names.map(key))
  const stems = names.map(item => key(parse(item).name))
  const paths = [
    ...names.filter(item => isAbsolute(item)),
    ...readRecentLinks(folder, link => stems.some(stem => key(link).startsWith(stem))).map(({ path }) => path),
    ...await named(name, names.filter(item => !isAbsolute(item))).catch(() => [])
  ]
  const found = new Set<string>()
  for (const path of paths) {
    // 네트워크 주소는 확인하는 것만으로 그 서버에 접속하므로 이 PC의 드라이브만 본다.
    if (!isLocal(path)) continue
    try {
      if (!wanted.has(key(path)) && !wanted.has(key(basename(path)))) continue
      const real = realpathSync.native(path)
      if (statSync(real).isFile()) found.add(real)
    } catch { /* 옮기거나 지운 파일이다. */ }
  }
  return found.size === 1 ? [...found][0] : undefined
}

/** 앱이 알려 준 경로. 클라우드 주소이거나 이 PC에 없는 파일이면 쓰지 않는다. */
export function localPath(value: unknown) {
  if (typeof value !== 'string') return undefined
  const plain = value.replace(/^file:\/\/\//i, '').replace(/(\.pdf)#.*$/i, '$1')
  // 브라우저 주소창에는 공백 같은 글자가 %20으로 남아 있을 수 있다.
  for (const read of [() => plain, () => decodeURIComponent(plain)]) {
    try {
      const path = read()
      if (isLocal(path) && statSync(path).isFile()) return realpathSync.native(path)
    } catch { /* 다음 방법으로 읽는다. */ }
  }
  return undefined
}

let last: { key: string; path?: string; until: number } | undefined

/** 맨 앞 창의 앱, 제목, 열린 파일과 멈춘 곳을 읽는다. 제외할 앱과 시크릿 창은 제목을 읽지 않는다. window는 시험할 때만 창을 지정한다. */
export async function readWindowsFront(excluded: string[], window?: number, sites: string[] = []): Promise<Sample | null> {
  const value = await ask({ command: 'front', window, sites, excluded: excluded.filter(item => item.startsWith(prefix)) }) as
    { name: string; app: string; title: string; path?: unknown; place?: Place | null; checked?: boolean } | null
  if (!value?.title) return null
  const { of, name, ...where } = value.place ?? {}
  const place = { ...where, ...(of && { of }), ...(name && { name: name.slice(0, 100) }) }
  const found = { app: value.app, bundle: `${prefix}${value.name}`, title: value.title, ...(isPlace(place) && { place }), ...(value.checked && { siteChecked: true }) }
  const exact = localPath(value.path)
  if (exact) return { ...found, path: exact }
  const key = JSON.stringify([value.name, value.title])
  // 방금 만든 파일은 색인에 늦게 올라올 수 있어 못 찾았으면 1분 뒤에 다시 찾는다.
  if (last?.key !== key || last.until < Date.now()) {
    const path = await findOpenFile(value.name, value.title).catch(() => undefined)
    last = { key, path, until: path ? Infinity : Date.now() + 60_000 }
  }
  return { ...found, ...(last.path && { path: last.path }) }
}

/** 실행 중이면 그 창을 앞으로 가져오고, 아니면 설치된 앱을 찾아 연다. */
export async function openWindowsApp(bundle: string) {
  const name = bundle.startsWith(prefix) ? bundle.slice(prefix.length) : ''
  if (!isAppName(name)) throw new Error('Unknown app')
  await ask({ command: 'open', name })
}

/** 쓰던 앱으로 문서를 연다. 브라우저의 PDF는 주소로 쪽까지 지정한다. 그 앱을 찾지 못하면 기본 앱으로 연다. */
export async function openWindowsDocument(path: string, bundle: string, place?: Place) {
  const name = bundle.slice(prefix.length)
  const target = browserNames.test(name) ? pathToFileURL(path).href + (place?.unit === 'page' ? `#page=${place.at}` : '') : path
  if (bundle.startsWith(prefix) && isAppName(name) && await ask({ command: 'openWith', name, target }).catch(() => null) === true) return
  const message = await shell.openPath(path)
  if (message) throw new Error(message)
}

/** PowerPoint와 Excel은 문서가 열릴 때까지 기다렸다가 마지막 위치로 옮긴다. 다른 앱은 옮기는 방법이 없다. */
export async function goWindowsPlace(path: string, bundle: string, place: Place) {
  const name = bundle.slice(prefix.length)
  if (!['powerpnt', 'excel'].includes(name)) return
  for (let tries = 0; tries < 24; tries++) {
    const answer = await ask({ command: 'go', name, path, file: basename(path), at: place.at, sheet: place.name ?? '' })
    if (answer !== 'wait') return
    await new Promise(resolve => setTimeout(resolve, 500))
  }
}

/** 최근 7일 안에 열었거나 수정한 파일. 파일은 열지 않는다. 연 횟수는 Windows가 남기지 않는다. */
export async function findWindowsRecent(extensions: string[], folder = recentFolder()) {
  const since = Date.now() - 7 * 24 * 60 * 60 * 1000
  const isWanted = (path: string) => extensions.includes(extname(path).slice(1).toLowerCase())
  const links = readRecentLinks(folder, (_, openedAt) => openedAt.getTime() >= since).filter(({ path }) => isWanted(path))
  let modified: string[] = []
  try {
    modified = await askPaths({ command: 'recent', extensions: extensions.map(item => `.${item}`) })
  } catch (error) {
    // 색인이 꺼져 있으면 최근 문서만으로 추천한다.
    if (!links.length) throw error
  }
  const files = new Map<string, { path: string; useCount: number; lastUsedAt: Date | null; modifiedAt: Date }>()
  for (const { path, openedAt } of [...links, ...modified.map(path => ({ path, openedAt: null }))]) {
    if (!isLocal(path)) continue
    try {
      const real = realpathSync.native(path)
      const before = files.get(real)?.lastUsedAt ?? null
      const lastUsedAt = openedAt && (!before || openedAt > before) ? openedAt : before
      files.set(real, { path: real, useCount: 0, lastUsedAt, modifiedAt: statSync(real).mtime })
    } catch { /* 옮기거나 지운 파일이다. */ }
  }
  return [...files.values()]
}
