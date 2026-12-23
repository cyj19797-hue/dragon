import { allowedOrigins, allPattern, originPatterns, pageUrl } from "./rules.mjs";

const $ = id => document.getElementById(id);
const messages = {
  code: "코드가 만료되었거나 이미 쓰였어요. 앱에서 새 코드를 받아 주세요.",
  reconnect: "연결이 만료됐어요. 새 코드로 연결해 주세요.",
  permission: "사이트 접근 권한을 확인해 주세요.",
  stale: "기록 세션이 끝났어요. 작업을 확인하고 다시 시작해 주세요.",
  paused: "이어온 앱에서 기록을 멈췄어요. 다시 기록하면 이어서 저장해요.",
  invalid: "작업과 허용 사이트를 다시 확인해 주세요.",
  offline: "이어온 앱과 연결이 끊겼어요.",
  failed: "이어온 앱의 응답을 확인해 주세요.",
  skipped: "미저장 · 이 페이지는 기록에서 제외했어요.",
  unconfirmed: "미저장 · 저장 응답을 아직 확인하지 못했어요."
};
const time = new Intl.DateTimeFormat("ko-KR", { timeStyle: "medium" });
let view = {};
let busy = true;
let localNotice = "";
let choicesKey = "";
let currentOrigin = null;

function say(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text;
}

function selectedOrigins() {
  return [...$("choices").querySelectorAll("input:checked")].map(input => input.value).filter(value => value !== allPattern);
}
const allSelected = () => Boolean($("choices").querySelector(`input[value="${allPattern}"]`)?.checked);

function offered() {
  return [...new Set([...(view.session?.origins ?? []), ...allowedOrigins([currentOrigin])])];
}

const sameSites = (left, right) => left.length === right.length && left.every(origin => right.includes(origin));

function render() {
  const { paired, session, run, notice, last } = view;
  const error = localNotice || notice;
  $("pair").hidden = Boolean(paired) || (paired === undefined && !error);
  $("work").hidden = !session?.workId;
  $("recording").hidden = !run;
  $("refresh").hidden = !(error === "offline" || error === "failed" ||
    (paired && (!session?.workId || error === "stale" || error === "permission")));
  $("refresh").disabled = busy;
  $("pair").querySelector("button").disabled = busy;
  $("code").disabled = busy;
  $("pause").hidden = !run;
  $("pause").disabled = busy;
  const origins = offered();
  $("sites").hidden = !session?.workId;
  $("sites").disabled = busy;
  $("no-sites").hidden = Boolean(origins.length) || allSelected();
  say("title", session?.title || "선택한 작업");

  const key = JSON.stringify([session?.workId, origins, run?.origins, run?.all]);
  if (choicesKey !== key) {
    const previous = JSON.parse(choicesKey || "[]")[0] === session?.workId ? selectedOrigins() : [];
    $("choices").replaceChildren(...[allPattern, ...origins].map(origin => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = origin;
      input.checked = origin === allPattern ? Boolean(run?.all) : run ? run.origins.includes(origin) : previous.includes(origin) || origin === currentOrigin;
      label.append(input, document.createTextNode(origin === allPattern ? "모든 사이트 (메일·은행·메신저·로그인 화면은 빼요)" : origin));
      return label;
    }));
    choicesKey = key;
  }
  const selected = selectedOrigins();
  const all = allSelected();
  $("start").hidden = Boolean(run && Boolean(run.all) === all && sameSites(run.origins, selected));
  say("start", run ? "고른 사이트로 바꾸기" : "웹 기록 시작");
  $("start").disabled = busy || !(all || selected.length);
  $("notice").classList.toggle("warning", Boolean(error));
  say("notice", messages[error] ?? (busy ? "확인 중…" :
    paired && !session?.workId ? "이어온 앱에서 작업을 선택해 주세요." : ""));
  say("last", last?.status === "saved" ? `마지막 저장 성공 · ${time.format(new Date(last.at))}` :
    last?.status === "skipped" || last?.status === "unconfirmed" ? messages[last.status] :
    last ? "미저장" : session?.workId ? "아직 저장된 페이지가 없어요." : "");
}

async function send(message) {
  if (!await chrome.runtime.sendMessage(message)) throw new Error("응답 없음");
  ({ view = {} } = await chrome.storage.local.get("view"));
}

async function perform(action, focusId) {
  busy = true;
  localNotice = "";
  render();
  try {
    await action();
  } catch {
    localNotice = "failed";
  } finally {
    busy = false;
    render();
    if (focusId) {
      const target = [$(focusId), $("refresh"), $("code"), $("choices").querySelector("input")]
        .find(element => element?.getClientRects().length && !element.matches(":disabled"));
      target?.focus();
    }
  }
}

$("pair").addEventListener("submit", event => {
  event.preventDefault();
  const code = $("code").value.trim();
  if (busy || !code) return;
  perform(async () => {
    await send({ type: "pair", code });
    if (view.paired) $("code").value = "";
  }, "code");
});
$("choices").addEventListener("change", render);
$("start").addEventListener("click", () => {
  const origins = selectedOrigins();
  const all = allSelected();
  if (busy || !(all || origins.length)) return;
  const workId = view.session.workId;
  const id = crypto.randomUUID();
  perform(async () => {
    // 권한 창이 팝업을 닫아도 워커에 시작 요청이 남는다. 클릭 제스처는 그대로 사용한다.
    const prepared = chrome.runtime.sendMessage({ type: "prepare-start", id, workId, origins, all })
      .catch(() => false);
    const granted = await chrome.permissions.request({ origins: originPatterns(origins, all) }).catch(() => false);
    if (!await prepared) throw new Error("시작을 준비하지 못했어요.");
    await send({ type: "permission-result", id, granted });
  }, "pause");
});
$("pause").addEventListener("click", () => {
  if (busy || !view.run) return;
  const sessionId = view.run.sessionId;
  perform(() => send({ type: "pause", sessionId }), "start");
});
$("refresh").addEventListener("click", () => {
  if (!busy) perform(() => send({ type: "refresh" }), "refresh");
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.view) {
    view = changes.view.newValue ?? {};
    render();
  }
});
perform(async () => {
  // 팝업을 연 탭의 주소만 확인한다. 고르고 시작하기 전에는 앱에 보내지 않는다.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentOrigin = tab?.incognito ? null : pageUrl(tab?.url)?.origin ?? null;
  await send({ type: "refresh" });
});
