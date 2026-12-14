// ============================================================================
// 벽 위치 이동(mm) — 탑뷰에서 벽을 끌거나 사이드바 WALL POSITION 칸에 숫자를 넣어 옮긴 양.
// 각 벽의 기본 위치(constants.js·wall-settings.js·view-3d.js가 정하는 자리)에서 얼마나 옮겼는지(dx, dz)만
// 저장한다. 그래서 벽 길이·통로 폭을 바꿔도 옮긴 양은 그대로 유지된다.
// x = 전면 창 쪽(+), z = 하단 외벽 쪽(+).
// ============================================================================
import { VIEW_ONLY, VIEW_PARAMS } from './share.js';
import { WALL_D } from './constants.js';

// 옮길 수 있는 벽. Wall 03을 옮기면 그 끝에서 하단 외벽까지 막는 반투명 벽도 따라간다.
// 서문 벽은 컴퓨터 벽 끝에 붙어 있어서, 컴퓨터 벽을 옮기면 함께 따라간다(서문 벽만 따로 더 옮길 수도 있다).
export const MOVABLE = [
  { id: 'wall01', label: 'Wall 01', note: '화이트월' },
  { id: 'wall02', label: 'Wall 02', note: '반투명 1' },
  { id: 'wall03', label: 'Wall 03', note: '반투명 2 · 막음 벽 포함' },
  { id: 'wallD', label: 'Wall D', note: '흰 벽' },
  { id: 'wallE', label: '컴퓨터 벽', note: 'Wall E · 보조 테이블 포함' },
  { id: 'preface', label: '서문 벽', note: '' },
];
export const SNAP_MM = 100; // 탑뷰에서 끌 때 100mm 단위로 딱딱 붙는다
export const SIZE_SNAP_MM = 10; // 손잡이로 크기를 바꿀 때는 1cm 단위

const KEY = 'pmq-wall-offsets-v2';
const offsets = {};
const ZERO = Object.freeze({ dx: 0, dz: 0 });
const num = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };

export function getOffset(id) { return offsets[id] || ZERO; }

// 보기 전용 링크·저장용 — 옮긴 벽만 담는다.
export function getOffsets() { return JSON.parse(JSON.stringify(offsets)); }

export function setOffset(id, dx, dz) {
  dx = num(dx); dz = num(dz);
  if (dx === 0 && dz === 0) delete offsets[id];
  else offsets[id] = { dx, dz };
  save();
}

// 되돌리기(Ctrl+Z)용 — 옮긴 양을 통째로 바꾼다.
export function replaceOffsets(src) {
  Object.keys(offsets).forEach((k) => delete offsets[k]);
  Object.entries(src || {}).forEach(([id, o]) => { offsets[id] = { dx: o.dx, dz: o.dz }; });
  save();
}

export function resetOffsets() {
  Object.keys(offsets).forEach((k) => delete offsets[k]);
  save();
}

function save() {
  if (VIEW_ONLY) return;
  try { localStorage.setItem(KEY, JSON.stringify(offsets)); } catch (e) { /* 저장 불가 환경은 무시 */ }
}

try {
  const src = VIEW_ONLY ? (VIEW_PARAMS.p || {}) : JSON.parse(localStorage.getItem(KEY) || '{}');
  MOVABLE.forEach(({ id }) => {
    const o = src[id];
    if (o && (num(o.dx) || num(o.dz))) offsets[id] = { dx: num(o.dx), dz: num(o.dz) };
  });
} catch (e) { /* 저장값이 깨졌으면 옮기지 않은 상태로 */ }

// ---------------------------------------------------------------- Wall D 길이
// 다른 벽 길이는 wall-settings.js·table-settings.js에 있고, 사이드바 칸이 없는 Wall D 길이만 여기서 저장한다.
const SIZE_KEY = 'pmq-wall-extra-sizes-v2';
const WALL_D_DEFAULT = WALL_D.lengthMM;
export const WALL_D_LIMITS = [500, 10000];

export function setWallDLength(mm) {
  WALL_D.lengthMM = Math.min(WALL_D_LIMITS[1], Math.max(WALL_D_LIMITS[0], num(mm) || WALL_D_DEFAULT));
  saveSizes();
  return WALL_D.lengthMM;
}
export function resetWallDLength() { WALL_D.lengthMM = WALL_D_DEFAULT; saveSizes(); }
// 보기 전용 링크용 — 기본값이면 담지 않는다.
export function getExtraSizes() { return WALL_D.lengthMM === WALL_D_DEFAULT ? {} : { wallD: WALL_D.lengthMM }; }

function saveSizes() {
  if (VIEW_ONLY) return;
  try { localStorage.setItem(SIZE_KEY, JSON.stringify(getExtraSizes())); } catch (e) { /* 무시 */ }
}

try {
  const src = VIEW_ONLY ? (VIEW_PARAMS.q || {}) : JSON.parse(localStorage.getItem(SIZE_KEY) || '{}');
  if (src.wallD) WALL_D.lengthMM = Math.min(WALL_D_LIMITS[1], Math.max(WALL_D_LIMITS[0], num(src.wallD)));
} catch (e) { /* 기본값 */ }
