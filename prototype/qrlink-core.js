// QRLink 受控檢視器核心（M1 原型）：幾何擴張、中心守衛、URL 政策、憑據。
// 桌面 Node 與瀏覽器共用；座標皆正規化 0..1（原點左上）。
"use strict";

function pointInPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) &&
        pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function centroid(poly) {
  return [poly.reduce((s, p) => s + p[0], 0) / poly.length,
          poly.reduce((s, p) => s + p[1], 0) / poly.length];
}

function ptSegDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1,
    ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / Math.max(dx * dx + dy * dy, 1e-12)));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function polyDist(p1, p2) {
  let d = Infinity;
  for (const [a, b] of [[p1, p2], [p2, p1]])
    for (const p of a)
      for (let i = 0; i < b.length; i++)
        d = Math.min(d, ptSegDist(p, b[i], b[(i + 1) % b.length]));
  return d;
}

// 自適應擴張：擴張距離 <= min(0.09*碼寬, 0.45*與最近異碼距離)，繞質心等比。
// 依據 REPORT-003/004 桌面合成實驗；混合長短碼間隙須配合中心守衛。
function expandAdaptive(objects) {
  return objects.map(o => {
    const [cx, cy] = centroid(o.polygon);
    const w = Math.max(...o.polygon.map(p => p[0])) - Math.min(...o.polygon.map(p => p[0]));
    let dmin = 1.0;
    for (const k of objects)
      if (k !== o && k.payload !== o.payload)
        dmin = Math.min(dmin, polyDist(o.polygon, k.polygon));
    const f = 1 + 2 * Math.min(0.09 * w, 0.45 * dmin) / Math.max(w, 1e-9);
    return { ...o, expanded: o.polygon.map(([x, y]) => [
      Math.min(1, Math.max(0, cx + (x - cx) * f)),
      Math.min(1, Math.max(0, cy + (y - cy) * f))]) };
  });
}

// 命中判定：擴張多邊形內唯一命中＋原始中心距離嚴格最近（3% 邊距）。
// 邊距依據 REPORT-004：1% 已使混合碼間隙誤放行 4/24 -> 0/24，邊緣命中不變。
function hitTest(objects, pt) {
  const hits = objects.filter(o => pointInPolygon(pt, o.expanded || o.polygon));
  if (hits.length !== 1) return null;
  if (objects.length > 1) {
    const dists = objects.map(o => {
      const c = centroid(o.polygon);
      return [Math.hypot(pt[0] - c[0], pt[1] - c[1]), o.id];
    }).sort((a, b) => a[0] - b[0]);
    if (dists[0][1] !== hits[0].id || dists[0][0] > dists[1][0] * 0.97) return null;
  }
  return hits[0];
}

const DANGEROUS = new Set(["javascript", "data", "file", "intent", "vbscript",
                           "blob", "about", "chrome", "content"]);
function evaluateUrl(url) {
  if (typeof url !== "string" || /[\x00-\x1f\x7f]/.test(url) || url !== url.trim() || url.includes(" "))
    return { decision: "reject", reasons: ["格式異常"] };
  let u;
  try { u = new URL(url); } catch { return { decision: "reject", reasons: ["無法解析"] }; }
  const scheme = u.protocol.replace(":", "").toLowerCase();
  if (DANGEROUS.has(scheme)) return { decision: "reject", reasons: ["危險協定 " + scheme] };
  if (scheme !== "http" && scheme !== "https")
    return { decision: "confirm", reasons: ["非 http(s) 協定 " + scheme] };
  const reasons = [];
  if (u.username || u.password) reasons.push("網址含帳密");
  if (/[^\x00-\x7f]/.test(u.hostname)) reasons.push("國際化網域");
  if (u.hostname.includes("xn--")) reasons.push("Punycode 網域");
  if (scheme === "http") reasons.push("未加密 http");
  return reasons.length ? { decision: "confirm", reasons }
                        : { decision: "allow", reasons: [] };
}

// 單擊分類：位移 <=24 CSS px、時長 <=300ms（與桌面 Core 一致）。
function classifyTap(down, up) {
  const dist = Math.hypot(up.x - down.x, up.y - down.y);
  const dur = up.t - down.t;
  if (dist > 24) return "drag";
  if (dur >= 500) return "long_press";
  if (dur <= 300) return "tap";
  return "unknown";
}

// 一次性導覽憑據：resolve 後 1.5 秒內 consume 才有效（Codex PR #3 機制）。
class Credential {
  constructor(ttlMs = 1500, clock = () => performance.now()) {
    this.ttlMs = ttlMs; this.clock = clock; this.pending = null;
  }
  issue(target) { this.pending = { target, at: this.clock() }; return this.pending; }
  consume(proof) {
    if (!proof || proof !== this.pending) return null;
    const elapsed = this.clock() - proof.at;
    this.pending = null;
    return elapsed >= 0 && elapsed < this.ttlMs ? proof.target : null;
  }
  cancel() { this.pending = null; }
}

if (typeof module !== "undefined")
  module.exports = { pointInPolygon, centroid, polyDist, expandAdaptive,
                     hitTest, evaluateUrl, classifyTap, Credential };
