// ============================================================================
// A1 포스터 격자 — Wall 02·03·D(v2에서 길이가 바뀐 벽)에 A1(594 × 841mm)을 2단으로 고르게 건다.
// 수량 파악용: 벽 길이가 바뀌면 들어가는 장수를 다시 계산한다.
//   벽 양 끝 여백 = 포스터 사이 간격(모두 같은 간격), 그 간격이 100 이상인 한 최대한 많이
//   위아래 간격도 같은 값(최대 150) · 두 단 묶음의 가운데 높이 1,350(Wall 02·03 뒷면 A0 액자 중심과 같은 높이)
// 포스터는 a1-posters.json(tools/build_recent_a1.py가 everyday-practice.com 최신 작업에서 고른 목록) 순서대로,
// 가장 최근 것부터 Wall 02 → Wall 03 → Wall D로 건다(그림은 A1 틀에 맞춰 늘림).
// ============================================================================
import { WALLS, WALL_D, ROOM_DEPTH_MM } from './constants.js';
import { getOffset } from './wall-positions.js';

export const A1 = { w: 594, h: 841 };
export const A1_RULE = { minGap: 100, maxGapV: 150, rows: 2, centerY: 1350, maxPerRow: { wall02: 7, wall03: 7 } }; // 02·03은 한 줄 7장(간격 약 190)으로 결정
export const A1_WALL_IDS = ['wall02', 'wall03', 'wallD'];

let pool = [];
export function setA1Pool(posters) { pool = posters.slice(); } // 최신순

// 한 줄 장수와 간격 — n장이면 빈칸은 n+1개(양 끝 포함)라 간격 = (길이 − n × 594) / (n + 1).
export function a1PerRow(lengthMM, cap = Infinity) {
  const n = Math.min(cap, Math.max(0, Math.floor((lengthMM - A1_RULE.minGap) / (A1.w + A1_RULE.minGap))));
  return { n, gap: n ? (lengthMM - n * A1.w) / (n + 1) : 0 };
}

// 포스터를 걸 수 있는 '보이는 면' — [시작, 끝](벽 시작점 기준 mm).
//   Wall 02: Wall 01 앞면(패널 두께 80의 절반)부터 통로까지 — Wall01에서 띄워 놓았으면 벽 전체
//   Wall 03: 통로부터, 끝에 이어진 반투명 막음 벽을 지나 Wall D 앞면까지(같은 면이라 한 벽으로 보인다)
const PANEL_HALF = 40;
function spanOf(id) {
  if (id === 'wallD') return [0, WALL_D.lengthMM];
  const w = WALLS.find((x) => x.id === id);
  if (id === 'wall02') return [Math.max(0, WALLS[0].origin.z + PANEL_HALF - w.origin.z), w.lengthMM];
  const end = w.origin.z + w.lengthMM;
  const dFace = Math.min(ROOM_DEPTH_MM, WALL_D.zMM + getOffset('wallD').dz);
  return [0, w.lengthMM + Math.max(0, dFace - end)];
}
function heightOf(id) {
  return id === 'wallD' ? WALL_D.heightMM : WALLS.find((w) => w.id === id).heightMM;
}

// 벽마다 { count, perRow, rows, items:[{ u, vTop, w, h, poster }] } — u는 벽 시작점에서, vTop은 벽 윗변에서(mm).
export function a1Layout() {
  const out = {};
  let next = 0;
  A1_WALL_IDS.forEach((id) => {
    const [s0, s1] = spanOf(id), L = s1 - s0, H = heightOf(id);
    const { rows: maxRows, centerY } = A1_RULE;
    const { n: perRow, gap: gapH } = a1PerRow(L, A1_RULE.maxPerRow[id]);
    const gapV = Math.min(A1_RULE.maxGapV, gapH);
    // 벽이 낮아 두 단이 안 들어가면 한 단만
    const rows = H >= maxRows * A1.h + (maxRows - 1) * gapV + 100 ? maxRows : (H >= A1.h + 100 ? 1 : 0);
    const blockH = rows * A1.h + (rows - 1) * gapV;
    const bottom = Math.max(50, Math.min(H - blockH - 50, centerY - blockH / 2));
    const u0 = s0 + gapH;
    const items = [];
    for (let r = 0; r < rows; r++) {
      const rowBottom = bottom + (rows - 1 - r) * (A1.h + gapV); // r=0이 윗단
      for (let i = 0; i < perRow; i++) {
        const poster = pool.length ? pool[next++ % pool.length] : null;
        items.push({ u: u0 + i * (A1.w + gapH), vTop: H - rowBottom - A1.h, w: A1.w, h: A1.h, poster, size: 'A1' });
      }
    }
    out[id] = { count: items.length, perRow, rows, gap: Math.round(gapH), span: Math.round(L), items };
  });
  return out;
}
