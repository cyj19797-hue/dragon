// executeScript가 함수만 복사하므로 페이지 안에서 필요한 코드는 여기에 둔다.
export function captureVisible(expectedUrl) {
  if (location.href !== expectedUrl || document.contentType !== "text/html" ||
      document.visibilityState !== "visible" || document.designMode === "on" ||
      !document.body) return null;

  const sensitiveField = [...document.querySelectorAll("input, select, textarea")].some(field =>
    field.type === "password" ||
    /(?:^|\s)(?:cc-[\w-]+|one-time-code|current-password|new-password|transaction-[\w-]+)(?:\s|$)/i
      .test(field.getAttribute("autocomplete") ?? "")
  );
  if (sensitiveField) return null;

  const excluded = "script, style, noscript, template, iframe, form, input, textarea, select, option, " +
    "datalist, [hidden], [inert], [aria-hidden='true'], [role='form'], [role='textbox'], [role='combobox']";
  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const range = document.createRange();
  const outside = (rect, clip) => rect.right <= clip.left || rect.left >= clip.right ||
    rect.bottom <= clip.top || rect.top >= clip.bottom || !rect.width || !rect.height;
  const inside = (rect, clip) => rect.left >= clip.left && rect.right <= clip.right &&
    rect.top >= clip.top && rect.bottom <= clip.bottom;
  let excerpt = "";

  function visit(node, clip, reading) {
    if (excerpt.length >= 500) return;
    if (node.nodeType === Node.TEXT_NODE) {
      if (!reading) return;
      const value = node.data;
      if (!value.trim()) return;
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()];
      if (!rects.length || rects.every(rect => outside(rect, clip))) return;
      let text = value;
      if (!rects.every(rect => inside(rect, clip))) {
        text = "";
        let offset = 0;
        for (const character of value) {
          range.setStart(node, offset);
          offset += character.length;
          range.setEnd(node, offset);
          if ([...range.getClientRects()].some(rect => !outside(rect, clip))) text += character;
          if (text.length >= 500) break;
        }
      }
      const clean = text.replace(/\s+/gu, " ").trim();
      if (clean) excerpt = excerpt ? `${excerpt} ${clean}` : clean;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(excluded) || node.isContentEditable) return;
    const css = getComputedStyle(node);
    if (css.display === "none" || css.visibility !== "visible" || Number(css.opacity) === 0 ||
        css.contentVisibility === "hidden" || css.clipPath !== "none" || css.clip !== "auto") return;
    if (node !== document.body && (css.overflowX !== "visible" || css.overflowY !== "visible")) {
      const rect = node.getBoundingClientRect();
      clip = { ...clip };
      if (css.overflowX !== "visible") {
        clip.left = Math.max(clip.left, rect.left + node.clientLeft);
        clip.right = Math.min(clip.right, rect.left + node.clientLeft + node.clientWidth);
      }
      if (css.overflowY !== "visible") {
        clip.top = Math.max(clip.top, rect.top + node.clientTop);
        clip.bottom = Math.min(clip.bottom, rect.top + node.clientTop + node.clientHeight);
      }
    }
    if (clip.left >= clip.right || clip.top >= clip.bottom) return;
    const inContent = reading || node.matches("main, [role='main'], article");
    for (const child of node.childNodes) {
      visit(child, clip, inContent);
      if (excerpt.length >= 500) break;
    }
  }

  visit(document.body, viewport, false);
  if (!excerpt) visit(document.body, viewport, true);
  return excerpt ? {
    title: document.title.slice(0, 300), excerpt: excerpt.slice(0, 500),
    scroll: { y: Math.max(0, Math.round(scrollY)), height: document.documentElement.scrollHeight }
  } : null;
}

// 스크롤이 멈추면 워커에 알린다. 위치나 글은 여기서 보내지 않는다.
export function watchScroll() {
  if (globalThis.ieoonWatching) return;
  globalThis.ieoonWatching = true;
  let timer;
  addEventListener("scroll", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // 확장을 새로 불러오면 이전 연결은 끊긴다.
      try { chrome.runtime.sendMessage({ type: "scrolled" }).catch(() => {}); } catch { /* 무시한다. */ }
    }, 700);
  }, { passive: true });
}

// 마지막으로 보던 위치로 내려간다. 늦게 그려지는 페이지를 기다리되 사용자가 움직이면 바로 그만둔다.
export function restoreScroll(expectedUrl, { y, height }) {
  if (location.href !== expectedUrl) return;
  const until = Date.now() + 6000;
  let stopped = false;
  const stop = () => { stopped = true; };
  for (const name of ["wheel", "touchstart", "keydown", "mousedown"]) addEventListener(name, stop, { once: true, passive: true });
  const move = () => {
    if (stopped) return;
    const now = document.documentElement.scrollHeight;
    // 창 너비가 달라 길이가 바뀌었으면 같은 비율의 위치로 간다.
    const target = Math.round(Math.abs(now - height) < 50 ? y : y * now / height);
    if (Math.abs(scrollY - target) > 4) scrollTo({ top: target, behavior: "instant" });
    if (Date.now() < until) setTimeout(move, 300);
  };
  move();
}
