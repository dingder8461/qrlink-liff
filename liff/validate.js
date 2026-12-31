"use strict";
/* Flex 序列化後再驗證（Muse 第六輪，依 Codex 005 Q3 建議）。
   百分比取整後重新解析，檢查：熱區四角仍在原始碼框內、熱區互不重疊、
   URI 與辨識結果一致、間隙探針不命中。LINE 實際渲染仍未實測。 */
function check(ok, reason) { if (!ok) throw Error(reason); }
const pct = s => { check(typeof s === "string" && /^\d+(\.\d+)?%$/.test(s),
                          "百分比格式異常: " + s); return parseFloat(s) / 100; };

function parseBoxes(message) {
  check(message && message.type === "flex" && message.contents &&
        message.contents.body && Array.isArray(message.contents.body.contents),
        "Flex 結構異常");
  const contents = message.contents.body.contents;
  check(contents[0] && contents[0].type === "image", "首元件須為圖片");
  return contents.slice(1).map(box => {
    check(box.position === "absolute" && box.action && box.action.type === "uri",
          "熱區結構異常");
    const x = pct(box.offsetStart), y = pct(box.offsetTop);
    const w = pct(box.width), h = pct(box.height);
    check(w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= 1 && y + h <= 1,
          "熱區越界");
    return { x, y, r: x + w, b: y + h, uri: box.action.uri };
  });
}

/* objects: 辨識結果 [{payload, polygon 軸對齊矩形}]，順序須與熱區一致。 */
function validateSerializedFlex(message, objects) {
  const boxes = parseBoxes(message);
  check(boxes.length === objects.length, "熱區數與碼數不一致");
  boxes.forEach((box, i) => {
    check(box.uri === objects[i].payload, `第 ${i + 1} 碼 URI 不一致`);
    const [[lx, ty], [rx], , [, by]] = objects[i].polygon;
    check(box.x >= lx && box.y >= ty && box.r <= rx && box.b <= by,
          `第 ${i + 1} 碼序列化熱區超出原始框`);
  });
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      check(a.r <= b.x || b.r <= a.x || a.b <= b.y || b.b <= a.y,
            `熱區 ${i + 1}/${j + 1} 重疊`);
    }
  return boxes;
}

/* 螢幕模擬：bubble 寬度 W px、圖片 aspectRatio 決定高度，
   回傳正規化點命中的熱區 index（-1 無命中、-2 多重命中）。 */
function tapAt(boxes, nx, ny) {
  const hits = boxes.map((b, i) => i)
    .filter(i => nx >= boxes[i].x && nx <= boxes[i].r &&
                 ny >= boxes[i].y && ny <= boxes[i].b);
  return hits.length === 1 ? hits[0] : hits.length === 0 ? -1 : -2;
}

if (typeof module !== "undefined")
  module.exports = { parseBoxes, validateSerializedFlex, tapAt };
