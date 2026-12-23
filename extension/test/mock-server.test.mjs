import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { createMock, extensionOrigin } from "../mock-server.mjs";

test("연결과 기록 계약을 검증한다", async t => {
  let now = Date.now();
  let saveCount = 0;
  const mock = createMock({ now: () => now, onSave: () => { saveCount++; } });
  mock.server.listen(0, "127.0.0.1");
  await once(mock.server, "listening");
  t.after(() => mock.server.close());
  const base = `http://127.0.0.1:${mock.server.address().port}`;
  let token;
  const send = (path, body, origin = extensionOrigin) => fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      Origin: origin,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const expired = mock.issueCode();
  now += 60_000;
  assert.equal((await send("/pair", { code: expired })).status, 401);
  const code = mock.issueCode();
  assert.equal((await send("/pair", { code }, "https://example.org")).status, 403);
  assert.equal((await send("/session")).status, 401);
  ({ token } = await (await send("/pair", { code })).json());
  assert.ok(token);
  assert.equal((await send("/pair", { code })).status, 401);
  assert.equal((await send("/session")).status, 200);
  const workId = "trip";
  const origins = ["https://example.org"];
  assert.equal((await send("/start", { workId, origins: ["http://example.com"] })).status, 422);
  const { sessionId } = await (await send("/start", { workId, origins })).json();
  assert.ok(sessionId);
  const event = {
    workId, sessionId, eventId: "event-1", url: "https://example.org/hotel", pageKey: "a".repeat(32), exact: true,
    title: "호텔", excerpt: "무료 취소", capturedAt: new Date().toISOString()
  };
  assert.equal((await send("/activity", { ...event, url: "https://example.org/login" })).status, 422);
  assert.equal((await send("/activity", { ...event, url: "https://example.com/hotel" })).status, 403);
  assert.equal((await send("/activity", { ...event, pageKey: "https://example.org/hotel" })).status, 422);
  assert.equal((await send("/activity", { ...event, excerpt: "가".repeat(501) })).status, 422);
  const first = await (await send("/activity", event)).json();
  assert.equal(first.revision, 1);
  assert.deepEqual(await (await send("/activity", event)).json(), first);
  assert.equal(saveCount, 1);
  mock.lock();
  assert.equal((await send("/activity", { ...event, eventId: "event-2" })).status, 409);
  assert.equal((await (await send("/session")).json()).sessionId, null);
  const next = await (await send("/start", { workId, origins })).json();
  assert.notEqual(next.sessionId, sessionId);
  assert.deepEqual(await (await send("/pause", next)).json(), { recording: false });
  assert.equal((await send("/activity", { ...event, ...next })).status, 409);
  const switched = await (await send("/start", { workId, origins })).json();
  mock.switchWork();
  assert.equal((await send("/activity", { ...event, ...switched })).status, 409);
});
