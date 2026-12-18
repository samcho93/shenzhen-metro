/* 선전 지하철 PWA — 노선도 · 최적경로 · 시간표 */
(() => {
'use strict';
const M = window.METRO, ST = M.stations, LN = M.lines;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const NS = 'http://www.w3.org/2000/svg';
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const k in (attrs || {})) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
function sv(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  for (const k in (attrs || {})) e.setAttribute(k, attrs[k]);
  return e;
}
const store = {
  get(k, d) { try { const v = localStorage.getItem('szm:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('szm:' + k, JSON.stringify(v)); } catch {} }
};

/* ---------- model ---------- */
const nameIdx = new Map(ST.map((s, i) => [s.n, i]));
const posIn = LN.map(L => { const m = new Map(); L.st.forEach((s, i) => m.set(s, i)); return m; });
const stLines = ST.map(() => []);
LN.forEach((L, li) => L.st.forEach(si => stLines[si].push(li)));
const lineById = Object.fromEntries(LN.map((L, i) => [L.id, i]));
const LIAN = nameIdx.get('莲塘');

function badge(li, si) {          // label/color of a line at a station (2/8 through service)
  const L = LN[li];
  if (L.seg8 != null) {
    const p = posIn[li].get(si), p8 = posIn[li].get(L.seg8);
    if (p === p8 - 1) return { label: '2/8', color: L.color, text: '#fff' };
    if (p >= p8) return { label: '8', color: L.color8, text: '#fff' };
    return { label: '2', color: L.color, text: '#fff' };
  }
  return { label: L.label, color: L.color, text: L.text };
}
function lbEl(li, si, small) {
  const b = si == null ? { label: LN[li].label, color: LN[li].color, text: LN[li].text } : badge(li, si);
  return h('span', { class: 'lb' + (small ? ' sm' : '') + (LN[li].dashed ? ' dash' : ''), style: `background:${b.color};color:${b.text}` }, b.label);
}
function lineName(li) { const L = LN[li]; return L.id === '2/8' ? '2·8호선' : (L.id === '6b' ? '6호선 지선' : L.label + '호선'); }

/* ---------- time helpers ---------- */
const pad = n => String(n).padStart(2, '0');
const toMin = s => { const [a, b] = s.split(':').map(Number); return a * 60 + b; };
const fmt = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
function szNow() {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const hh = +p.find(x => x.type === 'hour').value % 24, mm = +p.find(x => x.type === 'minute').value;
  return hh * 60 + mm;
}
const lateFix = m => (m < 180 ? m + 1440 : m);      // after-midnight → +24h
// First/last train *departing* station `si` on line `li` in direction d ('A'|'B') — estimated from terminus times
function trainTimes(li, si, d) {
  const L = LN[li], n = L.st.length, p = posIn[li].get(si);
  const origin = d === 'A' ? 0 : n - 1;
  if (p === (d === 'A' ? n - 1 : 0)) return null;           // terminus: no departures in this direction
  const off = Math.abs(p - origin) * L.hop;
  const [f, l] = L[d];
  return { first: toMin(f) + off, last: lateFix(toMin(l)) + off, exact: p === origin };
}
const termOf = (li, d) => ST[d === 'A' ? LN[li].st[LN[li].st.length - 1] : LN[li].st[0]];

/* ---------- graph / routing ---------- */
const off = []; let NN = 0;
LN.forEach(L => { off.push(NN); NN += L.st.length; });
const nodeLine = new Int16Array(NN), nodePos = new Int16Array(NN), nodeSt = new Int16Array(NN);
LN.forEach((L, li) => L.st.forEach((si, p) => { const id = off[li] + p; nodeLine[id] = li; nodePos[id] = p; nodeSt[id] = si; }));
const stNodes = ST.map(() => []);
for (let i = 0; i < NN; i++) stNodes[nodeSt[i]].push(i);

function buildAdj(T) {
  const adj = Array.from({ length: NN }, () => []);
  LN.forEach((L, li) => {
    for (let p = 0; p < L.st.length - 1; p++) {
      const a = off[li] + p, b = a + 1;
      adj[a].push([b, L.hop, 0]); adj[b].push([a, L.hop, 0]);
    }
  });
  stNodes.forEach(ns => {
    for (const a of ns) for (const b of ns) if (a !== b) adj[a].push([b, T, 1]);
  });
  for (const [x, y, m] of M.virtual) {
    for (const a of stNodes[x]) for (const b of stNodes[y]) { adj[a].push([b, m, 2]); adj[b].push([a, m, 2]); }
  }
  return adj;
}
const MODES = {
  fast: { name: '최단시간', T: 5 },
  few:  { name: '환승 최소', T: 16 }
};
const adjCache = {};
function dijkstra(from, to, mode) {
  const adj = adjCache[mode] || (adjCache[mode] = buildAdj(MODES[mode].T));
  const dist = new Float64Array(NN).fill(Infinity), prev = new Int32Array(NN).fill(-1), pt = new Int8Array(NN);
  const heap = [];
  const push = (d, n) => { heap.push([d, n]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const t = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[i], heap[c]] = [heap[c], heap[i]]; i = c; } } return t; };
  for (const n of stNodes[from]) { dist[n] = 0; push(0, n); }
  let end = -1;
  while (heap.length) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    if (nodeSt[u] === to) { end = u; break; }
    for (const [v, w, t] of adj[u]) {
      const nd = d + w + (t ? 0.01 : 0);
      if (nd < dist[v]) { dist[v] = nd; prev[v] = u; pt[v] = t; push(nd, v); }
    }
  }
  if (end < 0) return null;
  const path = []; for (let n = end; n >= 0; n = prev[n]) path.push(n); path.reverse();
  return path;
}
function buildLegs(path) {
  const legs = []; let cur = null;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (nodeLine[a] === nodeLine[b]) {
      const li = nodeLine[a];
      if (!cur) { cur = { type: 'ride', li, stops: [nodeSt[a]] }; legs.push(cur); }
      cur.stops.push(nodeSt[b]);
    } else {
      cur = null;
      if (nodeSt[a] === nodeSt[b]) legs.push({ type: 'xfer', st: nodeSt[a], from: nodeLine[a], to: nodeLine[b], mins: MODES.fast.T });
      else { const v = M.virtual.find(([x, y]) => (x === nodeSt[a] && y === nodeSt[b]) || (y === nodeSt[a] && x === nodeSt[b])); legs.push({ type: 'walk', a: nodeSt[a], b: nodeSt[b], mins: v ? v[2] : 8 }); }
    }
  }
  for (const g of legs) if (g.type === 'ride') {
    const L = LN[g.li], p0 = posIn[g.li].get(g.stops[0]), p1 = posIn[g.li].get(g.stops.at(-1));
    g.dir = p1 > p0 ? 'A' : 'B'; g.hops = g.stops.length - 1; g.mins = g.hops * L.hop;
    g.km = g.hops * L.km; g.toward = termOf(g.li, g.dir);
  }
  return legs;
}
function fareOf(km) {
  if (km <= 4) return 2;
  if (km <= 12) return 2 + Math.ceil((km - 4) / 4);
  if (km <= 24) return 4 + Math.ceil((km - 12) / 6);
  return 6 + Math.ceil((km - 24) / 8);
}
function plan(from, to, mode, depart) {
  const path = dijkstra(from, to, mode);
  if (!path) return null;
  const legs = buildLegs(path);
  const wait = 3;
  let t = depart + wait, ride = 0, xf = 0, stops = 0, km = 0, nx = 0;
  for (const g of legs) {
    if (g.type === 'ride') {
      g.board = t;
      if (depart != null) {
        const tt = trainTimes(g.li, g.stops[0], g.dir);
        const tm = lateFix(t % 1440);
        if (tt) {
          if (tm > tt.last) g.warn = { bad: true, msg: `막차 이후일 수 있어요 (이 방향 막차 약 ${fmt(tt.last)})` };
          else if (tm < tt.first - 1) g.warn = { bad: false, msg: `첫차 전일 수 있어요 (첫차 약 ${fmt(tt.first)})` };
          else if (tm > tt.last - 20) g.warn = { bad: false, msg: `막차 임박 (약 ${fmt(tt.last)})` };
        }
      }
      t += g.mins; ride += g.mins; stops += g.hops; km += g.km;
    } else { t += g.mins; xf += g.mins; nx++; }
  }
  return { from, to, mode, legs, total: Math.round(ride + xf + wait), ride: Math.round(ride), transfers: legs.filter(g => g.type === 'xfer').length, stops, fare: fareOf(km), arrive: t, wait };
}

/* ---------- search ---------- */
function searchStations(q, limit = 12) {
  q = q.trim().toLowerCase().replace(/\s+/g, '');
  if (!q) return [];
  const out = [];
  ST.forEach((s, i) => {
    let sc = 0;
    if (s.n === q) sc = 100;
    else if (s.n.startsWith(q)) sc = 80;
    else if (s.n.includes(q)) sc = 60;
    else if (s.py === q) sc = 70;
    else if (s.py.startsWith(q)) sc = 55;
    else if (s.pi.startsWith(q)) sc = 40;
    else if (s.py.includes(q)) sc = 30;
    if (sc) out.push([sc + stLines[i].length * 0.5, i]);
  });
  return out.sort((a, b) => b[0] - a[0]).slice(0, limit).map(x => x[1]);
}
const recents = () => store.get('recent', []);
function pushRecent(si) { store.set('recent', [si, ...recents().filter(x => x !== si)].slice(0, 8)); }
const hubs = () => ST.map((s, i) => [stLines[i].length, i]).sort((a, b) => b[0] - a[0]).slice(0, 8).map(x => x[1]);

function stationRow(si) {
  const s = ST[si];
  return h('li', { 'data-si': si },
    h('span', { class: 'nm' }, s.n), h('span', { class: 'py' }, s.pd),
    h('span', { style: 'margin-left:auto;display:flex;gap:3px' }, stLines[si].map(li => lbEl(li, si, true))));
}
function attachSearch(input, onPick) {
  const wrap = input.parentElement;
  const ul = h('ul', { class: 'suggest', hidden: true });
  wrap.append(ul);
  let items = [], hl = -1;
  const render = () => {
    const q = input.value;
    ul.innerHTML = '';
    let list = q.trim() ? searchStations(q) : [];
    if (!q.trim()) {
      const r = recents();
      if (r.length) { ul.append(h('li', { class: 'hd' }, '최근 검색')); r.forEach(i => ul.append(stationRow(i))); }
      ul.append(h('li', { class: 'hd' }, '주요 환승역')); hubs().forEach(i => ul.append(stationRow(i)));
      items = [...ul.querySelectorAll('li[data-si]')].map(l => +l.dataset.si);
    } else {
      list.forEach(i => ul.append(stationRow(i))); items = list;
      if (!list.length) ul.append(h('li', { class: 'hd' }, '일치하는 역이 없어요 (한자·병음 모두 검색 가능)'));
    }
    hl = -1; ul.hidden = false;
  };
  const pick = si => { ul.hidden = true; input.blur(); onPick(si); };
  input.addEventListener('focus', () => { input.select(); render(); });
  input.addEventListener('input', render);
  input.addEventListener('keydown', e => {
    const lis = [...ul.querySelectorAll('li[data-si]')];
    if (e.key === 'ArrowDown') { hl = Math.min(hl + 1, lis.length - 1); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { hl = Math.max(hl - 1, 0); e.preventDefault(); }
    else if (e.key === 'Enter') { const t = lis[hl >= 0 ? hl : 0]; if (t) { pick(+t.dataset.si); e.preventDefault(); } }
    else if (e.key === 'Escape') { ul.hidden = true; }
    lis.forEach((l, i) => l.classList.toggle('hl', i === hl));
  });
  ul.addEventListener('pointerdown', e => { const li = e.target.closest('li[data-si]'); if (li) { e.preventDefault(); pick(+li.dataset.si); } });
  document.addEventListener('pointerdown', e => { if (!wrap.contains(e.target)) ul.hidden = true; });
}

/* ---------- toast / sheet / modal ---------- */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2200); }
function closeSheet() { const s = $('#sheet'); s.hidden = true; s.innerHTML = ''; }
function openStation(si) {
  const s = ST[si], sh = $('#sheet');
  sh.innerHTML = ''; sh.hidden = false;
  const now = szNow();
  sh.append(
    h('div', { class: 'grab' }),
    h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('h3', {}, s.n), h('div', { class: 'muted small' }, s.pd + ' · ' + stLines[si].map(li => lineName(li)).join(', '))),
      h('button', { class: 'icon-btn', onclick: closeSheet, 'aria-label': '닫기', style: 'color:var(--mute)' }, '✕')),
    h('div', { class: 'acts' },
      h('button', { class: 'btn', onclick: () => { setStation('from', si); closeSheet(); showTab('route'); } }, '출발'),
      h('button', { class: 'btn', onclick: () => { setStation('to', si); closeSheet(); showTab('route'); } }, '도착'),
      h('button', { class: 'btn ghost', onclick: () => { closeSheet(); showTab('time'); setTimeStation(si); } }, '시간표')),
    h('div', { style: 'margin-top:8px' }, stLines[si].flatMap(li => ['A', 'B'].map(d => {
      const tt = trainTimes(li, si, d);
      if (!tt) return null;
      const left = lateFix(now) <= tt.last ? tt.last - lateFix(now) : null;
      return h('div', { class: 'dirrow' },
        h('span', { class: 'row' }, lbEl(li, si, true), h('span', {}, `${termOf(li, d).n} 방면`)),
        h('span', {}, `${fmt(tt.first)} ~ ${fmt(tt.last)}`, left != null && left < 90 ? h('small', { class: 'muted' }, ` (막차 ${left}분 전)`) : null));
    }))),
    h('div', { class: 'muted small', style: 'margin-top:8px' }, '※ 평일 기준 추정치 (종점 시각 + 정차역 수 × 평균 소요시간)'));
}
function openInfo() {
  const m = $('#modal'); m.hidden = false; m.innerHTML = '';
  const box = h('div', { class: 'box' },
    h('h3', {}, '이 앱에 대해'),
    h('p', { class: 'muted small' }, `앱 v3 (실제 지도 지원) · 데이터 기준일 ${M.version} · 운영 노선 ${LN.length - 1}개(2·8호선 직통 포함, 6호선 지선 별도) · ${ST.length}개 역`),
    h('ul', { class: 'small' },
      h('li', {}, '노선·역 순서와 종점 첫차/막차는 深圳本地宝(bendibao) 및 선전시 정부 공개 자료를 정리한 것입니다.'),
      h('li', {}, '역별 첫차/막차, 소요시간, 요금은 종점 시각·평균 구간시간으로 계산한 ', h('b', {}, '추정치'), '입니다. 실제는 휴일·임시 연장운행·반쪽(구간) 막차에 따라 달라집니다.'),
      h('li', {}, '중요한 일정은 반드시 현장 안내 또는 공식 “深圳地铁” 앱으로 확인하세요.'),
      h('li', {}, '노선도는 실제 지리를 단순화한 개략도입니다(축척 없음).'),
      h('li', {}, '미개통 역(7호선 福邻, 13호선 西丽高铁站)은 제외했습니다. 신규 개통·연장은 data.js를 갱신하세요.'),
      h('li', {}, '환승은 같은 이름의 역에서 5분, 일부 역 밖 환승(红岭南↔大剧院, 华强路↔华强北, 东门↔老街)은 7~9분으로 가정합니다.')),
    h('button', { class: 'btn', style: 'margin-top:10px', onclick: () => m.hidden = true }, '닫기'));
  m.append(box);
  m.onclick = e => { if (e.target === m) m.hidden = true; };
}

/* ---------- ROUTE view ---------- */
const state = { from: store.get('from', null), to: store.get('to', null), mode: store.get('mode', 'fast'), auto: true, depart: szNow(), route: null };
const vr = $('#view-route');
let inFrom, inTo, resultBox, timeIn, autoBtn;
function setStation(which, si) {
  state[which] = si; store.set(which, si); pushRecent(si);
  const inp = which === 'from' ? inFrom : inTo; if (inp) inp.value = ST[si].n;
  runPlan();
}
function runPlan(scroll) {
  resultBox.innerHTML = '';
  state.route = null; drawRoute(null);
  const { from, to } = state;
  if (from == null || to == null) { resultBox.append(h('div', { class: 'empty' }, '출발역과 도착역을 입력하면', h('br'), '최적 경로를 찾아드려요.')); return; }
  if (from === to) { resultBox.append(h('div', { class: 'empty' }, '출발역과 도착역이 같아요.')); return; }
  if (state.auto) state.depart = szNow();
  const dep = state.depart;
  let r1 = plan(from, to, 'fast', dep); const r2 = plan(from, to, 'few', dep);
  if (r1 && r2 && r2.total <= r1.total && r2.transfers <= r1.transfers) r1 = r2;   // 시간이 같거나 빠르면 환승 적은 쪽
  const same = r2 && r1 && r2.transfers === r1.transfers && r2.total === r1.total;
  const chosen = state.mode === 'few' && r2 ? r2 : r1;
  state.route = chosen;
  resultBox.append(renderRoute(chosen, !same && (r1.transfers !== r2.transfers) ? { fast: r1, few: r2 } : null));
  drawRoute(chosen);
  if (scroll) resultBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function renderRoute(r, alts) {
  const box = h('div', {});
  if (alts) {
    const seg = h('div', { class: 'seg', style: 'margin-bottom:10px' },
      ['fast', 'few'].map(m => h('button', { class: state.mode === m ? 'on' : '', onclick: () => { state.mode = m; store.set('mode', m); runPlan(); } },
        `${MODES[m].name} · ${alts[m].total}분${alts[m].transfers ? ` · 환승 ${alts[m].transfers}` : ' · 직통'}`)));
    box.append(seg);
  }
  box.append(h('div', { class: 'card' },
    h('div', { class: 'sum' },
      h('div', {}, h('b', {}, r.total), h('small', {}, '분 (대기 포함)')),
      h('div', {}, h('b', {}, r.transfers), h('small', {}, '환승')),
      h('div', {}, h('b', {}, r.stops), h('small', {}, '정거장')),
      h('div', {}, h('b', {}, '¥' + r.fare), h('small', {}, '요금(추정)'))),
    r.arrive != null ? h('div', { class: 'muted small', style: 'margin-top:8px;text-align:center' }, `${fmt(state.depart)} 출발 → 약 ${fmt(r.arrive)} 도착 (선전 시각)`) : null));
  const card = h('div', { class: 'card' });
  const legs = r.legs;
  legs.forEach((g, i) => {
    if (g.type === 'ride') {
      const first = g.stops[0], last = g.stops.at(-1);
      const li = g.li;
      const ul = h('ul', { class: 'stops', hidden: true }, g.stops.slice(1, -1).map(s => h('li', {}, ST[s].n, h('small', {}, ' ' + ST[s].pd))));
      const tog = g.stops.length > 2 ? h('button', { class: 'link', onclick: () => { ul.hidden = !ul.hidden; tog.textContent = ul.hidden ? `정차 ${g.stops.length - 2}개 역 보기` : '접기'; } }, `정차 ${g.stops.length - 2}개 역 보기`) : null;
      card.append(h('div', { class: 'leg' },
        h('div', { class: 'bar' }, h('i', { style: `background:${badge(li, first).color}` })),
        h('div', { class: 'body' },
          h('div', { class: 'hd' }, lbEl(li, first), h('span', { class: 'stn' }, ST[first].n, h('small', {}, ST[first].pd)), g.board != null ? h('span', { class: 'tag' }, fmt(g.board) + ' 탑승') : null),
          h('div', { class: 'muted small', style: 'margin:2px 0' }, `${g.toward.n} 방면 · ${g.hops}개 역 · 약 ${Math.round(g.mins)}분`),
          tog, ul,
          g.warn ? h('span', { class: 'warn' + (g.warn.bad ? ' bad' : '') }, g.warn.msg) : null,
          h('div', { class: 'hd', style: 'margin-top:6px' }, h('span', { class: 'stn' }, '하차 ', ST[last].n, h('small', {}, ST[last].pd))))));
    } else if (g.type === 'xfer') {
      const fb = badge(g.from, g.st), tb = badge(g.to, g.st);
      card.append(h('div', { class: 'xfer' }, '🚶 환승', h('span', { class: 'lb sm', style: `background:${fb.color};color:${fb.text}` }, fb.label), '→', h('span', { class: 'lb sm', style: `background:${tb.color};color:${tb.text}` }, tb.label), `· ${ST[g.st].n} · 약 ${g.mins}분`));
    } else {
      card.append(h('div', { class: 'xfer' }, '🚶 역 밖 환승', `${ST[g.a].n} → ${ST[g.b].n} · 도보 약 ${g.mins}분`));
    }
  });
  box.append(card);
  box.append(h('button', { class: 'btn ghost', onclick: () => { showTab('map'); fitRoute(); } }, '노선도에서 경로 보기'));
  if (r.legs.some(g => g.warn?.bad)) box.append(h('p', { class: 'muted small' }, '※ 막차 경고는 종점 시각을 기준으로 한 추정입니다. 구간 막차가 있어 실제와 다를 수 있어요.'));
  return box;
}
function initRoute() {
  inFrom = h('input', { type: 'search', placeholder: '역 이름 / 병음 (예: 罗湖, luohu)', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  inTo = h('input', { type: 'search', placeholder: '역 이름 / 병음 (예: 机场东, jichangdong)', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  timeIn = h('input', { type: 'time', class: 'time-in', value: fmt(szNow()), onchange: () => { state.auto = false; state.depart = toMin(timeIn.value); autoBtn.classList.remove('on'); runPlan(); } });
  autoBtn = h('button', { class: 'chip on', onclick: () => { state.auto = true; timeIn.value = fmt(szNow()); autoBtn.classList.add('on'); runPlan(); } }, '선전 현재시각');
  const fF = h('div', { class: 'field grow' }, h('label', {}, '출발'), inFrom);
  const fT = h('div', { class: 'field grow' }, h('label', {}, '도착'), inTo);
  resultBox = h('div', {});
  vr.append(
    h('div', { class: 'card' },
      h('div', { class: 'row', style: 'align-items:flex-end' },
        h('div', { class: 'grow', style: 'display:grid;gap:8px' }, fF, fT),
        h('button', { class: 'swap', 'aria-label': '출발/도착 바꾸기', onclick: () => { const a = state.from, b = state.to; state.from = b; state.to = a; store.set('from', b); store.set('to', a); inFrom.value = b != null ? ST[b].n : ''; inTo.value = a != null ? ST[a].n : ''; runPlan(); } }, '⇅')),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('div', { class: 'grow' }, h('div', { class: 'muted small', style: 'margin:0 0 2px 2px' }, '출발 시각 (막차·첫차 확인)'), timeIn),
        h('div', { style: 'align-self:flex-end' }, autoBtn)),
      h('div', { class: 'seg', style: 'margin-top:10px' }, Object.entries(MODES).map(([k, v]) => h('button', { 'data-m': k, class: state.mode === k ? 'on' : '', onclick: e => { state.mode = k; store.set('mode', k); $$('.seg [data-m]', vr).forEach(b => b.classList.toggle('on', b.dataset.m === k)); runPlan(); } }, v.name)))),
    resultBox);
  attachSearch(inFrom, si => setStation('from', si));
  attachSearch(inTo, si => setStation('to', si));
  if (state.from != null) inFrom.value = ST[state.from].n;
  if (state.to != null) inTo.value = ST[state.to].n;
  runPlan();
}

/* ---------- TIMETABLE view ---------- */
const vt = $('#view-time');
let timeSt = store.get('timeSt', null), timeLine = store.get('timeLine', 0), timeBox, timeInput;
function setTimeStation(si) { timeSt = si; store.set('timeSt', si); pushRecent(si); if (timeInput) timeInput.value = ST[si].n; renderTime(); }
function renderTime() {
  timeBox.innerHTML = '';
  const now = lateFix(szNow());
  if (timeSt != null) {
    const si = timeSt;
    const c = h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('h2', { style: 'margin:0;font-size:18px' }, ST[si].n), h('div', { class: 'muted small' }, ST[si].pd)),
      h('button', { class: 'btn sm', onclick: () => { setStation('from', si); showTab('route'); } }, '여기서 출발')));
    stLines[si].forEach(li => {
      ['A', 'B'].forEach(d => {
        const tt = trainTimes(li, si, d); if (!tt) return;
        const left = tt.last - now;
        c.append(h('div', { class: 'dirrow' },
          h('span', { class: 'row' }, lbEl(li, si, true), h('span', {}, h('b', {}, termOf(li, d).n), ' 방면', h('div', { class: 'muted small' }, termOf(li, d).pd))),
          h('span', { style: 'text-align:right' }, h('div', {}, `첫차 ${fmt(tt.first)}`), h('div', {}, `막차 ${fmt(tt.last)}`),
            h('div', { class: 'small', style: `color:${left < 0 ? 'var(--bad)' : left < 45 ? 'var(--warn)' : 'var(--mute)'}` }, left < 0 && now > tt.first ? '운행 종료(추정)' : left < 0 ? '' : `막차까지 ${left}분`))));
      });
    });
    c.append(h('div', { class: 'muted small', style: 'margin-top:6px' }, '평일 기준 추정치. 종점 첫차/막차 + (정차역 수 × 평균 구간시간).'));
    timeBox.append(c);
  } else timeBox.append(h('div', { class: 'empty' }, '역을 검색하면 노선·방면별', h('br'), '첫차/막차를 보여드려요.'));
  // whole-line table
  const L = LN[timeLine];
  const sel = h('select', { class: 'time-in', style: 'margin-bottom:8px', onchange: e => { timeLine = +e.target.value; store.set('timeLine', timeLine); renderTime(); } },
    LN.map((l, i) => h('option', { value: i, selected: i === timeLine }, `${lineName(i)} · ${l.zh}`)));
  const tb = h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, '역'), h('th', {}, `→ ${termOf(timeLine, 'A').n}`), h('th', {}, `→ ${termOf(timeLine, 'B').n}`))),
    h('tbody', {}, L.st.map(si => {
      const a = trainTimes(timeLine, si, 'A'), b = trainTimes(timeLine, si, 'B');
      const cell = t => t ? h('td', {}, `${fmt(t.first)} / ${fmt(t.last)}`) : h('td', { class: 'muted' }, '—');
      return h('tr', { class: si === timeSt ? 'me' : '', onclick: () => openStation(si), style: 'cursor:pointer' }, h('td', {}, h('b', {}, ST[si].n), h('small', { class: 'muted', style: 'margin-left:4px' }, ST[si].pd)), cell(a), cell(b));
    })));
  timeBox.append(h('div', { class: 'card' }, h('h2', {}, '노선별 첫차 / 막차'), sel, h('div', { style: 'overflow:auto' }, tb)));
}
function initTime() {
  timeInput = h('input', { type: 'search', placeholder: '역 이름 / 병음', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  timeBox = h('div', {});
  vt.append(h('div', { class: 'card' }, h('div', { class: 'field' }, h('label', {}, '역 시간표 검색'), timeInput)), timeBox);
  attachSearch(timeInput, setTimeStation);
  if (timeSt != null) timeInput.value = ST[timeSt].n;
  renderTime();
}

/* ---------- LINES view ---------- */
function initLines() {
  const v = $('#view-lines');
  v.append(h('div', { class: 'muted small', style: 'margin:0 4px 8px' }, '노선을 눌러 정차역을 확인하세요. 역을 누르면 출발/도착 지정과 시간표를 볼 수 있어요.'));
  LN.forEach((L, li) => {
    const a = ST[L.st[0]], b = ST[L.st.at(-1)];
    const ul = h('ul', { class: 'strip', style: `--lc:${L.color}` }, L.st.map(si => {
      const others = stLines[si].filter(x => x !== li);
      return h('li', { class: others.length ? 'x' : '', onclick: () => openStation(si) },
        h('span', { class: 'dot', style: li === lineById['2/8'] ? `border-color:${badge(li, si).color}` : '' }),
        h('span', { class: 'nm' }, h('b', {}, ST[si].n), h('small', {}, ST[si].pd)),
        h('span', { class: 'bs' }, others.map(o => lbEl(o, si, true))));
    }));
    v.append(h('details', { class: 'card lcard' },
      h('summary', {}, lbEl(li), h('div', { class: 'grow' }, h('b', {}, `${lineName(li)}`), h('span', { class: 'muted small' }, ` ${L.zh}`),
        h('div', { class: 'muted small' }, `${a.n} ⇄ ${b.n} · ${L.st.length}개 역 · ${L.A[0]}~${L.A[1]}`))), ul));
  });
}

/* ---------- MAP view ---------- */
const vm = $('#view-map');
let svg, gRoute, gLabels, view = { cx: M.W / 2, cy: M.H / 2, s: 0.3 }, fitS = 0.3, mapReady = false, focusLine = null;
const stEls = [], lblEls = [];
function pathOf(ids) { return ids.map((si, i) => (i ? 'L' : 'M') + ST[si].x + ' ' + ST[si].y).join(''); }
function initMap() {
  vm.innerHTML = '';
  const wrap = h('div', { id: 'mapwrap' });
  svg = sv('svg', { id: 'mapsvg', xmlns: NS });
  const gl = sv('g'), gs = sv('g'); gRoute = sv('g'); gLabels = sv('g');
  LN.forEach((L, li) => {
    if (L.seg8 != null) {
      const p8 = posIn[li].get(L.seg8);
      gl.append(sv('path', { class: 'ln', 'data-l': li, d: pathOf(L.st.slice(0, p8)), stroke: L.color }));
      gl.append(sv('path', { class: 'ln', 'data-l': li, d: pathOf(L.st.slice(p8 - 1)), stroke: L.color8 }));
    } else gl.append(sv('path', { class: 'ln' + (L.dashed ? ' dash' : ''), 'data-l': li, d: pathOf(L.st), stroke: L.color }));
  });
  ST.forEach((s, si) => {
    const n = stLines[si].length;
    const isEnd = stLines[si].some(li => LN[li].st[0] === si || LN[li].st.at(-1) === si);
    const g = sv('g', { class: 'st' + (n > 1 ? ' x' : '') + (isEnd ? ' end' : ''), 'data-s': si });
    g.dataset.ls = stLines[si].join(',');
    g.append(sv('circle', { cx: s.x, cy: s.y, r: n > 1 ? 9.5 : 6.5 }));
    gs.append(g); stEls[si] = g;
    const t = sv('text', { class: 'lbl', 'data-s': si }); t.textContent = s.n; gLabels.append(t); lblEls[si] = t;
  });
  svg.append(gl, gs, gRoute, gLabels);
  wrap.append(svg);
  const leg = h('div', { class: 'legend' }, LN.map((L, li) => h('button', { 'data-l': li, onclick: () => setFocus(li) }, lbEl(li), lineName(li).replace('호선', ''))));
  const ctl = h('div', { class: 'mapctl' },
    h('button', { 'aria-label': '확대', onclick: () => zoomBy(1.5) }, '＋'),
    h('button', { 'aria-label': '축소', onclick: () => zoomBy(1 / 1.5) }, '－'),
    h('button', { 'aria-label': '전체', onclick: () => { fitAll(); } }, '⤢'));
  const geoBtn = h('button', { class: 'geobtn', onclick: () => {
    if (!window.L || !window.__szGeo) { toast('지도 모듈을 불러오지 못했어요'); return; }
    const on = window.__szGeo.toggle(vm); geoBtn.textContent = on ? '개략도로' : '실제 지도'; } }, '실제 지도');
  const hint = h('div', { class: 'maphint' }, '두 손가락으로 확대 · 역을 탭하세요');
  setTimeout(() => hint.style.opacity = 0, 3500);
  vm.append(wrap, leg, ctl, hint, geoBtn);
  bindMap(wrap);
  mapReady = true;
  fitAll();
}
function setFocus(li) {
  focusLine = focusLine === li ? null : li;
  svg.classList.toggle('focus', focusLine != null);
  $$('#mapsvg .ln').forEach(p => p.classList.toggle('on', +p.dataset.l === focusLine));
  stEls.forEach((g, si) => g.classList.toggle('on', focusLine != null && stLines[si].includes(focusLine)));
  $$('.legend button', vm).forEach(b => b.classList.toggle('on', +b.dataset.l === focusLine));
  if (focusLine != null) fitPoints(LN[focusLine].st.map(si => ST[si]));
  layoutLabels();
}
function applyView() {
  const r = svg.getBoundingClientRect();
  const vw = r.width / view.s, vh = r.height / view.s;
  svg.setAttribute('viewBox', `${view.cx - vw / 2} ${view.cy - vh / 2} ${vw} ${vh}`);
}
function fitPoints(pts, pad = 150) {
  const r = svg.getBoundingClientRect(); if (!r.width) return;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
  view.s = Math.min(r.width / (x1 - x0), (r.height - 60) / (y1 - y0), 5);
  view.cx = (x0 + x1) / 2; view.cy = (y0 + y1) / 2 + 20 / view.s;
  applyView(); scheduleLabels();
}
function fitAll() { const r = svg.getBoundingClientRect(); fitPoints(ST, 70); fitS = view.s; }
function fitRoute() {
  if (!mapReady) initMap();
  requestAnimationFrame(() => {
    if (state.route) { const ids = state.route.legs.flatMap(g => g.type === 'ride' ? g.stops : []); fitPoints(ids.map(i => ST[i])); }
  });
}
function zoomAt(f, px, py) {
  const r = svg.getBoundingClientRect();
  const ns = Math.min(7, Math.max(fitS * 0.9, view.s * f)); f = ns / view.s;
  const mx = view.cx + (px - r.width / 2) / view.s, my = view.cy + (py - r.height / 2) / view.s;
  view.s = ns; view.cx = mx - (px - r.width / 2) / ns; view.cy = my - (py - r.height / 2) / ns;
  applyView(); scheduleLabels();
}
function zoomBy(f) { const r = svg.getBoundingClientRect(); zoomAt(f, r.width / 2, r.height / 2); }
function bindMap(wrap) {
  const ptrs = new Map(); let moved = 0, last = null, pinch = null;
  wrap.addEventListener('pointerdown', e => { wrap.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; last = { x: e.clientX, y: e.clientY }; if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); } });
  wrap.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    const p = ptrs.get(e.pointerId), dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 1) { moved += Math.abs(dx) + Math.abs(dy); view.cx -= dx / view.s; view.cy -= dy / view.s; applyView(); scheduleLabels(); }
    else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      const r = svg.getBoundingClientRect();
      if (pinch) zoomAt(d / pinch, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      pinch = d; moved += 20;
    }
  });
  const up = e => {
    const had = ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (had && ptrs.size === 0 && moved < 8) tapAt(e.clientX, e.clientY);
  };
  wrap.addEventListener('pointerup', up); wrap.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); pinch = null; });
  wrap.addEventListener('wheel', e => { e.preventDefault(); const r = svg.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  window.addEventListener('resize', () => { if (mapReady && vm.classList.contains('active')) { applyView(); scheduleLabels(); } });
}
function toScreen(x, y) { const r = svg.getBoundingClientRect(); return [(x - view.cx) * view.s + r.width / 2, (y - view.cy) * view.s + r.height / 2]; }
function tapAt(cx, cy) {
  const r = svg.getBoundingClientRect(), px = cx - r.left, py = cy - r.top;
  let best = -1, bd = 26 * 26;
  ST.forEach((s, i) => { const [x, y] = toScreen(s.x, s.y), d = (x - px) ** 2 + (y - py) ** 2; if (d < bd) { bd = d; best = i; } });
  if (best >= 0) openStation(best); else closeSheet();
}
let labT;
function scheduleLabels() { clearTimeout(labT); labT = setTimeout(layoutLabels, 90); }
function layoutLabels() {
  const r = svg.getBoundingClientRect(); if (!r.width) return;
  const FS = 12, fs = FS / view.s;
  const placed = [];
  const hit = (b) => placed.some(p => !(b[2] < p[0] || b[0] > p[2] || b[3] < p[1] || b[1] > p[3]));
  const order = ST.map((s, i) => i).filter(i => !svg.classList.contains('focus') || stEls[i].classList.contains('on'))
    .sort((a, b) => (stLines[b].length - stLines[a].length));
  const show = new Set();
  // station dots occupy space too
  const dots = ST.map((s, i) => { const [x, y] = toScreen(s.x, s.y); return [x - 9, y - 9, x + 9, y + 9]; });
  const dotHit = (b, self) => dots.some((d, i) => i !== self && !(b[2] < d[0] || b[0] > d[2] || b[3] < d[1] || b[1] > d[3]));
  const routeSet = state.route ? new Set(state.route.legs.flatMap(g => g.type === 'ride' ? g.stops : [])) : null;
  const ord2 = routeSet ? [...order].sort((a, b) => (routeSet.has(b) - routeSet.has(a)) || (stLines[b].length - stLines[a].length)) : order;
  const minShow = view.s < fitS * 1.35 ? 2 : 1;   // zoomed out: only interchanges
  for (const i of ord2) {
    const s = ST[i], [x, y] = toScreen(s.x, s.y);
    if (x < -40 || y < -20 || x > r.width + 40 || y > r.height + 20) { lblEls[i].setAttribute('display', 'none'); continue; }
    if (stLines[i].length < minShow && !(routeSet && routeSet.has(i))) { lblEls[i].setAttribute('display', 'none'); continue; }
    const w = s.n.length * FS * 1.02 + 6, hgt = FS + 4, gap = 12;
    const cands = [[x + gap, y - hgt / 2, 'start'], [x - gap - w, y - hgt / 2, 'end'], [x - w / 2, y - gap - hgt, 'middle'], [x - w / 2, y + gap, 'middle'],
      [x + gap * .8, y - gap - hgt * .6, 'start'], [x - gap * .8 - w, y + gap * .1, 'end']];
    let ok = null;
    for (const c of cands) { const b = [c[0], c[1], c[0] + w, c[1] + hgt]; if (!hit(b) && !dotHit(b, i)) { ok = [c, b]; break; } }
    if (!ok) { lblEls[i].setAttribute('display', 'none'); continue; }
    placed.push(ok[1]);
    const [c] = ok, el = lblEls[i];
    const anchor = c[2], bx = anchor === 'start' ? c[0] : anchor === 'end' ? c[0] + w : c[0] + w / 2;
    el.removeAttribute('display');
    el.setAttribute('font-size', fs); el.setAttribute('stroke-width', (3.2 / view.s).toFixed(2));
    el.setAttribute('text-anchor', anchor);
    el.setAttribute('x', s.x + (bx - x) / view.s); el.setAttribute('y', s.y + (c[1] + hgt / 2 - y) / view.s + fs * 0.35);
  }
}
function drawRoute(r) {
  if (window.__szGeo) window.__szGeo.drawRoute(r);
  if (!mapReady) return;
  gRoute.innerHTML = '';
  svg.classList.toggle('has-route', !!r);
  stEls.forEach(g => g.classList.remove('on'));
  if (!r) { layoutLabels(); return; }
  const rideLegs = r.legs.filter(g => g.type === 'ride');
  const all = rideLegs.flatMap(g => g.stops);
  gRoute.append(sv('path', { class: 'route-under', d: rideLegs.map(g => pathOf(g.stops)).join('') }));
  rideLegs.forEach(g => {
    const L = LN[g.li];
    if (L.seg8 != null) {   // split color at the 2/8 boundary
      const p8 = posIn[g.li].get(L.seg8);
      let seg = [g.stops[0]], col = posIn[g.li].get(g.stops[0]) >= p8 ? L.color8 : L.color;
      for (let i = 1; i < g.stops.length; i++) {
        const c = posIn[g.li].get(g.stops[i]) >= p8 ? L.color8 : L.color;
        if (c !== col && !(g.stops[i] === LIAN)) { gRoute.append(sv('path', { class: 'route-ln', d: pathOf(seg), stroke: col })); seg = [g.stops[i - 1]]; col = c; }
        seg.push(g.stops[i]);
      }
      gRoute.append(sv('path', { class: 'route-ln', d: pathOf(seg), stroke: col }));
    } else gRoute.append(sv('path', { class: 'route-ln', d: pathOf(g.stops), stroke: L.color }));
  });
  // walking transfers
  r.legs.filter(g => g.type === 'walk').forEach(g => gRoute.append(sv('path', { d: pathOf([g.a, g.b]), stroke: '#888', 'stroke-width': 4, 'stroke-dasharray': '6 6', fill: 'none' })));
  all.forEach(si => stEls[si].classList.add('on'));
  const pin = (si, label, color) => {
    const g = sv('g', { class: 'pin' });
    g.append(sv('circle', { cx: ST[si].x, cy: ST[si].y - 34, r: 15, fill: color }), sv('path', { d: `M${ST[si].x - 8} ${ST[si].y - 24}L${ST[si].x} ${ST[si].y - 8}L${ST[si].x + 8} ${ST[si].y - 24}Z`, fill: color }));
    const t = sv('text', { x: ST[si].x, y: ST[si].y - 29 }); t.textContent = label; g.append(t); gRoute.append(g);
  };
  pin(r.from, '출', '#0b5fa5'); pin(r.to, '도', '#d92d20');
  r.legs.filter(g => g.type === 'xfer').forEach(g => { const c = sv('circle', { cx: ST[g.st].x, cy: ST[g.st].y, r: 15, fill: 'none', stroke: '#111', 'stroke-width': 3 }); gRoute.append(c); });
  layoutLabels();
}

/* ---------- tabs / boot ---------- */
function showTab(name) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  closeSheet();
  if (name === 'map') {
    if (!mapReady) initMap();
    else { applyView(); drawRoute(state.route); layoutLabels(); }
  }
  store.set('tab', name);
}
$$('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('#btn-info').addEventListener('click', openInfo);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheet(); $('#modal').hidden = true; } });
function clock() { $('#sz-clock').textContent = fmt(szNow()); if (state.auto && timeIn && document.activeElement !== timeIn) timeIn.value = fmt(szNow()); }
setInterval(clock, 20000); clock();

initRoute(); initTime(); initLines();
const t0 = store.get('tab', 'route'); if (t0 !== 'route' && t0 !== 'map') showTab(t0);

// expose for tests
window.__sz = { state, openStation, stLines, posIn, badge, lbEl, plan, searchStations, trainTimes, fareOf, ST, LN, nameIdx };

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
})();
