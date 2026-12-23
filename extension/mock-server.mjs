import { createHash, randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { allowedOrigins, pageUrl, sensitivePath } from "./rules.mjs";

const manifest = JSON.parse(readFileSync(new URL("./manifest.json", import.meta.url)));
export const extensionId = createHash("sha256").update(Buffer.from(manifest.key, "base64"))
  .digest("hex").slice(0, 32).replace(/./g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)));
export const extensionOrigin = `chrome-extension://${extensionId}`;

export function createMock({ now = Date.now, onRequest = () => {}, onSave = () => {} } = {}) {
  let pairCode;
  let expiresAt;
  let token;
  let run = null;
  let lockOnActivity = false;
  let activityError = 0;
  let revision = 0;
  const saved = new Map();
  const work = { workId: "trip", title: "부산 여행 준비", origins: ["https://example.org"] };

  function issueCode() {
    pairCode = String(randomInt(0, 1_000_000)).padStart(6, "0");
    expiresAt = now() + 60_000;
    return pairCode;
  }

  const server = createServer(async (request, response) => {
    const { method, url, headers } = request;
    onRequest({ method, url, origin: headers.origin });
    function send(status, body = {}) {
      response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": extensionOrigin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type"
      });
      response.end(JSON.stringify(body));
    }
    // 페어링과 모든 쓰기에 등록된 Origin을 요구한다. GET은 연결 토큰도 확인한다.
    if (headers.origin !== extensionOrigin && (headers.origin || method !== "GET")) return send(403);
    if (method === "OPTIONS") return send(204);
    if (url !== "/pair" && (!token || headers.authorization !== `Bearer ${token}`)) return send(401);
    if (method === "GET" && url === "/session") {
      return send(200, { ...work, sessionId: run?.sessionId ?? null, recording: Boolean(run) });
    }
    if (method !== "POST") return send(404);
    let body;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 16_384) throw new Error("요청이 너무 큽니다.");
        chunks.push(chunk);
      }
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!body || typeof body !== "object") return send(422);
    } catch {
      return send(422);
    }

    if (url === "/pair") {
      if (!pairCode || body.code !== pairCode || now() >= expiresAt) return send(401);
      pairCode = null;
      run = null;
      token = randomUUID();
      return send(200, { token });
    }
    if (url === "/start") {
      if (body.workId !== work.workId) return send(409);
      // 사용자가 확장에서 고르고 Chrome 권한까지 허용한 사이트를 새로 받는다.
      if (!Array.isArray(body.origins) || !body.origins.length ||
          allowedOrigins(body.origins).length !== body.origins.length) return send(422);
      work.origins = [...new Set([...work.origins, ...body.origins])];
      run = { sessionId: randomUUID(), origins: body.origins };
      return send(200, { sessionId: run.sessionId });
    }
    if (url === "/activity" && lockOnActivity) {
      lockOnActivity = false;
      run = null;
    }
    if (url !== "/activity" && url !== "/pause") return send(404);
    if (!run || body.sessionId !== run.sessionId) return send(409);
    if (url === "/pause") {
      run = null;
      return send(200, { recording: false });
    }
    if (body.workId !== work.workId) return send(409);
    if (activityError) {
      const status = activityError;
      activityError = 0;
      return send(status);
    }
    const page = pageUrl(body.url);
    if (!page || page.href !== body.url || sensitivePath(page.pathname)) return send(422);
    if (!run.origins.includes(page.origin)) return send(403);
    if (!/^[a-f0-9]{32}$/.test(body.pageKey) || typeof body.exact !== "boolean") return send(422);
    if (typeof body.eventId !== "string" || !body.eventId || typeof body.title !== "string" ||
        typeof body.excerpt !== "string" || !body.excerpt.trim() || body.excerpt.length > 500 ||
        typeof body.capturedAt !== "string" || !Number.isFinite(Date.parse(body.capturedAt))) return send(422);
    const previous = saved.get(body.eventId);
    if (previous) return previous.sessionId === run.sessionId ? send(200, previous.receipt) : send(409);
    const receipt = { sourceId: randomUUID(), revision: ++revision };
    saved.set(body.eventId, { sessionId: run.sessionId, receipt });
    onSave(body, receipt);
    return send(200, receipt);
  });

  return {
    server,
    issueCode,
    lock: () => { lockOnActivity = true; },
    deny: () => { activityError = 403; },
    exclude: () => { activityError = 422; },
    switchWork() {
      run = null;
      if (work.workId === "trip") Object.assign(work, { workId: "report", title: "보고서 작성", origins: [] });
      else Object.assign(work, { workId: "trip", title: "부산 여행 준비", origins: ["https://example.org"] });
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mock = createMock({
    onSave: (_body, receipt) => console.log(`저장 완료 · revision ${receipt.revision}`)
  });
  const printCode = () => console.log(`연결 코드: ${mock.issueCode()} (60초, 한 번만 사용)`);
  mock.server.listen(43127, "127.0.0.1", () => {
    console.log(`가짜 서버: http://127.0.0.1:43127 · ${extensionOrigin}`);
    printCode();
    console.log("명령: code, lock, switch, deny, exclude");
    createInterface({ input: process.stdin }).on("line", line => {
      switch (line.trim()) {
        case "code": printCode(); break;
        case "lock": mock.lock(); console.log("다음 기록 요청에서 세션을 종료합니다 (409)."); break;
        case "switch": mock.switchWork(); console.log("현재 작업을 바꿨어요."); break;
        case "deny": mock.deny(); console.log("다음 기록 요청을 거부합니다 (403)."); break;
        case "exclude": mock.exclude(); console.log("다음 페이지를 기록에서 제외합니다 (422)."); break;
      }
    });
  });
}
