import { captureVisible } from "./capture.mjs";
import { allowedOrigins, errorState, originPatterns, pageUrl, sensitivePath, trimText } from "./rules.mjs";

const local = "http://127.0.0.1:43127";
const storage = chrome.storage.session;
const emptyView = { paired: false, session: null, run: null, notice: "", last: null };
const permissionWaitMs = 60_000;
let queue = Promise.resolve();
let permissionTimer;

function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

async function request(operation, token, body) {
  try {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch(`${local}/${operation}`, {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return { error: errorState(response.status, operation) };
    return { data: await response.json() };
  } catch (error) {
    return { error: error instanceof SyntaxError ? "failed" : "offline" };
  }
}

async function fail(view, error, operation) {
  if (operation === "activity") {
    view.last = { status: error };
  }
  if (error !== "skipped") view.notice = error;
  if (["reconnect", "offline", "stale"].includes(error) || operation === "session") {
    view.session = null;
    view.run = null;
  }
  if (error === "reconnect" || (operation === "pair" && error === "code")) {
    await storage.remove("token");
    view.paired = false;
  }
  await storage.set({ view });
}

async function refresh(view, token, capturing = false) {
  if (!token) {
    await storage.set({ view: { ...view, paired: false, session: null, run: null } });
    return false;
  }
  view.paired = true;
  const { data, error } = await request("session", token);
  if (error || !data || typeof data.recording !== "boolean" || !Array.isArray(data.origins)) {
    if (capturing) view.last = { status: error ?? "failed" };
    await fail(view, error ?? "failed", "session");
    return false;
  }

  const session = {
    workId: data.workId ?? null,
    title: typeof data.title === "string" ? data.title : "",
    origins: allowedOrigins(data.origins)
  };
  const run = view.run;
  const interrupted = run && (!data.recording || data.sessionId !== run.sessionId ||
    session.workId !== run.workId || run.origins.some(origin => !session.origins.includes(origin)));
  if (view.session && view.session.workId !== session.workId) view.last = null;
  view.session = session;
  if (interrupted) {
    view.run = null;
    view.notice = "stale";
    view.last = { status: "stale" };
  } else if (view.notice === "offline" || view.notice === "failed") {
    view.notice = "";
  }
  await storage.set({ view });
  return !interrupted;
}

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab && !tab.incognito && tab.status === "complete" && !tab.pendingUrl ? tab : null;
}

async function capture(view, token, tabId) {
  const run = view.run;
  if (!run || !token) return;
  const tab = await currentTab();
  if (!tab || (tabId !== undefined && tab.id !== tabId)) return;
  if (!await refresh(view, token, true)) return;

  const url = pageUrl(tab.url);
  if (!url || !run.origins.includes(url.origin) || sensitivePath(url.pathname)) {
    await fail(view, "skipped", "activity");
    return;
  }
  if (!await chrome.permissions.contains({ origins: originPatterns([url.origin]) })) {
    await fail(view, "permission", "activity");
    return;
  }
  const active = await currentTab();
  if (active?.id !== tab.id || active.url !== tab.url) return;
  let injection;
  try {
    [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: captureVisible,
      args: [tab.url]
    });
  } catch {
    await fail(view, "skipped", "activity");
    return;
  }
  const current = await currentTab();
  if (current?.id !== tab.id || current.url !== tab.url) return;
  const excerpt = trimText(injection?.result?.excerpt ?? "");
  if (!excerpt) {
    await fail(view, "skipped", "activity");
    return;
  }
  // 스크롤하거나 문서 안에서 이동하면 같은 문서라도 보이는 글이 달라진다.
  const pageKey = await digest(tab.url.split("#")[0]);
  const captured = await digest(JSON.stringify([injection.documentId, pageKey, excerpt]));
  if (run.captured === captured) return;

  const capturedAt = new Date().toISOString();
  // 응답을 받기 전에 워커가 종료되면 성공 표시와 재전송이 모두 일어나지 않는다.
  run.captured = captured;
  view.last = { status: "unconfirmed" };
  await storage.set({ view });
  const { data, error } = await request("activity", token, {
    eventId: crypto.randomUUID(),
    workId: run.workId,
    sessionId: run.sessionId,
    url: url.href,
    pageKey,
    exact: !new URL(tab.url).search,
    title: trimText(injection.result.title, 300) || url.hostname,
    excerpt,
    capturedAt
  });
  if (error || !data?.sourceId || !Number.isInteger(data.revision)) {
    await fail(view, error ?? "failed", "activity");
    return;
  }
  view.notice = "";
  view.last = { status: "saved", at: new Date().toISOString() };
  await storage.set({ view });
}

// 주소 대신 보내는 식별값. 물음표 뒤만 다른 페이지도 구분하고, 원래 주소는 앱에 보내지 않는다.
async function digest(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...bytes.slice(0, 16)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

const sameSites = (run, origins) => run?.origins.length === origins.length &&
  origins.every(origin => run.origins.includes(origin));

function clearPendingStart() {
  clearTimeout(permissionTimer);
  return storage.remove("pendingStart");
}

async function startPending(view, token, pending) {
  if (!pending) return;
  if (!token || sameSites(view.run, pending.origins) || pending.expiresAt <= Date.now()) {
    await clearPendingStart();
    return;
  }
  const { workId, origins } = pending;
  const permission = { origins: originPatterns(origins) };
  if (!await chrome.permissions.contains(permission)) return;

  // 팝업의 응답과 권한 이벤트가 둘 다 도착해도 이 요청은 한 번만 소비한다.
  await clearPendingStart();
  if (!await refresh(view, token)) return;
  if (view.session.workId !== pending.workId) return fail(view, "stale", "start");
  if (!await chrome.permissions.contains(permission)) return fail(view, "permission", "start");

  view.last = null;
  const { data, error } = await request("start", token, { workId, origins });
  if (error || typeof data?.sessionId !== "string" || !data.sessionId) {
    await fail(view, error ?? "failed", "start");
    return;
  }
  view.run = { workId, sessionId: data.sessionId, origins };
  view.session.origins = [...new Set([...view.session.origins, ...origins])];
  view.notice = "";
  await storage.set({ view });
  await capture(view, token);
}

async function command(message) {
  let { token, view = { ...emptyView }, pendingStart } = await storage.get(["token", "view", "pendingStart"]);
  if (pendingStart && pendingStart.expiresAt <= Date.now()) {
    await clearPendingStart();
    pendingStart = null;
  }
  switch (message.type) {
    case "refresh": {
      const current = await refresh(view, token);
      // 거부 결과를 받기 전에 팝업이 닫힌 경우, 다시 열 때 남은 요청을 정리한다.
      if (pendingStart && (!current || view.session.workId !== pendingStart.workId ||
          !await chrome.permissions.contains({ origins: originPatterns(pendingStart.origins) }))) {
        await clearPendingStart();
      }
      break;
    }
    case "pair": {
      if (token || typeof message.code !== "string" || !message.code.trim()) return;
      const { data, error } = await request("pair", null, { code: message.code.trim() });
      if (error || typeof data?.token !== "string" || !data.token) {
        await fail(view, error ?? "failed", "pair");
        return;
      }
      const paired = { ...emptyView, paired: true };
      await storage.set({ token: data.token, view: paired });
      await refresh(paired, data.token);
      break;
    }
    case "prepare-start": {
      const { id, workId } = message;
      const origins = allowedOrigins(message.origins);
      if (!token || sameSites(view.run, origins) || typeof id !== "string" || !workId || !origins.length) return;
      const pending = { id, workId, origins, expiresAt: Date.now() + permissionWaitMs };
      if (view.session?.workId !== workId) return;
      await storage.set({ pendingStart: pending });
      clearTimeout(permissionTimer);
      permissionTimer = setTimeout(() => enqueue(async () => {
        const { pendingStart: current } = await storage.get("pendingStart");
        if (current?.id === id) await clearPendingStart();
      }), permissionWaitMs);
      // 이미 허용된 경우나 권한 이벤트가 먼저 도착한 경우도 처리한다.
      await startPending(view, token, pending);
      break;
    }
    case "permission-result": {
      if (!pendingStart || pendingStart.id !== message.id) return;
      if (message.granted === true) await startPending(view, token, pendingStart);
      else {
        await clearPendingStart();
        await fail(view, "permission", "start");
      }
      break;
    }
    case "permission-added": {
      if (pendingStart && originPatterns(pendingStart.origins).some(pattern => message.origins.includes(pattern))) {
        await startPending(view, token, pendingStart);
      }
      break;
    }
    case "pause": {
      if (!token || !view.run || view.run.sessionId !== message.sessionId) return;
      const { sessionId } = view.run;
      view.run = null;
      view.notice = "";
      await storage.set({ view });
      const { data, error } = await request("pause", token, { sessionId });
      if (error || data?.recording !== false) await fail(view, error ?? "failed", "pause");
      break;
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL("popup.html") || !message) return;
  enqueue(() => command(message)).then(() => respond(true), () => respond(false));
  return true;
});

chrome.permissions.onAdded.addListener(({ origins }) => {
  if (origins?.length) enqueue(() => command({ type: "permission-added", origins }));
});

function captureTab(tabId) {
  enqueue(async () => {
    const { view, token } = await storage.get(["token", "view"]);
    if (view?.run) await capture(view, token, tabId);
  });
}

chrome.tabs.onActivated.addListener(({ tabId }) => captureTab(tabId));
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (tab.active && change.status === "complete") captureTab(tabId);
});
chrome.windows.onFocusChanged.addListener(() => {
  // 다른 앱으로 넘어갈 때도 한 번 읽어 마지막으로 보던 곳을 남긴다.
  captureTab();
});
// 스크롤한 뒤의 화면은 30초마다 확인한다. 글이 그대로면 보내지 않는다.
chrome.alarms.create("visible", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => captureTab());
