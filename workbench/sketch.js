// 画布逻辑坐标。固定原动作的两端，只返回可继续拖动的内部途经点。
function sketchViaPoints(from, to, stroke) {
  const tolerance = 6, maxVia = 12;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const ink = stroke.filter(p => distance(p, from) > tolerance && distance(p, to) > tolerance);
  if (!ink.length) return [];

  // 从终点向起点绘制也可用，保持原动作的运动方向。
  const first = stroke[0], last = stroke.at(-1);
  if (distance(from, last) + distance(to, first) < distance(from, first) + distance(to, last))
    ink.reverse();

  const points = [from, ...ink, to];
  const keep = [0, points.length - 1];
  // 每轮只分割整条折线上偏差最大的线段，点数受限时优先保留明显转折。
  while (keep.length < maxVia + 2) {
    let error = tolerance, index = -1, slot;
    for (let k = 1; k < keep.length; k++) {
      const a = points[keep[k - 1]], b = points[keep[k]];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      for (let i = keep[k - 1] + 1; i < keep[k]; i++) {
        const x = points[i].x - a.x, y = points[i].y - a.y;
        const u = len2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / len2)) : 0;
        const d = Math.hypot(x - u * dx, y - u * dy);
        if (d > error) { error = d; index = i; slot = k; }
      }
    }
    if (index === -1) break;
    keep.splice(slot, 0, index);
  }
  return keep.slice(1, -1).map(i => ({ x: points[i].x, y: points[i].y }));
}

if (typeof module !== 'undefined' && module.exports) module.exports = { sketchViaPoints };
