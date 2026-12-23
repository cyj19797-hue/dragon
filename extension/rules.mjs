export function pageUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

export function sensitivePath(path) {
  // 인코딩된 경로와 하이픈으로 이어진 민감한 경로도 제외한다.
  for (let count = 0; count < 4 && path.includes("%"); count++) {
    try {
      const decoded = decodeURIComponent(path);
      if (decoded === path) break;
      path = decoded;
    } catch {
      return true;
    }
  }
  return path.includes("%") ||
    /(?:^|[^a-z0-9])(?:log[-_ ]?(?:in|on)|sign[-_ ]?(?:in|up|on)|sso|oauth2?|auth(?:enticate|orize)?|(?:my[-_ ]?)?accounts?|check[-_ ]?out|payments?|billing|passwords?|reset)(?:$|[^a-z0-9])/i.test(path);
}

export function trimText(value, limit = 500) {
  return value.replace(/\s+/gu, " ").trim().slice(0, limit)
    .replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
}

export function allowedOrigins(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.filter(value => {
    const url = pageUrl(value);
    return url && !url.hostname.includes("*") && url.origin === value;
  }))];
}

export function originPatterns(origins) {
  return origins.map(origin => `${origin}/*`);
}

export function errorState(status, operation) {
  if (status === 401) return operation === "pair" ? "code" : "reconnect";
  if (status === 403) return "permission";
  if (status === 409) return "stale";
  if (status === 422) {
    if (operation === "pair") return "code";
    if (operation === "activity") return "skipped";
    return "invalid";
  }
  return status === 0 ? "offline" : "failed";
}
