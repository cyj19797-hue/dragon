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
  const event = { addListener() {} };
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const chrome = {
    storage: {
      session: {
        async get(keys) {
          return structuredClone(Object.fromEntries([keys].flat().map(key => [key, saved[key]])));
        },
        async set(values) { Object.assign(saved, structuredClone(values)); },
        async remove(key) { delete saved[key]; }
      }
    },
    permissions: {
      async contains({ origins }) { return origins.every(origin => granted.has(origin)); },
      onAdded: { addListener(listener) { permissionListener = listener; } }
    },
    runtime: {
      getURL(path) { return extensionUrl + path; },
      onMessage: { addListener(listener) { messageListener = listener; } }
    },
    tabs: { async query() { return []; }, onActivated: event, onUpdated: event },
    windows: { onFocusChanged: event }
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
    send, saved, requests,
    grant(origins = [pattern]) {
      for (const origin of origins) granted.add(origin);
      permissionListener({ origins });
    },
    setSession(next, status = 200) { reply = next; sessionStatus = status; },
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
    [{ path: "/start", body: { workId: "trip", origins: [site] } }]);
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
