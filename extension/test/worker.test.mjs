import assert from "node:assert/strict";
import test from "node:test";

const site = "https://example.org";
const pattern = `${site}/*`;
const extensionUrl = "chrome-extension://test/";
const session = { workId: "trip", origins: [site], sessionId: null, recording: false };
const prepare = (id = "click-1") => ({ type: "prepare-start", id, workId: "trip", origins: [site] });

async function worker(t) {
  const saved = { token: "test-token", view: { session, run: null } };
  const requests = [];
  const granted = new Set();
  let reply = session;
  let sessionStatus = 200;
  let messageListener;
  let permissionListener;
  let alarmListener;
  let tabs = [];
  let injection;
  let scroll = null;
  const injected = [];
  const event = { addListener() {} };
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const chrome = {
    storage: {
      local: {
        async get(keys) {
          return structuredClone(Object.fromEntries([keys].flat().map(key => [key, saved[key]])));
        },
        async set(values) { Object.assign(saved, structuredClone(values)); },
        async remove(key) { delete saved[key]; }
      }
    },
    permissions: {
      async contains({ origins }) { return granted.has("https://*/*") || origins.every(origin => granted.has(origin)); },
      onAdded: { addListener(listener) { permissionListener = listener; } }
    },
    runtime: {
      id: "test",
      getURL(path) { return extensionUrl + path; },
      onMessage: { addListener(listener) { messageListener = listener; } }
    },
    tabs: { async query() { return tabs; }, onActivated: event, onUpdated: event },
    windows: { onFocusChanged: event },
    alarms: { create() {}, onAlarm: { addListener(listener) { alarmListener = listener; } } },
    scripting: { async executeScript({ func, args }) { injected.push([func.name, args]); return [func.name === "scrollPlace" ? { result: scroll } : injection]; } }
  };
  const previousChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: chrome });
  t.after(() => {
    if (previousChrome) Object.defineProperty(globalThis, "chrome", previousChrome);
    else delete globalThis.chrome;
  });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname;
    requests.push({ path, body: options.body ? JSON.parse(options.body) : null });
    if (path === "/session") return Response.json(reply, { status: sessionStatus });
    if (path === "/activity") return Response.json({ sourceId: "s", revision: 1 });
    if (path === "/place") return Response.json({});
    if (path === "/start") return Response.json({ sessionId: "started" });
    assert.fail(`예상하지 않은 요청 ${path}`);
  });
  await import(`../worker.mjs?case=${encodeURIComponent(t.name)}`);
  const send = async message => {
    const accepted = await new Promise(resolve =>
      messageListener(message, { url: extensionUrl + "popup.html" }, resolve));
    assert.equal(accepted, true);
  };
  return {
    send, saved, requests, injected,
    grant(origins = [pattern]) {
      for (const origin of origins) granted.add(origin);
      permissionListener({ origins });
    },
    setSession(next, status = 200) { reply = next; sessionStatus = status; },
    show(url, excerpt, documentId = "doc") {
      tabs = [{ id: 1, url, status: "complete", incognito: false }];
      injection = { documentId, result: { title: "예제", excerpt } };
    },
    showNothing(url) {
      tabs = [{ id: 1, url, status: "complete", incognito: false }];
      injection = { documentId: "doc", result: null };
    },
    at(y) { scroll = { y, height: 4000 }; },
    scrolled() { messageListener({ type: "scrolled" }, { id: "test", tab: { id: 1, active: true } }, () => {}); },
    alarm() { alarmListener({ name: "visible" }); },
    flush: () => send({ type: "test-barrier" })
  };
}

test("팝업 응답 없이 권한 이벤트로 시작하고 뒤늦은 응답은 중복 시작하지 않는다", async t => {
  const app = await worker(t);
  await app.send(prepare());
  assert.ok(app.saved.pendingStart);
  assert.deepEqual(app.requests, []);
  app.grant();
  await app.flush();
  assert.equal(app.saved.view.run.sessionId, "started");
  assert.equal(app.saved.pendingStart, undefined);
  await app.send({ type: "permission-result", id: "click-1", granted: true });
  app.grant();
  await app.flush();
  assert.deepEqual(app.requests.filter(({ path }) => path === "/start"),
    [{ path: "/start", body: { workId: "trip", origins: [site], all: false } }]);
});

test("권한 이벤트가 먼저 도착하거나 기존 권한이 있으면 준비 요청에서 시작한다", async t => {
  const app = await worker(t);
  app.grant();
  await app.flush();
  assert.deepEqual(app.requests, []);
  await app.send(prepare());
  assert.equal(app.saved.view.run.sessionId, "started");
  assert.equal(app.requests.filter(({ path }) => path === "/start").length, 1);
});

test("권한 거부와 응답 없이 닫힌 팝업의 만료는 시작 요청을 지운다", async t => {
  const app = await worker(t);
  await app.send(prepare());
  await app.send({ type: "permission-result", id: "click-1", granted: false });
  assert.equal(app.saved.pendingStart, undefined);
  assert.equal(app.saved.view.notice, "permission");

  await app.send(prepare("reopened"));
  await app.send({ type: "refresh" });
  assert.equal(app.saved.pendingStart, undefined);

  await app.send(prepare("expired"));
  t.mock.timers.tick(60_001);
  await app.flush();
  assert.equal(app.saved.pendingStart, undefined);
  app.grant();
  await app.flush();
  assert.equal(app.requests.some(({ path }) => path === "/start"), false);
});

test("권한 승인 전에 작업을 바꾸면 기존 시작 요청을 버린다", async t => {
  const app = await worker(t);
  await app.send(prepare());
  app.setSession({ ...session, workId: "report" });
  app.grant();
  await app.flush();
  assert.equal(app.saved.pendingStart, undefined);
  assert.equal(app.saved.view.notice, "stale");
  assert.equal(app.requests.some(({ path }) => path === "/start"), false);
});

test("잠금으로 세션이 409를 반환하면 권한을 받은 뒤에도 자동으로 시작하지 않는다", async t => {
  const app = await worker(t);
  await app.send(prepare());
  app.setSession({}, 409);
  app.grant();
  await app.flush();
  assert.equal(app.saved.pendingStart, undefined);
  assert.equal(app.saved.view.notice, "stale");
  app.setSession(session);
  await app.send({ type: "refresh" });
  assert.equal(app.requests.some(({ path }) => path === "/start"), false);
});

test("스크롤로 보이는 글이 바뀔 때만 다시 보내고 물음표 뒤는 식별값으로만 보낸다", async t => {
  const app = await worker(t);
  app.show(`${site}/lesson?id=1#top`, "첫 화면");
  app.grant();
  app.setSession({ ...session, sessionId: "started", recording: true });
  await app.send(prepare());
  const sent = () => app.requests.filter(({ path }) => path === "/activity").map(({ body }) => body);
  const tick = async () => { app.alarm(); await app.flush(); };
  await tick();
  await tick();
  assert.equal(sent().length, 1);
  app.show(`${site}/lesson?id=1`, "아래 화면");
  await tick();
  app.show(`${site}/lesson?id=2`, "아래 화면", "doc2");
  await tick();
  const [first, scrolled, other] = sent();
  assert.equal(sent().length, 3);
  assert.equal(first.pageKey, scrolled.pageKey);
  assert.notEqual(first.pageKey, other.pageKey);
  assert.equal(first.exact, false);
  assert.ok(!JSON.stringify(sent()).includes("id="));
});

test("기록 중에 다른 사이트를 더하면 새 사이트까지 다시 시작한다", async t => {
  const app = await worker(t);
  app.grant();
  await app.send(prepare());
  app.setSession({ ...session, sessionId: "started", recording: true });
  const origins = [site, "https://example.com"];
  app.grant(origins.map(origin => `${origin}/*`));
  await app.send({ ...prepare("more"), origins });
  assert.deepEqual(app.saved.view.run.origins, origins);
  assert.equal(app.requests.filter(({ path }) => path === "/start").length, 2);
});

test("앱이나 브라우저를 다시 켜도 앱이 기억한 기록을 이어 간다", async t => {
  const app = await worker(t);
  app.grant();
  app.show(`${site}/lesson`, "본문");
  const running = { ...session, sessionId: "kept", recording: true, run: { origins: [site], all: false } };
  app.setSession({ ...running, recording: false });
  app.alarm();
  await app.flush();
  assert.equal(app.saved.view.notice, "paused");
  assert.equal(app.requests.some(({ path }) => path === "/activity"), false);
  app.setSession(running);
  app.alarm();
  await app.flush();
  const [saved] = app.requests.filter(({ path }) => path === "/activity");
  assert.equal(saved.body.sessionId, "kept");
  assert.equal(app.requests.some(({ path }) => path === "/start"), false);
});

test("모든 사이트를 골라도 스친 페이지와 민감한 사이트는 보내지 않는다", async t => {
  const app = await worker(t);
  app.grant(["https://*/*"]);
  app.setSession({ ...session, origins: [], all: true, sessionId: "started", recording: true, run: { origins: [], all: true } });
  const sent = () => app.requests.filter(({ path }) => path === "/activity").map(({ body }) => body.url);
  const visit = async url => {
    app.show(url, "본문", url);
    app.alarm();
    await app.flush();
  };
  await visit("https://news.example.com/a");
  assert.deepEqual(sent(), []);
  t.mock.timers.tick(8_000);
  await app.flush();
  assert.deepEqual(sent(), ["https://news.example.com/a"]);
  for (const url of ["https://mail.google.com/x", "https://www.kbbank.com/x", "https://router.local/x", "https://example.com/login"]) {
    await visit(url);
    t.mock.timers.tick(8_000);
    await visit(url);
  }
  assert.equal(sent().length, 1);
});

test("다시 연 페이지는 마지막 위치로 한 번만 내리고 맨 위 화면으로 덮어쓰지 않는다", async t => {
  const app = await worker(t);
  app.grant();
  const running = { ...session, sessionId: "kept", recording: true, run: { origins: [site], all: false } };
  app.show(`${site}/lesson`, "보던 곳");
  app.setSession(running);
  app.scrolled();
  await app.flush();
  const sent = () => app.requests.filter(({ path }) => path === "/activity");
  const { pageKey } = sent()[0].body;
  app.show(`${site}/lesson`, "맨 위", "doc2");
  app.setSession({ ...running, restores: [{ id: "r1", pageKey, y: 900, height: 4000 }] });
  app.alarm();
  await app.flush();
  const moves = () => app.injected.filter(([name, args]) => name === "scrollPlace" && args[1]);
  assert.deepEqual(moves()[0][1][1], { id: "r1", pageKey, y: 900, height: 4000 });
  assert.equal(sent().length, 1);
  app.show(`${site}/lesson`, "보던 곳", "doc2");
  app.scrolled();
  await app.flush();
  assert.equal(moves().length, 1);
  assert.equal(sent().length, 2);
});

test("글을 읽지 않는 페이지도 위치는 남기고 맨 위는 보내지 않는다", async t => {
  const app = await worker(t);
  app.grant();
  app.setSession({ ...session, sessionId: "kept", recording: true, run: { origins: [site], all: false } });
  app.showNothing(`${site}/post?id=7`);
  for (const y of [900, 900, 0]) {
    app.at(y);
    app.scrolled();
    await app.flush();
  }
  const sent = app.requests.filter(({ path }) => path === "/place");
  assert.equal(sent.length, 1);
  assert.deepEqual({ ...sent[0].body, pageKey: undefined }, { workId: "trip", sessionId: "kept", origin: site, pageKey: undefined, y: 900, height: 4000 });
  assert.equal(app.requests.filter(({ path }) => path === "/activity").length, 0);
});
