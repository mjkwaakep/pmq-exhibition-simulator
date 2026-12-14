// ============================================================================
// A1 포스터 격자 — Wall 02·03·D(v2에서 길이가 바뀐 벽)에 A1(594 × 841mm)을 2단으로 고르게 건다.
// 수량 파악용: 벽 길이가 바뀌면 들어가는 장수를 다시 계산하고, 남는 길이는 양 끝 여백으로 나눈다.
//   가로 간격 100 · 위아래 간격 100 · 양 끝 여백 최소 150
//   두 단 묶음의 가운데 높이 1,350(Wall 02·03 뒷면 A0 액자 중심과 같은 높이)
// 포스터 이미지는 posters.json에서 A1 비율에 가까운 것을 차례로 골라 벽마다 겹치지 않게 쓴다(그림은 A1 틀에 맞춰 늘림).
// ============================================================================
import { WALLS, WALL_D } from './constants.js';

export const A1 = { w: 594, h: 841 };
export const A1_RULE = { gapH: 100, gapV: 100, minMargin: 150, rows: 2, centerY: 1350 };
export const A1_WALL_IDS = ['wall02', 'wall03', 'wallD'];

let pool = [];
export function setA1Pool(posters) {
  // A1 비율(0.707)에 가까운 포스터 먼저
  pool = posters.slice().sort((a, b) => Math.abs((a.ratio || 0.7) - 0.707) - Math.abs((b.ratio || 0.7) - 0.707));
}

export function a1PerRow(lengthMM) {
  const { gapH, minMargin } = A1_RULE;
  return Math.max(0, Math.floor((lengthMM - 2 * minMargin + gapH) / (A1.w + gapH)));
}

function lengthOf(id) {
  return id === 'wallD' ? WALL_D.lengthMM : WALLS.find((w) => w.id === id).lengthMM;
}
function heightOf(id) {
  return id === 'wallD' ? WALL_D.heightMM : WALLS.find((w) => w.id === id).heightMM;
}

// 벽마다 { count, perRow, rows, items:[{ u, vTop, w, h, poster }] } — u는 벽 시작점에서, vTop은 벽 윗변에서(mm).
export function a1Layout() {
  const out = {};
  let next = 0;
  A1_WALL_IDS.forEach((id) => {
    const L = lengthOf(id), H = heightOf(id);
    const { gapH, gapV, rows: maxRows, centerY } = A1_RULE;
    const perRow = a1PerRow(L);
    // 벽이 낮아 두 단이 안 들어가면 한 단만
    const rows = H >= maxRows * A1.h + (maxRows - 1) * gapV + 100 ? maxRows : (H >= A1.h + 100 ? 1 : 0);
    const blockH = rows * A1.h + (rows - 1) * gapV;
    const bottom = Math.max(50, Math.min(H - blockH - 50, centerY - blockH / 2));
    const rowW = perRow * A1.w + (perRow - 1) * gapH;
    const u0 = (L - rowW) / 2;
    const items = [];
    for (let r = 0; r < rows; r++) {
      const rowBottom = bottom + (rows - 1 - r) * (A1.h + gapV); // r=0이 윗단
      for (let i = 0; i < perRow; i++) {
        const poster = pool.length ? pool[next++ % pool.length] : null;
        items.push({ u: u0 + i * (A1.w + gapH), vTop: H - rowBottom - A1.h, w: A1.w, h: A1.h, poster, size: 'A1' });
      }
    }
    out[id] = { count: items.length, perRow, rows, items };
  });
  return out;
}
