import { WALLS, POSTER_SIZES, ROOM_WIDTH_MM, ROOM_DEPTH_MM, WALL_D } from './constants.js';
import { buildLayout, countsSummary, autoFillWallCounts } from './pack.js';
import { renderLayoutView } from './view-layout.js';
import { PosterWall3D } from './view-3d.js';
import { tableSettings, TABLE_LIMITS, setTableValue, resetTableSettings, bookTableZs } from './table-settings.js';
import { VIEW_ONLY, VIEW_PARAMS, makeViewLink } from './share.js';
import { translateToEnglish } from './i18n-en.js';
import { WALL_HEIGHT_LIMITS, getWallGap, setWallHeight, setWallLength, setWallGap, resetWallSizes, place, getWallSizes, restoreWallSizes } from './wall-settings.js';
import { setA1Pool, a1Layout, A1_WALL_IDS } from './a1-grid.js';
import { MOVABLE, getOffset, getOffsets, setOffset, resetOffsets, replaceOffsets, setWallDLength, resetWallDLength, getExtraSizes } from './wall-positions.js';

const state = {
  pool: [],
  perWallCounts: {}, // { wall01: {A0,A1,A2}, ... }
  seed: 1,
  layout: null,
  view: 'three', // 처음 열면 3D PERSPECTIVE부터 보여 준다(index.html의 탭·패널 기본값과 맞춤)
};

let three = null;

async function loadPool() {
  const res = await fetch('posters.json', { cache: 'no-store' });
  state.pool = await res.json();
}

// Wall 02·03·D A1 포스터 — 일상의실천 홈페이지 최신 포스터 작업(tools/build_recent_a1.py로 만든 목록).
async function loadA1Posters() {
  const res = await fetch('a1-posters.json', { cache: 'no-store' });
  setA1Pool(await res.json());
}

function recompute() {
  state.layout = buildLayout({ perWallCounts: state.perWallCounts, pool: state.pool, seed: state.seed });
  // 시안 이미지가 지정된 벽은 자동 배치 결과를 쓰지 않는다(이미지를 그대로 표시).
  state.layout.walls.forEach((entry) => { if (entry.wall.image) entry.items = []; });
  // v2: Wall 02·03은 A1 격자(a1-grid.js) — Wall D 격자는 view-3d.js가 직접 그린다.
  const a1 = a1Layout();
  state.layout.walls.forEach((entry) => { if (a1[entry.wall.id]) entry.items = a1[entry.wall.id].items; });
  updateA1Count(a1);
  updateCountUI();
  renderActiveView();
}

const A1_NAMES = { wall02: 'Wall 02', wall03: 'Wall 03', wallD: 'Wall D' };
function updateA1Count(a1) {
  const el = document.getElementById('a1-count');
  if (!el) return;
  const fmt = (mm) => Math.round(mm).toLocaleString('en-US');
  const len = (id) => (id === 'wallD' ? WALL_D.lengthMM : WALLS.find((w) => w.id === id).lengthMM);
  const total = A1_WALL_IDS.reduce((s, id) => s + a1[id].count, 0);
  el.innerHTML = A1_WALL_IDS.map((id) => `<tr><td>${A1_NAMES[id]} <em>면 ${fmt(a1[id].span)}mm · ${a1[id].perRow}장 × ${a1[id].rows}단 · 간격 ${a1[id].gap}</em></td><td>${a1[id].count}장</td></tr>`).join('')
    + `<tr class="total-row"><td>TOTAL</td><td>${total}장</td></tr>`;
}

function updateCountUI() {
  const summary = countsSummary(state.layout);
  summary.forEach((s) => {
    const block = document.querySelector(`.wall-count-block[data-wall="${s.id}"]`);
    if (!block) return;
    block.querySelector('.wcb-total').textContent = s.requested;
    block.querySelector('.wcb-placed').textContent = s.placed;
    const warn = block.querySelector('.wcb-warn');
    if (s.unplaced > 0) {
      warn.hidden = false;
      warn.textContent = `⚠ 이 벽 면적을 초과해 ${s.unplaced}장을 배치하지 못했습니다.`;
    } else {
      warn.hidden = true;
    }
  });
}

function renderActiveView() {
  if (state.view === 'layout') {
    renderLayoutView(document.getElementById('view-layout'), state.layout);
  } else if (state.view === 'three') {
    ensureThree();
    three.setWalls(WALLS);
    three.setPosters(state.layout);
  }
}

function ensureThree() {
  if (three) return;
  three = new PosterWall3D(document.getElementById('three-canvas'));
  three.setCeilingLightsVisible(document.getElementById('toggle-lights').checked); // 기본은 꺼짐
  three.goTo('outside'); // 처음 열면 밖에서 창문 그래픽을 보는 뷰
  // 탑뷰에서 벽을 끄는 동안 사이드바 숫자를 따라 바꾸고, 놓으면 저장한 뒤 전체를 다시 짓는다.
  three.onDragMove = (id, dx, dz) => showWallPositions(id, dx, dz);
  three.onMove = (id, dx, dz) => moveWallBy(id, dx, dz);
  three.getItems = selectableItems;
  three.onBeforeChange = recordUndo;
  three.onResized = () => { place(); syncTableInputs(); refreshWalls(); };
}

// ---------------- 탑뷰에서 고르고 크기 바꾸기 — 벽·테이블의 바닥 윤곽(mm)과 가장자리 손잡이.
// rect = [x1, x2, z1, z2](mm), top = 윗면 높이(mm) — 윤곽선·손잡이를 그 높이에 그려 물체 위에 딱 얹힌다. 손잡이 edge는 rect에서 움직이는 변(0 x1, 1 x2, 2 z1, 3 z2), sym이면 맞은편 변도
// 반대로 같이 움직인다(가운데 기준으로 놓이는 테이블). apply(d)는 손잡이를 d(mm)만큼 끌었을 때 설정을 바꾼다.
// 벽은 반대쪽 끝이 제자리에 있도록 위치(옮긴 양)를 함께 고친다.
const cm = (mm) => Math.round(mm / 10).toLocaleString('en-US');
function selectableItems() {
  const ts = tableSettings, items = [];
  const [w1, w2, w3] = WALLS;
  // 벽 길이를 바꾸고, 시작점 쪽을 끌었으면 끝이 제자리에 있도록 시작점을 옮긴다. Wall02가 길어지면 Wall03이 밀리지 않게 되돌린다.
  const resizeWall = (w, newL, fromStart) => {
    const oldL = w.lengthMM, dL = setWallLength(w.id, newL) - oldL;
    if (fromStart) { const o = getOffset(w.id); if (w === w1) setOffset(w.id, o.dx - dL, o.dz); else setOffset(w.id, o.dx, o.dz - dL); }
    if (w === w2) { const o3 = getOffset('wall03'); setOffset('wall03', o3.dx, o3.dz - dL); }
  };
  [w1, w2, w3].forEach((w) => {
    const L = w.lengthMM, { x, z } = w.origin, alongX = w === w1;
    items.push({
      id: w.id, label: w.name, movable: true, top: w.heightMM, size: `${cm(L)} × ${cm(w.heightMM)} cm`,
      rect: alongX ? [x, x + L, z - 40, z + 40] : [x - 40, x + 40, z, z + L],
      handles: [
        { edge: alongX ? 0 : 2, apply: (d) => resizeWall(w, L - d, true) },
        { edge: alongX ? 1 : 3, apply: (d) => resizeWall(w, L + d, false) },
      ],
    });
  });
  { // Wall D
    const o = getOffset('wallD'), L = WALL_D.lengthMM, x = w3.origin.x + 40 + o.dx, z = WALL_D.zMM + o.dz;
    items.push({
      id: 'wallD', label: 'Wall D', movable: true, top: WALL_D.heightMM, size: `${cm(L)} × ${cm(WALL_D.heightMM)} cm`, rect: [x, x + L, z, z + WALL_D.thickMM],
      handles: [
        { edge: 0, apply: (d) => { const got = setWallDLength(L - d), oo = getOffset('wallD'); setOffset('wallD', oo.dx + (L - got), oo.dz); } },
        { edge: 1, apply: (d) => setWallDLength(L + d) },
      ],
    });
  }
  const oE = getOffset('wallE'), oP = getOffset('preface');
  const eCx = 20000 + oE.dx, face = ROOM_DEPTH_MM - 1310 + oE.dz;
  { // 컴퓨터 벽(Wall E) — 가운데 기준으로 놓이므로 한쪽 끝을 끌면 그만큼 가운데도 옮겨 반대쪽 끝을 지킨다.
    const L = ts.introLen;
    const resize = (newL, sign) => { const got = setTableValue('introLen', newL), o = getOffset('wallE'); setOffset('wallE', o.dx + sign * (got - L) / 2, o.dz); };
    items.push({
      id: 'wallE', label: '컴퓨터 벽', movable: true, top: ts.introH, size: `${cm(L)} × ${cm(ts.introH)} cm`, rect: [eCx - L / 2, eCx + L / 2, face - 100, face],
      handles: [{ edge: 0, apply: (d) => resize(L - d, -1) }, { edge: 1, apply: (d) => resize(L + d, 1) }],
    });
  }
  { // 서문 벽 — 커튼 쪽 끝(z2)에서 안쪽(z1)으로
    const L = ts.prefaceLen, x = eCx + ts.introLen / 2 + oP.dx, z2 = ROOM_DEPTH_MM - 700 + oE.dz + oP.dz;
    items.push({
      id: 'preface', label: '서문 벽', movable: true, top: ts.prefaceH, size: `${cm(L)} × ${cm(ts.prefaceH)} cm`, rect: [x - 100, x, z2 - L, z2],
      handles: [
        { edge: 2, apply: (d) => setTableValue('prefaceLen', L - d) },
        { edge: 3, apply: (d) => { const got = setTableValue('prefaceLen', L + d), o = getOffset('preface'); setOffset('preface', o.dx, o.dz + (got - L)); } },
      ],
    });
  }
  { // 도록 테이블 4개(같은 크기) — 가운데 기준이라 양쪽이 같이 늘고 준다
    const L = ts.bookLen, D = ts.bookDep;
    bookTableZs().forEach((zc, i) => {
      const z = zc * 1000;
      items.push({
        id: `book${i}`, label: '도록 테이블', top: ts.topH, size: `${cm(L)} × ${cm(D)} cm`, rect: [20000 - L / 2, 20000 + L / 2, z - D / 2, z + D / 2],
        handles: [
          { edge: 0, sym: true, apply: (d) => setTableValue('bookLen', L - 2 * d) },
          { edge: 1, sym: true, apply: (d) => setTableValue('bookLen', L + 2 * d) },
          { edge: 2, sym: true, apply: (d) => setTableValue('bookDep', D - 2 * d) },
          { edge: 3, sym: true, apply: (d) => setTableValue('bookDep', D + 2 * d) },
        ],
      });
    });
  }
  { // 보조(아이맥) 테이블 4개 — 뒷변은 컴퓨터 벽에 붙어 있어 앞변(z1)만 끈다
    const L = ts.sideLen, D = ts.sideDep, gap = ts.sideGap, back = face - 100 - 150;
    const x0 = eCx - (4 * L + 3 * gap) / 2;
    for (let i = 0; i < 4; i++) {
      const x1 = x0 + i * (L + gap);
      items.push({
        id: `side${i}`, label: '보조 테이블', top: ts.topH, size: `${cm(L)} × ${cm(D)} cm`, rect: [x1, x1 + L, back - D, back],
        handles: [
          { edge: 0, apply: (d) => setTableValue('sideLen', L - d) },
          { edge: 1, apply: (d) => setTableValue('sideLen', L + d) },
          { edge: 2, apply: (d) => setTableValue('sideDep', D - d) },
        ],
      });
    }
  }
  { // 리플렛 테이블(창 쪽, 가운데 기준) — 폭은 X, 길이는 Z
    const W = ts.leafWid, L = ts.leafLen, x = ROOM_WIDTH_MM - 1950, z = ROOM_DEPTH_MM / 2;
    items.push({
      id: 'leaf', label: '리플렛 테이블', top: ts.topH, size: `${cm(L)} × ${cm(W)} cm`, rect: [x - W / 2, x + W / 2, z - L / 2, z + L / 2],
      handles: [
        { edge: 0, sym: true, apply: (d) => setTableValue('leafWid', W - 2 * d) },
        { edge: 1, sym: true, apply: (d) => setTableValue('leafWid', W + 2 * d) },
        { edge: 2, sym: true, apply: (d) => setTableValue('leafLen', L - 2 * d) },
        { edge: 3, sym: true, apply: (d) => setTableValue('leafLen', L + 2 * d) },
      ],
    });
  }
  return items;
}

// ---------------- Per-wall poster-count panel ----------------

function buildCountPanel() {
  const root = document.getElementById('poster-counts');
  root.innerHTML = '<div class="ctrl-label">POSTER COUNT (벽별)</div>';
  WALLS.forEach((wall) => {
    const block = document.createElement('div');
    block.className = 'wall-count-block';
    block.dataset.wall = wall.id;
    block.innerHTML = `
      <div class="wall-count-head">
        <span class="wcb-name">${wall.name}</span>
        <span class="wcb-dim">${wall.lengthMM.toLocaleString()}mm</span>
        <span class="wcb-tag ${wall.material}">${wall.material === 'opaque' ? '불투명' : '반투명'}</span>
      </div>
      ${Object.keys(POSTER_SIZES).map((sizeKey) => {
        const s = POSTER_SIZES[sizeKey];
        return `
        <div class="count-row" data-size="${sizeKey}">
          <span class="count-name">${sizeKey} <em>${s.w}×${s.h}</em></span>
          <div class="count-input">
            <button class="step" data-dir="-1">−</button>
            <input type="number" min="0" max="300" value="0" />
            <button class="step" data-dir="1">+</button>
          </div>
        </div>`;
      }).join('')}
      <div class="wall-count-total">TOTAL <span class="wcb-total">0</span>장 · 배치됨 <span class="wcb-placed">-</span>장</div>
      <div class="count-warn wcb-warn" hidden></div>
      <button class="wall-count-fill" data-wall-fill="${wall.id}">이 벽 꽉 채우기</button>
    `;
    root.appendChild(block);
  });
}

function readCountsFromDOM(wallId) {
  const block = document.querySelector(`.wall-count-block[data-wall="${wallId}"]`);
  const counts = {};
  block.querySelectorAll('.count-row').forEach((row) => {
    counts[row.dataset.size] = parseInt(row.querySelector('input').value, 10) || 0;
  });
  return counts;
}

function writeCountsToDOM(wallId, counts) {
  const block = document.querySelector(`.wall-count-block[data-wall="${wallId}"]`);
  block.querySelectorAll('.count-row').forEach((row) => {
    row.querySelector('input').value = counts[row.dataset.size] || 0;
  });
}

function wireCountPanel() {
  document.querySelectorAll('.wall-count-block').forEach((block) => {
    const wallId = block.dataset.wall;
    const apply = () => {
      state.perWallCounts[wallId] = readCountsFromDOM(wallId);
      recompute();
    };
    block.querySelectorAll('.count-row').forEach((row) => {
      const input = row.querySelector('input');
      row.querySelectorAll('.step').forEach((btn) => {
        btn.addEventListener('click', () => {
          input.value = Math.max(0, (parseInt(input.value, 10) || 0) + parseInt(btn.dataset.dir, 10));
          apply();
        });
      });
      input.addEventListener('change', () => {
        input.value = Math.max(0, Math.min(300, parseInt(input.value, 10) || 0));
        apply();
      });
    });
    block.querySelector('[data-wall-fill]').addEventListener('click', () => {
      const wall = WALLS.find((w) => w.id === wallId);
      const filled = autoFillWallCounts(wall, state.pool, Date.now() % 2147483647);
      state.perWallCounts[wallId] = filled;
      writeCountsToDOM(wallId, filled);
      recompute();
    });
  });
}

// ---------------- Other UI wiring ----------------

function wireViewTabs() {
  document.querySelectorAll('.view-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.view-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const v = btn.dataset.view;
      state.view = v;
      document.querySelectorAll('.view-pane').forEach((p) => p.classList.remove('active'));
      document.getElementById(v === 'layout' ? 'view-layout' : 'view-three').classList.add('active');
      document.getElementById('camera-group').hidden = v !== 'three';
      renderActiveView();
      if (v === 'three') requestAnimationFrame(() => three && three._resize());
    });
  });
}

function wireActions() {
  document.getElementById('btn-random').addEventListener('click', () => {
    state.seed = Date.now() % 2147483647;
    recompute();
  });
  document.getElementById('btn-reset').addEventListener('click', () => {
    state.seed = 1;
    WALLS.forEach((wall) => {
      const filled = autoFillWallCounts(wall, state.pool, 1);
      state.perWallCounts[wall.id] = filled;
      writeCountsToDOM(wall.id, filled);
    });
    recompute();
  });
}

function wireCameraButtons() {
  document.querySelectorAll('.cam-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.cam-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      ensureThree();
      three.goTo(btn.dataset.cam);
    });
  });
}

// 실사 렌더 — 버튼을 누르면 지금 카메라로 경로 추적 렌더를 시작하고, 왼쪽 아래에 진행 상황과 저장 버튼을 띄운다.
// 렌더 중에 사이드바의 다른 버튼을 누르면(카메라·버전·표시 옵션 등) 렌더를 멈추고 미리보기로 돌아간다.
function wireRender() {
  const btn = document.getElementById('btn-render');
  const hud = document.getElementById('render-hud');
  const status = document.getElementById('render-status');
  const count = document.getElementById('render-count');
  const bar = document.getElementById('render-bar');
  const save = document.getElementById('render-save');
  const T = VIEW_ONLY
    ? { prepare: 'Preparing render…', render: 'Rendering', done: 'Render complete', idle: '' }
    : { prepare: null, render: '렌더 중', done: '렌더 완료', idle: '' };
  const onStatus = (s) => {
    if (s.phase === 'idle') { hud.hidden = true; btn.classList.remove('rendering'); return; }
    hud.hidden = false;
    btn.classList.add('rendering');
    status.textContent = s.phase === 'prepare' ? (T.prepare || s.text) : (T[s.phase] || s.text);
    const pct = s.progress != null ? Math.min(100, s.progress * 100) : 0;
    count.textContent = s.seconds != null ? `${s.seconds.toFixed(1)}${VIEW_ONLY ? 's' : '초'}` : '';
    bar.style.width = `${pct}%`;
    save.disabled = !(s.phase === 'render' || s.phase === 'done');
  };
  const stop = () => { if (three && three.realRender.active) three.realRender.stop(); };
  btn.addEventListener('click', () => {
    if (state.view !== 'three') document.querySelector('.view-tab[data-view="three"]').click();
    ensureThree();
    if (three.clearSelection) three.clearSelection(); // 선택 윤곽선이 렌더에 찍히지 않게
    const r = three.realRender;
    if (r.active) { r.stop(); return; }
    r.onStatus = onStatus;
    r.start();
  });
  save.addEventListener('click', () => three && three.realRender.save());
  document.getElementById('render-close').addEventListener('click', stop);
  document.querySelector('.panel').addEventListener('click', (e) => {
    if (!three || !three.realRender.active) return;
    if (e.target.closest('#btn-render, .cam-btn')) return; // 카메라 버튼은 렌더를 멈추지 않고 그 시점에서 다시 렌더한다
    if (e.target.closest('button, input, label')) stop();
  }, true);
}

function wireSceneToggles() {
  document.querySelectorAll('.ver-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.ver-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      if (three) three.setBookVersion(btn.dataset.ver);
    });
  });

  [['toggle-dims', 'setDimsVisible'], ['toggle-flow', 'setFlowVisible'], ['toggle-site', 'setSiteVisible'], ['toggle-perimeter', 'setPerimeterVisible'], ['toggle-columns', 'setColumnsVisible'], ['toggle-exits', 'setExitZonesVisible']].forEach(([id, fn]) => {
    document.getElementById(id).addEventListener('change', (e) => { if (three) three[fn](e.target.checked); });
  });
  document.getElementById('toggle-tables').addEventListener('change', (e) => {
    ensureThree();
    three.setTablesVisible(e.target.checked);
  });
  document.getElementById('toggle-people').addEventListener('change', (e) => {
    ensureThree();
    three.setPeopleVisible(e.target.checked);
  });
  document.getElementById('toggle-lights').addEventListener('change', (e) => {
    ensureThree();
    three.setCeilingLightsVisible(e.target.checked);
  });
}

// TABLE SIZE 입력 — 값이 바뀌면 3D 테이블·치수선을 다시 짓는다.
// SPACE 표에서 테이블 위치에 따라 바뀌는 거리 두 줄.
function updateSpaceRows() {
  const fmt = (m) => Math.round(m * 1000).toLocaleString('en-US');
  const zs = bookTableZs(), half = tableSettings.bookDep / 2000;
  const sideTop = ROOM_DEPTH_MM / 1000 - 1.31 - 0.1 - 0.15 - tableSettings.sideDep / 1000; // view-3d.js _buildProps와 같은 값
  document.getElementById('space-wall01-book').textContent = fmt(zs[0] - half - WALLS[0].origin.z / 1000);
  document.getElementById('space-book-side').textContent = fmt(sideTop - zs[3] - half);
}

// (소개 벽·서문 벽 입력칸은 WALL SIZE 표에 있지만 같은 설정 객체를 쓰므로 여기서 함께 묶는다.)
let syncTableInputs = () => {};
function wireTableSettings() {
  const inputs = [...document.querySelectorAll('.tbl-input[data-table]')];
  const sync = syncTableInputs = () => inputs.forEach((input) => { input.value = tableSettings[input.dataset.table]; });
  inputs.forEach((input) => {
    const [min, max] = TABLE_LIMITS[input.dataset.table];
    input.min = min; input.max = max;
    input.addEventListener('change', () => {
      input.value = setTableValue(input.dataset.table, input.value);
      updateSpaceRows();
      if (three) three.rebuildTables();
    });
  });
  document.getElementById('btn-table-reset').addEventListener('click', () => {
    resetTableSettings();
    sync();
    updateSpaceRows();
    if (three) three.rebuildTables();
  });
  sync();
}

// WALL SIZE의 길이·높이·통로 입력 — 값이 바뀌면 LAYOUT/3D의 벽과 치수선을 다시 짓는다.
function wireWallSizes() {
  const byId = (id) => WALLS.find((w) => w.id === id);
  const heights = [...document.querySelectorAll('[data-wall-height]')];
  const lengths = [...document.querySelectorAll('[data-wall-length]')];
  const gap = document.getElementById('wall-gap');
  const fmt = (mm) => Math.round(mm).toLocaleString('en-US');
  const sync = () => {
    heights.forEach((input) => { input.value = byId(input.dataset.wallHeight).heightMM; });
    lengths.forEach((input) => { input.value = byId(input.dataset.wallLength).lengthMM; });
    gap.value = getWallGap();
    // 벽 크기에서 따라 나오는 값(합계, 외벽까지 남는 거리)
    const [w1, , w3] = WALLS;
    document.getElementById('wall-total').textContent = fmt(WALLS.reduce((s, w) => s + w.lengthMM, 0) + getWallGap());
    document.getElementById('space-wall01-window').textContent = fmt(ROOM_WIDTH_MM - w1.origin.x - w1.lengthMM);
    document.getElementById('space-wall03-bottom').textContent = fmt(ROOM_DEPTH_MM - w3.origin.z - w3.lengthMM);
    document.getElementById('space-wall01-left').textContent = fmt(w1.origin.x);
    document.getElementById('space-wall01-top').textContent = fmt(w1.origin.z);
    showWallPositions();
  };
  // 도록 테이블은 Wall02·03 사이 문을 기준으로 놓이므로 벽 크기가 바뀌면 테이블·동선도 다시 짓는다.
  const apply = refreshWalls = () => { sync(); updateSpaceRows(); recompute(); if (three) three.rebuildTables(); };
  heights.forEach((input) => {
    [input.min, input.max] = WALL_HEIGHT_LIMITS;
    input.addEventListener('change', () => { setWallHeight(input.dataset.wallHeight, input.value); apply(); });
  });
  lengths.forEach((input) => {
    input.addEventListener('change', () => { setWallLength(input.dataset.wallLength, input.value); apply(); });
  });
  gap.addEventListener('change', () => { setWallGap(gap.value); apply(); });
  document.getElementById('btn-wall-reset').addEventListener('click', () => {
    resetWallSizes();
    resetWallDLength();
    resetTableSettings(true); // 소개 벽·서문 벽
    syncTableInputs();
    apply();
    if (three) three.rebuildTables();
  });
  sync();
}

// ---------------- WALL POSITION — 벽 시작점(mm). 탑뷰 드래그와 같은 값(wall-positions.js의 옮긴 양)을 쓴다.
let refreshWalls = () => {};

// 벽 시작점 — X는 왼쪽 외벽에서, Z는 상단 외벽에서(mm). view-3d.js가 벽을 놓는 자리와 같은 계산.
function wallStart(id) {
  const ts = tableSettings, oE = getOffset('wallE'), oP = getOffset('preface');
  if (id === 'wallD') { const o = getOffset('wallD'); return { x: WALLS[2].origin.x + 40 + o.dx, z: WALL_D.zMM + o.dz }; } // Wall03 앞면에서 시작, 윗면
  if (id === 'wallE') return { x: 20000 - ts.introLen / 2 + oE.dx, z: ROOM_DEPTH_MM - 1310 + oE.dz };                      // 왼쪽 끝, 뒷면
  if (id === 'preface') return { x: 20000 + ts.introLen / 2 + oE.dx + oP.dx, z: ROOM_DEPTH_MM - 700 + oE.dz + oP.dz };     // 입구 쪽 면, 커튼 쪽 끝
  const w = WALLS.find((v) => v.id === id);
  return { x: w.origin.x, z: w.origin.z };                                                                                 // 시작점(코너 쪽 끝)
}

// 끄는 중이면(dragId) 그 벽(컴퓨터 벽이면 서문 벽도) 숫자에 아직 저장하지 않은 이동량을 더해 보여 준다.
function showWallPositions(dragId, dx = 0, dz = 0) {
  document.querySelectorAll('#wall-pos-table tr[data-pos]').forEach((row) => {
    const id = row.dataset.pos, p = wallStart(id);
    const live = dragId && (id === dragId || (dragId === 'wallE' && id === 'preface'));
    row.querySelector('[data-axis="x"]').value = p.x + (live ? dx : 0);
    row.querySelector('[data-axis="z"]').value = p.z + (live ? dz : 0);
    row.classList.toggle('moved', !!getOffsets()[id]);
  });
}

function moveWallBy(id, dx, dz) {
  const o = getOffset(id), p = wallStart(id);
  // 시작점이 전시장 밖으로 나가지 않게 막는다.
  const cx = Math.min(ROOM_WIDTH_MM, Math.max(0, p.x + dx)) - p.x, cz = Math.min(ROOM_DEPTH_MM, Math.max(0, p.z + dz)) - p.z;
  setOffset(id, o.dx + cx, o.dz + cz);
  place();
  refreshWalls();
}

function wireWallPositions() {
  const table = document.getElementById('wall-pos-table');
  table.innerHTML = '<tr><td></td><td class="pos-head">X &nbsp;·&nbsp; Z (mm)</td></tr>' + MOVABLE.map(({ id, label, note }) => `
    <tr data-pos="${id}"><td>${label}${note ? ` <em>${note}</em>` : ''}</td>
    <td><input type="number" class="tbl-input" data-axis="x" step="100" inputmode="numeric" /> , <input type="number" class="tbl-input" data-axis="z" step="100" inputmode="numeric" /></td></tr>`).join('');
  table.querySelectorAll('tr[data-pos]').forEach((row) => {
    const id = row.dataset.pos;
    row.querySelectorAll('input').forEach((input) => {
      input.addEventListener('change', () => {
        const p = wallStart(id), v = Math.round(Number(input.value));
        if (!Number.isFinite(v)) { showWallPositions(); return; }
        if (input.dataset.axis === 'x') moveWallBy(id, v - p.x, 0); else moveWallBy(id, 0, v - p.z);
      });
    });
  });
  document.getElementById('btn-pos-reset').addEventListener('click', () => { resetOffsets(); place(); refreshWalls(); });
  showWallPositions();
}

// ---------------- 되돌리기 — Ctrl+Z(맥은 Cmd+Z)로 한 단계 전, Ctrl+Shift+Z(또는 Ctrl+Y)로 다시.
// 벽 크기·통로, 벽 위치(옮긴 양), 테이블·컴퓨터 벽·서문 벽 크기, Wall D 길이를 바꾸기 직전에 통째로 기록한다.
// 기록하는 곳: 사이드바 숫자 칸·되돌리기 버튼, 탑뷰에서 끌어 옮기기·크기 바꾸기.
const undoStack = [], redoStack = [];
const UNDO_LIMIT = 100;
const snapshot = () => JSON.stringify({ w: getWallSizes(), p: getOffsets(), t: { ...tableSettings }, d: WALL_D.lengthMM });
function recordUndo() {
  const s = snapshot();
  if (undoStack[undoStack.length - 1] !== s) undoStack.push(s);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
}
function restoreSnapshot(json) {
  const s = JSON.parse(json);
  restoreWallSizes(s.w);
  replaceOffsets(s.p);
  Object.entries(s.t).forEach(([k, v]) => setTableValue(k, v));
  setWallDLength(s.d);
  place();
  syncTableInputs();
  refreshWalls();
  if (three && three.refreshSelection) three.refreshSelection();
}
function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restoreSnapshot(undoStack.pop()); }
function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restoreSnapshot(redoStack.pop()); }

function wireUndo() {
  // 숫자 칸은 값이 바뀌어 적용되기 직전(캡처 단계)에, 되돌리기 버튼은 누르기 직전에 기록한다.
  document.addEventListener('change', (e) => { if (e.target.matches('.tbl-input')) recordUndo(); }, true);
  document.addEventListener('click', (e) => { if (e.target.closest('#btn-wall-reset, #btn-table-reset, #btn-pos-reset')) recordUndo(); }, true);
  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    if (e.target.matches && e.target.matches('input, textarea')) return; // 입력 중인 칸에서는 브라우저 기본 되돌리기
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
  });
}

// 편집 화면: 지금 설정을 담은 보기 전용 링크를 만들어 복사한다.
// 보기 전용 화면: 수정 칸을 잠그고, 링크에 담긴 전시 버전을 고른다.
function wireViewOnly() {
  if (VIEW_ONLY) {
    document.body.classList.add('view-only');
    translateToEnglish(); // 기획자 공유용 화면은 메뉴를 영어로
    document.querySelectorAll('.tbl-input').forEach((input) => { input.readOnly = true; input.tabIndex = -1; });
    const ver = document.querySelector(`.ver-btn[data-ver="${VIEW_PARAMS.v}"]`);
    if (ver) ver.click();
    return;
  }
  const btn = document.getElementById('btn-share');
  const out = document.getElementById('share-link');
  btn.addEventListener('click', async () => {
    const link = makeViewLink({
      t: tableSettings,
      h: Object.fromEntries(WALLS.map((w) => [w.id, w.heightMM])),
      l: { ...Object.fromEntries(WALLS.map((w) => [w.id, w.lengthMM])), gap: getWallGap() },
      v: document.querySelector('.ver-btn.active')?.dataset.ver,
      p: getOffsets(), // 옮긴 벽 위치
      q: getExtraSizes(), // Wall D 길이(사이드바 칸이 없는 크기)
    });
    out.value = link;
    out.hidden = false;
    out.select();
    try { await navigator.clipboard.writeText(link); btn.textContent = '복사됨 — 기획자에게 이 링크를 보내세요'; }
    catch (e) { btn.textContent = '아래 링크를 복사해 보내세요'; }
    setTimeout(() => { btn.textContent = '보기 전용 링크 복사'; }, 3000);
  });
}

async function main() {
  // 모든 벽이 시안 이미지로 고정돼 있으면 자동 배치용 컨트롤(수량·간격·랜덤)은 숨긴다.
  if (WALLS.every((w) => w.image || A1_WALL_IDS.includes(w.id))) { // v2: Wall 02·03은 A1 격자
    document.querySelectorAll('[data-auto-layout]').forEach((n) => { n.hidden = true; });
  }
  buildCountPanel();
  wireCountPanel();
  wireViewTabs();
  wireActions();
  wireCameraButtons();
  wireRender();
  wireSceneToggles();
  wireTableSettings();
  wireWallSizes();
  wireWallPositions();
  if (!VIEW_ONLY) wireUndo();
  updateSpaceRows();
  await loadPool();
  await loadA1Posters();

  // 기본값: 3벽 모두 "꽉 채우기" 결과로 시작 (레퍼런스처럼 A0/A1/A2가 고르게 섞여 촘촘하게 채워짐)
  WALLS.forEach((wall) => {
    const filled = autoFillWallCounts(wall, state.pool, 1);
    state.perWallCounts[wall.id] = filled;
    writeCountsToDOM(wall.id, filled);
  });

  recompute();
  wireViewOnly(); // 3D 뷰가 만들어진 뒤라야 링크의 전시 버전을 적용할 수 있다
  document.getElementById('loading').hidden = true;
}

main();
