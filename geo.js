/* 실제 지도 보기 (Leaflet + OpenStreetMap). 역 좌표는 OSM Overpass에서 최초 1회 받아 기기에 저장합니다. */
(() => {
'use strict';
const Z = () => window.__sz;
const KEY = 'szm:geo2';
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.openstreetmap.fr/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const BB = '(22.35,113.70,22.90,114.70)';
const Q1 = '[out:json][timeout:40];(node["station"="subway"]' + BB + ';node["railway"="station"]["subway"="yes"]' + BB + ';);out body;';
const Q2 = '[out:json][timeout:60];(nwr["railway"="station"]["network"~"深圳|Shenzhen"]' + BB + ';nwr["public_transport"="station"]["subway"="yes"]' + BB + ';nwr["railway"="station"]["operator"~"深圳地铁|Shenzhen Metro"]' + BB + ';);out center tags;';
const norm = s => (s || '').replace(/[（(].*?[）)]/g, '').replace(/地铁站$|地铁$|站$/g, '').replace(/[\s·\-]/g, '');
let map, layer, routeLayer, coords = null, wrap, msg, active = false, host;
function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
function save(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} }

async function fetchOverpass(q) {
  const errs = [];
  for (const u of ENDPOINTS) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 70000);
      const r = await fetch(u, { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: ctl.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      const txt = await r.text(); clearTimeout(t);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (txt.trimStart()[0] !== '{') throw new Error('서버 혼잡/오류 응답');
      const els = JSON.parse(txt).elements || [];
      if (els.length) return els;
      throw new Error('빈 응답');
    } catch (e) { errs.push(new URL(u).host + ': ' + (e.name === 'AbortError' ? '시간초과' : e.message)); }
  }
  throw new Error(errs.join(' / '));
}
function match(elements) {
  const { ST } = Z();
  const by = new Map();
  for (const e of elements) {
    const la = e.lat ?? e.center?.lat, lo = e.lon ?? e.center?.lon;
    if (la == null || lo == null) continue;
    const t = e.tags || {};
    const names = [t['name:zh'], t['name:zh-Hans'], t['name:zh-CN'], t.name, t.official_name, t['official_name:zh']].filter(Boolean);
    for (const n of new Set(names.flatMap(x => x.split(/[;/]/)))) { const k = norm(n); if (!k) continue; if (!by.has(k)) by.set(k, []); by.get(k).push([la, lo]); }
  }
  const out = {}; let ok = 0;
  ST.forEach((s, i) => {
    const pts = by.get(norm(s.n));
    if (!pts) return;
    // 같은 이름이 여러 곳이면(동명 역) 가장 밀집한 쪽 하나로 — 선전 중심부 기준으로 가장 가까운 점 군집
    let lat = 0, lon = 0;
    if (pts.length > 1) {
      const c = pts.map(p => ({ p, n: pts.filter(q => Math.abs(q[0] - p[0]) < .006 && Math.abs(q[1] - p[1]) < .006).length })).sort((a, b) => b.n - a.n)[0].p;
      const near = pts.filter(q => Math.abs(q[0] - c[0]) < .006 && Math.abs(q[1] - c[1]) < .006);
      lat = near.reduce((a, q) => a + q[0], 0) / near.length; lon = near.reduce((a, q) => a + q[1], 0) / near.length;
    } else [lat, lon] = pts[0];
    out[i] = [+lat.toFixed(5), +lon.toFixed(5)]; ok++;
  });
  return { v: Z().ST.length, at: Date.now(), ok, c: out, n: elements.length, miss: ST.filter((_, i) => !out[i]).map(x => x.n) };
}
async function ensureCoords() {
  const cached = load();
  if (cached && cached.v === Z().ST.length && cached.ok > 200 && cached.miss) return cached;
  msg.textContent = '역 좌표를 내려받는 중… (최초 1회, 최대 1~2분)';
  let els = await fetchOverpass(Q1), g = match(els);
  if (g.ok < 300) { try { els = els.concat(await fetchOverpass(Q2)); g = match(els); } catch {} }
  if (g.ok < 10) throw new Error(`받은 역 ${g.n}개 중 일치 ${g.ok}개`);
  if (g.ok > 200) save(g);
  return g;
}
function build() {
  const { ST, LN, lbEl, openStation, stLines, badge } = Z();
  if (layer) layer.remove();
  layer = L.layerGroup().addTo(map);
  const missing = new Set();
  LN.forEach((l, li) => {
    const segs = [[]];
    l.st.forEach(si => { const c = coords.c[si]; if (c) segs.at(-1).push([c, si]); else { missing.add(si); segs.push([]); } });
    // 좌표 없는 역이 끼어 있어도 선이 끊기지 않게 이어 그림(해당 구간은 직선 근사)
    const pts = l.st.filter(si => coords.c[si]).map(si => ({ c: coords.c[si], si }));
    if (pts.length < 2) return;
    if (l.seg8 != null) {
      const k = pts.findIndex(p => p.si === l.seg8);
      const cut = k < 0 ? pts.length : k;
      L.polyline(pts.slice(0, cut + 1).map(p => p.c), { color: l.color, weight: 4, opacity: .9 }).addTo(layer);
      if (k >= 0) L.polyline(pts.slice(k - 0).map(p => p.c), { color: l.color8, weight: 4, opacity: .9 }).addTo(layer);
    } else L.polyline(pts.map(p => p.c), { color: l.color, weight: 4, opacity: .9, dashArray: l.dashed ? '8 6' : null }).addTo(layer);
  });
  ST.forEach((s, si) => {
    const c = coords.c[si]; if (!c) return;
    const x = stLines[si].length > 1;
    const m = L.circleMarker(c, { radius: x ? 6 : 4, color: '#222', weight: x ? 2 : 1.5, fillColor: '#fff', fillOpacity: 1 }).addTo(layer);
    m.bindTooltip(s.n, { permanent: false, direction: 'top', offset: [0, -4] });
    m.on('click', () => openStation(si));
  });
  const lab = L.layerGroup().addTo(layer);
  const upd = () => { lab.clearLayers(); if (map.getZoom() < 12) return;
    const b = map.getBounds().pad(.05), z = map.getZoom();
    ST.forEach((s, si) => { const c = coords.c[si]; if (!c || !b.contains(c)) return; if (z < 14 && stLines[si].length < 2) return;
      L.marker(c, { interactive: false, icon: L.divIcon({ className: 'geo-lbl', html: s.n, iconSize: null, iconAnchor: [-8, 8] }) }).addTo(lab); }); };
  map.off('moveend', map._szupd); map._szupd = upd; map.on('moveend', upd); upd();
  msg.textContent = coords.ok < ST.length ? `OSM 좌표 ${coords.ok}/${ST.length}개 역 일치 (받은 ${coords.n ?? '?'}개). 못 찾은 역: ${(coords.miss || []).slice(0, 8).join(', ')}${(coords.miss || []).length > 8 ? ' …' : ''}` : '';
  drawRoute(Z().state.route);
}
function drawRoute(r) {
  if (!map || !coords) return;
  if (routeLayer) routeLayer.remove();
  if (!r) return;
  const { LN, ST } = Z();
  routeLayer = L.layerGroup().addTo(map);
  const all = [];
  r.legs.forEach(g => {
    if (g.type !== 'ride') return;
    const pts = g.stops.filter(si => coords.c[si]).map(si => coords.c[si]);
    all.push(...pts);
    if (pts.length > 1) { L.polyline(pts, { color: '#fff', weight: 11, opacity: .95 }).addTo(routeLayer); L.polyline(pts, { color: Z().badge(g.li, g.stops[0]).color, weight: 7 }).addTo(routeLayer); }
  });
  const pin = (si, t, col) => { const c = coords.c[si]; if (c) L.marker(c, { icon: L.divIcon({ className: '', html: `<div class="geo-pin" style="background:${col}">${t}</div>`, iconSize: [26, 26], iconAnchor: [13, 26] }) }).addTo(routeLayer); };
  pin(r.from, '출', '#0b5fa5'); pin(r.to, '도', '#d92d20');
  if (all.length) map.invalidateSize(); map.fitBounds(L.latLngBounds(all), { paddingTopLeft: [30, 70], paddingBottomRight: [30, 90] });
}
async function show() {
  active = true; host.classList.add('geo-on');
  if (!wrap) {
    wrap = document.createElement('div'); wrap.id = 'geowrap';
    const m = document.createElement('div'); m.id = 'geomap';
    msg = document.createElement('div'); msg.className = 'geo-msg';
    wrap.append(m, msg); host.append(wrap);
    map = L.map(m, { zoomControl: false, attributionControl: true, preferCanvas: true }).setView([22.56, 114.07], 11);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  }
  setTimeout(() => map.invalidateSize(), 50);
  if (!coords) {
    try { coords = await ensureCoords(); build(); }
    catch (e) {
      msg.innerHTML = '';
      const b = document.createElement('button'); b.className = 'btn sm'; b.textContent = '다시 시도';
      b.onclick = () => { if (active) show(); };
      msg.append('역 좌표를 받지 못했어요 (' + (e.message || e) + '). 인터넷 연결을 확인하세요. ', b);
    }
  } else build();
}
function hide() { active = false; host.classList.remove('geo-on'); }
window.__szGeo = {
  toggle(h) { host = h; active ? hide() : show(); return active; },
  isOn: () => active,
  drawRoute,
  reset() { try { localStorage.removeItem(KEY); } catch {} coords = null; }
};
})();
