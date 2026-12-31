"use strict";
/* QRLink LIFF/Flex 熱區訊息產生器（Muse 第五輪，替代路線 M2）。
   輸入：辨識結果 {imageUrl, width, height, objects:[{payload, polygon}]}，
   polygon 為正規化 0..1 軸對齊矩形四角（左上起順時針）。
   輸出：LINE Flex Message（bubble，圖片全幅＋百分比絕對定位透明熱區）。
   熱區取「擴張框 ∩ 原始框」並逐角以 core.hitTest 驗證唯一命中，
   保證熱區內任一點在 M1 判定下都開同一網址（離線可驗證）。
   LINE 實際渲染/透明點擊/轉傳保留性未實測，待 LIFF ID 上線驗證。 */
const core = typeof module === "undefined"
  ? { evaluateUrl, expandAdaptive, hitTest }
  : require("../prototype/qrlink-core.js");

function check(ok, reason) { if (!ok) throw Error(reason); }

function safeHttps(value, what) {
  check(typeof value === "string" && value.length <= 1000 &&
        core.evaluateUrl(value).decision === "allow" &&
        /^https:\/\/[^/\\?#@]+(?:[/?#]|$)/i.test(value) && !/[\\\s]/.test(value),
        what + " 只接受免確認 HTTPS 網址");
  return value;
}

function buildFlexMessage({ imageUrl, width, height, objects, altText, shareUrl }) {
  safeHttps(imageUrl, "圖片網址");
  check([width, height].every(n => Number.isSafeInteger(n) && n > 0), "圖片尺寸異常");
  check(Array.isArray(objects) && objects.length >= 1 && objects.length <= 12,
        "需 1 至 12 個碼");
  const codes = objects.map((o, id) => {
    check(Array.isArray(o.polygon) && o.polygon.length === 4 &&
          o.polygon.every(p => Array.isArray(p) && p.length === 2 &&
            p.every(n => Number.isFinite(n) && n >= 0 && n <= 1)), "座標越界");
    const [[x, y], [r, t], [u, b], [l, v]] = o.polygon;
    check(x < r && y < b && x === l && r === u && y === t && b === v,
          "僅支援軸對齊矩形（偏斜圖請先校正或改用受控檢視器）");
    return { id, polygon: o.polygon, payload: safeHttps(o.payload, "QR 網址"),
             x, y, r, b };
  });
  for (const a of codes) for (const b of codes.slice(a.id + 1))
    check(a.r <= b.x || b.r <= a.x || a.b <= b.y || b.b <= a.y, "原始框重疊");

  const expanded = core.expandAdaptive(codes);
  const pct = n => (Math.round(n * 10000) / 100).toFixed(2) + "%";
  const boxes = codes.map(c => {
    // 熱區 = 原始框內縮 1%（避開邊界取整），逐角+中心驗證唯一命中本碼
    const mx = (c.r - c.x) * 0.01, my = (c.b - c.y) * 0.01;
    const rect = [c.x + mx, c.y + my, c.r - mx, c.b - my];
    const probes = [[rect[0], rect[1]], [rect[2], rect[1]],
                    [rect[2], rect[3]], [rect[0], rect[3]],
                    [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2]];
    for (const pt of probes)
      check(core.hitTest(expanded, pt)?.id === c.id,
            `第 ${c.id + 1} 碼熱區未通過唯一命中檢查（碼太密或太小）`);
    return { type: "box", layout: "vertical", position: "absolute",
             offsetStart: pct(rect[0]), offsetTop: pct(rect[1]),
             width: pct(rect[2] - rect[0]), height: pct(rect[3] - rect[1]),
             backgroundColor: "#00000000", contents: [{ type: "filler" }],
             action: { type: "uri", label: "QR " + (c.id + 1), uri: c.payload } };
  });
  const bubble = { type: "bubble", size: "mega", direction: "ltr",
             body: { type: "box", layout: "vertical", paddingAll: "0px",
               contents: [{ type: "image", url: imageUrl, size: "full",
                            aspectMode: "cover",
                            aspectRatio: width + ":" + height }, ...boxes] } };
  if (shareUrl) {  // Flex 訊息無法原生轉傳，附按鈕回 LIFF 重新分享
    safeHttps(shareUrl, "分享網址");
    bubble.footer = { type: "box", layout: "vertical", paddingAll: "8px",
      contents: [{ type: "button", style: "link", height: "sm",
        action: { type: "uri", label: "轉傳這張 DM", uri: shareUrl } }] };
  }
  return { type: "flex", altText: altText || "QRLink DM（點圖上的 QR 開連結）",
           contents: bubble };
}

/* 以假 SDK 或真 LIFF SDK 分享；回傳狀態字串，不吞錯誤。 */
async function shareFlex(sdk, message) {
  check(sdk && typeof sdk.isApiAvailable === "function" &&
        sdk.isApiAvailable("shareTargetPicker"), "shareTargetPicker 不可用");
  const result = await sdk.shareTargetPicker([message]);
  return result && result.status === "success" ? "success" : "cancelled-or-unknown";
}

if (typeof module !== "undefined") module.exports = { buildFlexMessage, shareFlex };
