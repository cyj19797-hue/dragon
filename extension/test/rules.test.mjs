import assert from "node:assert/strict";
import test from "node:test";
import { allowedOrigins, errorState, originPatterns, pageUrl, sensitivePath, trimText } from "../rules.mjs";

test("HTTPS 주소에서 로그인 정보, 쿼리, 조각을 제거한다", () => {
  assert.equal(pageUrl("https://user:secret@example.org:444/hotel?q=1#tab").href,
    "https://example.org:444/hotel");
  for (const invalid of ["http://example.org/", "chrome://settings", "not a URL"]) {
    assert.equal(pageUrl(invalid), null);
  }
});

test("경로의 민감한 단어와 인코딩된 변형을 제외한다", () => {
  for (const path of ["/login", "/ko/Sign-In.html", "/AUTH", "/my-account", "/checkout/",
    "/payment-method", "/reset-password", "/%70assword", "/more%2f%256cogin", "/broken%"]) {
    assert.equal(sensitivePath(path), true, path);
  }
  for (const path of ["/hotel", "/accounting", "/author", "/search"]) {
    assert.equal(sensitivePath(path), false, path);
  }
});

test("텍스트의 공백을 정리하고 한글과 유니코드 문자를 안전하게 자른다", () => {
  assert.equal(trimText("  무료    취소\n기한  "), "무료 취소 기한");
  assert.equal(trimText("가".repeat(501)).length, 500);
  assert.equal(trimText("가".repeat(499) + "🙂"), "가".repeat(499));
  assert.equal(trimText("가".repeat(498) + "🙂").length, 500);
});

test("서버가 준 정확한 HTTPS 출처에서만 권한 패턴을 만든다", () => {
  assert.deepEqual(originPatterns(allowedOrigins([
    "https://example.org", "https://example.org", "https://example.org/path",
    "https://*.example.org", "http://example.org", null, "https://site.test:444"
  ])), ["https://example.org/*", "https://site.test:444/*"]);
});

test("HTTP 오류의 상태와 연결 코드 오류를 구분한다", () => {
  assert.equal(errorState(401, "pair"), "code");
  assert.equal(errorState(401, "activity"), "reconnect");
  assert.equal(errorState(403, "start"), "permission");
  assert.equal(errorState(409, "activity"), "stale");
  assert.equal(errorState(422, "activity"), "skipped");
  assert.equal(errorState(422, "start"), "invalid");
  assert.equal(errorState(0, "activity"), "offline");
  assert.equal(errorState(500, "session"), "failed");
});

test("모든 사이트에서도 메일, 금융, 대화, 내부 주소를 제외하고 자료 사이트는 남긴다", async () => {
  const { sensitiveHost } = await import("../rules.mjs");
  for (const host of ["mail.naver.com", "web.whatsapp.com", "obank.kbstar.com", "accounts.google.com", "chatgpt.com", "www.gov.kr", "192.168.0.1", "localhost"]) {
    assert.equal(sensitiveHost(host), true, host);
  }
  for (const host of ["ko.wikipedia.org", "kostat.go.kr", "go.dev", "blog.naver.com", "github.com", "cardiology.org"]) {
    assert.equal(sensitiveHost(host), false, host);
  }
});
