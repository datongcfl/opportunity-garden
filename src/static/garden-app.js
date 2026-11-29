import { createDemoDeskDoc, DEMO_RADAR_SNAPSHOTS } from './demo-data.js';

const canvasWrap = document.getElementById('canvasWrap');
const canvas = document.getElementById('gardenCanvas');
const ctx = canvas.getContext('2d');

const originSelect = document.getElementById('originSelect');
const importJsonInput = document.getElementById('importJsonInput');
const statBranches = document.getElementById('statBranches');
const statSources = document.getElementById('statSources');
const statStrong = document.getElementById('statStrong');
const aspectToggleBtn = document.getElementById('aspectToggleBtn');
const exportPngBtn = document.getElementById('exportPngBtn');
const labelsToggleBtn = document.getElementById('labelsToggleBtn');
const cinemaBtn = document.getElementById('cinemaBtn');
const cinemaExitBtn = document.getElementById('cinemaExitBtn');
const cinemaCaption = document.getElementById('cinemaCaption');
const playBtn = document.getElementById('playBtn');
const replayBtn = document.getElementById('replayBtn');
const scrubber = document.getElementById('scrubber');
const pctReadout = document.getElementById('pctReadout');
const phaseBadge = document.getElementById('phaseBadge');
const phaseDesc = document.getElementById('phaseDesc');
const drawer = document.getElementById('drawer');
const drawerKicker = document.getElementById('drawerKicker');
const drawerTitle = document.getElementById('drawerTitle');
const drawerBody = document.getElementById('drawerBody');
const drawerClose = document.getElementById('drawerClose');
const hoverTip = document.getElementById('hoverTip');

// Unified 5-stage semantic tokens aligned with shadcn/ui & opportunity-radar
const COLORS = {
  bg: '#09090b',
  cardBg: '#111114',
  cardBorder: 'rgba(255, 255, 255, 0.10)',
  text: '#fafafa',
  muted: '#a1a1aa',
  dim: '#71717a',
  seed: '#71717a',     // none / seed
  sprout: '#34d399',   // evidence / Radar A
  verify: '#38bdf8',   // Radar B
  strong: '#f59e0b',   // strong / bloom
  amber: '#f59e0b',    // alias for strong / bloom
  fruit: '#eab308',    // validated / fruit
  falsified: '#ef4444',// red-line flash
  danger: '#ef4444',   // alias for falsified
  dead: '#3f3f46',     // severed conduit
};

const app = {
  doc: createDemoDeskDoc(),
  originId: null,
  radarDetail: null,
  progress: 0,
  playing: true,
  showLabels: true,
  portrait: false,
  time: 0,
  lastTs: performance.now(),
  scene: null,
  hitTargets: [],
  hoveredTarget: null,
  dotMatrix: [],
  feedPulses: [],
  branchPulses: [],
};

let W = window.innerWidth;
let H = window.innerHeight;
let DPR = Math.min(window.devicePixelRatio || 1, 2);

function resize() {
  const rect = canvasWrap.getBoundingClientRect();
  W = Math.max(320, Math.round(rect.width || window.innerWidth));
  H = Math.max(460, Math.round(rect.height || window.innerHeight));
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (app.originId) rebuildScene();
}
window.addEventListener('resize', resize);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function cubicPt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return {
    x: u*u*u*p0.x + 3*u*u*t*p1.x + 3*u*t*t*p2.x + t*t*t*p3.x,
    y: u*u*u*p0.y + 3*u*u*t*p1.y + 3*u*t*t*p2.y + t*t*t*p3.y,
  };
}
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function clipLabel(text, maxChars) {
  const s = String(text || '');
  return s.length > maxChars ? s.slice(0, maxChars - 1) + '…' : s;
}

function collectSubtree(doc, originId) {
  const nodeMap = new Map(doc.nodes.map(n => [n.id, n]));
  const origin = nodeMap.get(originId);
  if (!origin) return { origin: null, branches: [], toolsByParent: new Map() };

  const adj = new Map();
  for (const e of doc.edges || []) {
    if (!adj.has(e.source)) adj.set(e.source, []);
    adj.get(e.source).push(e.target);
  }

  const visited = new Set([originId]);
  const level1 = [];
  const toolsByParent = new Map();

  for (const cid of adj.get(originId) || []) {
    if (visited.has(cid)) continue;
    const ch = nodeMap.get(cid);
    if (!ch) continue;
    visited.add(cid);
    level1.push(ch);

    const queue = [...(adj.get(cid) || [])];
    const sub = [];
    while (queue.length) {
      const sid = queue.shift();
      if (visited.has(sid)) continue;
      const sn = nodeMap.get(sid);
      if (!sn) continue;
      visited.add(sid);
      sub.push(sn);
      for (const nxt of adj.get(sid) || []) {
        if (!visited.has(nxt)) queue.push(nxt);
      }
    }
    toolsByParent.set(cid, sub);
  }
  return { origin, branches: level1, toolsByParent };
}

function makeBezier(p0, p3, verticalBias = false) {
  if (verticalBias) {
    const dy = p3.y - p0.y;
    return { p0, p1: { x: p0.x, y: p0.y + dy * 0.55 }, p2: { x: p3.x, y: p3.y - dy * 0.55 }, p3 };
  }
  const dx = p3.x - p0.x;
  return { p0, p1: { x: p0.x + dx * 0.52, y: p0.y }, p2: { x: p3.x - dx * 0.52, y: p3.y }, p3 };
}

function rebuildScene() {
  const { origin, branches, toolsByParent } = collectSubtree(app.doc, app.originId);
  if (!origin) return;

  const rand = mulberry32(hashStr(origin.id + ':' + W + 'x' + H));
  const radarCov = app.radarDetail && app.radarDetail.coverage;
  const radarSources = (app.radarDetail && Array.isArray(app.radarDetail.sources)) ? app.radarDetail.sources : [];
  const radarClaims = (app.radarDetail && app.radarDetail.claims && Array.isArray(app.radarDetail.claims.claims))
    ? app.radarDetail.claims.claims : [];
  const strongCount = radarCov && radarCov.summary ? (radarCov.summary.strong || 0) : 0;
  const highClaimsCount = radarClaims.filter(c => c.label === 'high').length;
  const verifiedSources = radarSources.filter(s => s.quote_verified === 'true');

  statBranches.textContent = String(branches.length);
  statSources.textContent = String(radarSources.length);
  statStrong.textContent = String(strongCount);

  const isPortrait = app.portrait || W < 620;
  const topPad = isPortrait ? 68 : 82;
  const botPad = isPortrait ? 132 : 126;
  const usableH = Math.max(240, H - topPad - botPad);

  // Separate and prioritize branches: living starred first, then exploring, then falsified
  const living = branches.filter(b => b.status !== 'falsified');
  const falsified = branches.filter(b => b.status === 'falsified');
  living.sort((a, b) => {
    const sa = (a.status === 'starred' ? 10 : 0) + (a.valid || 0) * 2 + (a.evidence || []).filter(Boolean).length;
    const sb = (b.status === 'starred' ? 10 : 0) + (b.valid || 0) * 2 + (b.evidence || []).filter(Boolean).length;
    return sb - sa;
  });
  const orderedBranches = [...living, ...falsified];

  // Layout coordinates for: Dual Radars -> Seed Hub -> Branch Cards -> Tool/Outcome Nodes
  let radarA, radarB, seedHub;
  const cardNodes = [];
  const toolNodes = [];
  const conduits = []; // { id, curve, kind, tStart, tEnd, color, isFalsified, isHero }

  if (isPortrait) {
    // 9:16 vertical flow: Bottom Dual Radars -> Lower-Mid Seed Hub -> Mid/Upper Cards
    const rxOffset = Math.min(W * 0.27, 118);
    const radarY = H - botPad - 46;
    radarA = { x: W * 0.5 - rxOffset, y: radarY, title: 'RADAR A · 嗅探线索', color: COLORS.sprout };
    radarB = { x: W * 0.5 + rxOffset, y: radarY, title: 'RADAR B · 实证核验', color: COLORS.verify };
    seedHub = { x: W * 0.5, y: radarY - Math.min(110, usableH * 0.24), w: Math.min(208, W - 40), h: 48 };

    conduits.push({ id: 'c_rA', curve: makeBezier(radarA, { x: seedHub.x - 24, y: seedHub.y + seedHub.h / 2 }, true), kind: 'feed-a', tStart: 0.04, tEnd: 0.24, color: COLORS.sprout });
    conduits.push({ id: 'c_rB', curve: makeBezier(radarB, { x: seedHub.x + 24, y: seedHub.y + seedHub.h / 2 }, true), kind: 'feed-b', tStart: 0.04, tEnd: 0.24, color: COLORS.verify });

    const cardW = Math.min(184, Math.floor((W - 36) / 2));
    const cardH = 54;
    const rows = Math.ceil(orderedBranches.length / 2);
    const areaTop = topPad + 16;
    const rowGap = rows > 1 ? Math.min(92, (seedHub.y - 64 - areaTop) / rows) : 84;

    orderedBranches.forEach((node, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const isSingleRowLast = (orderedBranches.length % 2 === 1 && idx === orderedBranches.length - 1);
      const cx = isSingleRowLast ? W * 0.5 : (col === 0 ? W * 0.5 - cardW * 0.55 - 8 : W * 0.5 + cardW * 0.55 + 8);
      const cy = seedHub.y - 84 - row * rowGap;
      const isFalsified = node.status === 'falsified';
      const isHero = idx === 0 && !isFalsified && (node.status === 'starred' || strongCount > 0 || highClaimsCount > 0);
      const card = { id: node.id, node, x: cx, y: Math.max(areaTop, cy), w: cardW, h: cardH, isFalsified, isHero, isStarred: node.status === 'starred' };
      cardNodes.push(card);

      conduits.push({
        id: 'c_br_' + node.id,
        branchId: node.id,
        curve: makeBezier({ x: seedHub.x, y: seedHub.y - seedHub.h / 2 }, { x: card.x, y: card.y + card.h / 2 }, true),
        kind: isFalsified ? 'falsified' : (isHero ? 'hero' : 'living'),
        tStart: 0.24 + idx * 0.035,
        tEnd: 0.54 + idx * 0.03,
        color: isHero ? COLORS.strong : COLORS.sprout,
        isFalsified,
        isHero,
      });
    });
  } else {
    // 16:9 precision horizontal architectural flow:
    // Left Column: Dual Radar Emitters -> Center-Left: Seed Core -> Center-Right: Branch Nodes -> Right: Tool/Outcome
    const leftX = Math.max(106, W * 0.13);
    const seedX = Math.max(270, W * 0.34);
    const branchX = Math.min(W * 0.63, W - 260);
    const toolX = Math.min(W * 0.86, W - 115);
    const midY = topPad + usableH * 0.50;

    radarA = { x: leftX, y: midY - Math.min(115, usableH * 0.24), title: 'RADAR A · 商机嗅探器', color: COLORS.sprout };
    radarB = { x: leftX, y: midY + Math.min(115, usableH * 0.24), title: 'RADAR B · 证据审计引擎', color: COLORS.verify };
    seedHub = { x: seedX, y: midY, w: 188, h: 66 };

    conduits.push({ id: 'c_rA', curve: makeBezier(radarA, { x: seedHub.x - seedHub.w / 2, y: seedHub.y - 10 }, false), kind: 'feed-a', tStart: 0.04, tEnd: 0.24, color: COLORS.sprout });
    conduits.push({ id: 'c_rB', curve: makeBezier(radarB, { x: seedHub.x - seedHub.w / 2, y: seedHub.y + 10 }, false), kind: 'feed-b', tStart: 0.04, tEnd: 0.24, color: COLORS.verify });

    const cardW = 224;
    const cardH = 58;
    const count = Math.max(1, orderedBranches.length);
    const stepY = count > 1 ? Math.min(92, (usableH - 32) / (count - 1)) : 0;
    const startY = midY - (stepY * (count - 1)) / 2;

    orderedBranches.forEach((node, idx) => {
      const cy = startY + idx * stepY;
      const isFalsified = node.status === 'falsified';
      const isHero = idx === 0 && !isFalsified && (node.status === 'starred' || strongCount > 0 || highClaimsCount > 0);
      const card = { id: node.id, node, x: branchX, y: cy, w: cardW, h: cardH, isFalsified, isHero, isStarred: node.status === 'starred' };
      cardNodes.push(card);

      conduits.push({
        id: 'c_br_' + node.id,
        branchId: node.id,
        curve: makeBezier({ x: seedHub.x + seedHub.w / 2, y: seedHub.y }, { x: card.x - card.w / 2, y: card.y }, false),
        kind: isFalsified ? 'falsified' : (isHero ? 'hero' : 'living'),
        tStart: 0.24 + idx * 0.035,
        tEnd: 0.56 + idx * 0.03,
        color: isHero ? COLORS.strong : COLORS.sprout,
        isFalsified,
        isHero,
      });

      const children = toolsByParent.get(node.id) || [];
      children.forEach((cn, cIdx) => {
        const ty = cy + cIdx * 72;
        const tNode = { id: cn.id, node: cn, x: toolX, y: ty, w: 184, h: 52, isHero: true };
        toolNodes.push(tNode);
        conduits.push({
          id: 'c_sub_' + cn.id,
          branchId: cn.id,
          curve: makeBezier({ x: card.x + card.w / 2, y: card.y }, { x: tNode.x - tNode.w / 2, y: tNode.y }, false),
          kind: 'hero',
          tStart: 0.54 + cIdx * 0.05,
          tEnd: 0.80 + cIdx * 0.04,
          color: COLORS.fruit,
          isFalsified: false,
          isHero: true,
        });
      });
    });
  }

  // Real radar source satellites orbiting Radar B + real clue satellites orbiting Radar A
  const leftSatellites = branches.slice(0, 6).map((b, i, arr) => {
    const a = lerp(-Math.PI * 0.72, Math.PI * 0.72, arr.length <= 1 ? 0.5 : i / (arr.length - 1)) + Math.PI;
    const rad = isPortrait ? 38 : 54;
    return {
      id: 'sat_a_' + b.id,
      x: radarA.x + Math.cos(a) * rad,
      y: radarA.y + Math.sin(a) * rad,
      label: clipLabel(b.title, 7),
      node: b,
      verified: true,
    };
  });

  const displaySources = radarSources.slice(0, 8);
  const rightSatellites = (displaySources.length ? displaySources : [{ id: 'WAIT-01', title: '尚未运行联网核验', platform: 'radar', quote_verified: 'unknown', quotes: [] }])
    .map((src, i, arr) => {
      const a = lerp(-Math.PI * 0.75, Math.PI * 0.75, arr.length <= 1 ? 0.5 : i / (arr.length - 1)) + (isPortrait ? 0 : Math.PI);
      const rad = isPortrait ? 40 : 58;
      return {
        id: 'sat_b_' + src.id,
        x: radarB.x + Math.cos(a) * rad,
        y: radarB.y + Math.sin(a) * rad,
        label: src.id,
        source: src,
        verified: src.quote_verified === 'true',
      };
    });

  // Cobe-inspired precision dot-matrix background centered around the seed core
  app.dotMatrix = [];
  const rings = isPortrait ? 6 : 8;
  const centerDot = { x: seedHub.x, y: seedHub.y };
  for (let r = 1; r <= rings; r++) {
    const rad = r * (isPortrait ? 52 : 68);
    const n = Math.round(14 + r * 9);
    for (let k = 0; k < n; k++) {
      const ang = (k / n) * Math.PI * 2 + r * 0.21;
      const dx = centerDot.x + Math.cos(ang) * rad;
      const dy = centerDot.y + Math.sin(ang) * rad * 0.72;
      if (dx > 12 && dx < W - 12 && dy > topPad && dy < H - botPad) {
        app.dotMatrix.push({ x: dx, y: dy, phase: rand() * Math.PI * 2, r: r <= 3 ? 1.25 : 0.9 });
      }
    }
  }

  // Flowing Animated Beam particles along conduits
  app.feedPulses = Array.from({ length: 42 }, (_, i) => ({
    offset: i / 42,
    speed: 0.28 + (i % 5) * 0.04,
    conduitIdx: i,
  }));

  app.scene = {
    origin,
    isPortrait,
    radarA,
    radarB,
    seedHub,
    cardNodes,
    toolNodes,
    conduits,
    leftSatellites,
    rightSatellites,
    radarSources,
    radarClaims,
    strongCount,
    highClaimsCount,
    verifiedCount: verifiedSources.length,
  };
}

// Draw crisp Magic UI style Border Beam (animated luminous segment traveling around rounded rect perimeter)
function drawBorderBeam(x, y, w, h, r, t, colorA, colorB, alpha = 1) {
  if (alpha <= 0.02) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  const perim = 2 * (w + h - 4 * r) + 2 * Math.PI * r;
  const segLen = Math.max(48, perim * 0.22);
  const offset = -((t * 145) % perim);
  const grad = ctx.createLinearGradient(x - w / 2, y - h / 2, x + w / 2, y + h / 2);
  grad.addColorStop(0, colorA);
  grad.addColorStop(1, colorB);
  ctx.strokeStyle = grad;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.setLineDash([segLen, perim - segLen]);
  ctx.lineDashOffset = offset;
  ctx.shadowColor = colorA;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, r);
  ctx.stroke();
  ctx.restore();
}

// Draw Animated Beam gradient streak racing along Bezier conduit
function drawAnimatedBeam(curve, grow, t, offsetPhase, color, width = 2.4, alpha = 1) {
  if (grow <= 0.05 || alpha <= 0.02 || !color) return;
  const head = ((t * 0.48 + offsetPhase) % 1.25);
  const tail = Math.max(0, head - 0.22);
  const clampHead = Math.min(grow, head);
  const clampTail = Math.min(grow, tail);
  if (clampHead - clampTail <= 0.015) return;

  const steps = 14;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const u = lerp(clampTail, clampHead, i / steps);
    pts.push(cubicPt(curve.p0, curve.p1, curve.p2, curve.p3, u));
  }
  const pStart = pts[0];
  const pEnd = pts[pts.length - 1];
  const grad = ctx.createLinearGradient(pStart.x, pStart.y, pEnd.x, pEnd.y);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.6, color);
  grad.addColorStop(1, '#ffffff');

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = grad;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.moveTo(pStart.x, pStart.y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
  ctx.restore();
}

function drawPartialBezier(curve, grow, strokeStyle, lineWidth, alpha = 1, dashed = false) {
  if (grow <= 0.01) return null;
  const steps = Math.max(6, Math.round(28 * grow));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  if (dashed) ctx.setLineDash([4, 5]);
  ctx.beginPath();
  ctx.moveTo(curve.p0.x, curve.p0.y);
  let last = curve.p0;
  for (let i = 1; i <= steps; i++) {
    last = cubicPt(curve.p0, curve.p1, curve.p2, curve.p3, (i / steps) * grow);
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
  ctx.restore();
  return last;
}

function drawShadcnNodeCard(x, y, w, h, { stripeColor, title, meta, badge, badgeColor, alpha = 1, borderBeam = null, dimmed = false }) {
  if (alpha <= 0.03) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  const rx = x - w / 2;
  const ry = y - h / 2;

  ctx.fillStyle = dimmed ? 'rgba(17, 17, 20, 0.62)' : COLORS.cardBg;
  ctx.strokeStyle = dimmed ? 'rgba(255, 255, 255, 0.06)' : COLORS.cardBorder;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, 10);
  ctx.fill();
  ctx.stroke();

  // Left 3px semantic status bar
  ctx.fillStyle = stripeColor;
  ctx.beginPath();
  ctx.roundRect(rx + 1, ry + 7, 3, h - 14, 2);
  ctx.fill();

  if (app.showLabels) {
    // Badge pill on top-right
    if (badge) {
      ctx.font = '600 9.5px ui-monospace, SFMono-Regular, monospace';
      const bw = ctx.measureText(badge).width + 10;
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.strokeStyle = badgeColor || COLORS.cardBorder;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.roundRect(rx + w - bw - 8, ry + 7, bw, 16, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = badgeColor || COLORS.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, rx + w - bw / 2 - 8, ry + 15.5);
    }

    // Crisp title
    ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillStyle = dimmed ? COLORS.dim : COLORS.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(clipLabel(title, Math.floor((w - 52) / 11)), rx + 12, ry + 9);

    // Sub-meta metric
    if (meta) {
      ctx.font = '400 10.5px ui-monospace, "PingFang SC", monospace';
      ctx.fillStyle = dimmed ? '#52525b' : COLORS.muted;
      ctx.fillText(clipLabel(meta, Math.floor((w - 22) / 7.5)), rx + 12, ry + h - 20);
    }
  }
  ctx.restore();

  if (borderBeam) {
    drawBorderBeam(x, y, w, h, 10, app.time, borderBeam[0], borderBeam[1], alpha);
  }
}

function updateNarrative(p, sc) {
  pctReadout.textContent = Math.round(p * 100) + '%';
  document.querySelectorAll('.ms-btn').forEach(btn => {
    btn.classList.toggle('active', Math.abs(p - Number(btn.dataset.p)) < 0.11);
  });

  const title = sc.origin.title;
  let badge = '';
  let desc = '';
  if (p < 0.18) {
    badge = 'PHASE 01 · 双雷达信号注入';
    desc = `左（商机嗅探）与右（${sc.radarSources.length} 条公开核验源）双雷达并行发射脉冲，向「${title}」原点核心输送初始能量。`;
  } else if (p < 0.44) {
    badge = 'PHASE 02 · 流光脉络分流';
    desc = `能量流经核心枢纽向外分发至 ${sc.cardNodes.length} 条商业路径，形成可被逐条验证的清晰分支网络。`;
  } else if (p < 0.66) {
    const fc = sc.cardNodes.filter(c => c.isFalsified).length;
    badge = 'PHASE 03 · 红线断流剪除';
    desc = fc
      ? `审计信号触发 ${fc} 条红线/低净利证伪，光束在节点入口处瞬间截断熄灭，全部算力与流量收敛到健康分支。`
      : '过滤弱假设分支，流光能量集中供给高壁垒路径。';
  } else if (p < 0.86) {
    badge = 'PHASE 04 · 强证节点点亮';
    desc = `累计 ${sc.verifiedCount} 条原文核验通过（${sc.strongCount} STRONG / ${sc.highClaimsCount} 高信主张），达标方向亮起琥珀 Border Beam 流光框。`;
  } else {
    badge = 'PHASE 05 · 锁定落地收成';
    desc = `核心商业方向与开源效率工具已全部点亮——点击任意流光卡片或雷达矿点，直接核查毛利、红线与原文链接。`;
  }
  phaseBadge.textContent = badge;
  phaseDesc.textContent = desc;
  cinemaCaption.textContent = `${title} · ${badge}`;
}

function drawFrame(now) {
  const dt = Math.min(0.05, (now - app.lastTs) / 1000);
  app.lastTs = now;
  app.time += dt;

  if (app.playing) {
    app.progress += dt * 0.075;
    if (app.progress >= 1) {
      app.progress = 1;
      app.playing = false;
      playBtn.textContent = '▶ 重播';
    }
    scrubber.value = String(Math.round(app.progress * 1000));
  }

  const sc = app.scene;
  if (!sc) {
    requestAnimationFrame(drawFrame);
    return;
  }

  const p = app.progress;
  const t = app.time;
  updateNarrative(p, sc);
  app.hitTargets = [];

  // 1. Deep zinc background + Cobe-inspired precision orbital dot matrix
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(sc.seedHub.x, sc.seedHub.y, 10, sc.seedHub.x, sc.seedHub.y, Math.max(W, H) * 0.55);
  glow.addColorStop(0, 'rgba(52, 211, 153, 0.06)');
  glow.addColorStop(0.5, 'rgba(56, 189, 248, 0.03)');
  glow.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  for (const d of app.dotMatrix) {
    const pulse = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.4 + d.phase));
    ctx.fillStyle = `rgba(255, 255, 255, ${0.14 * pulse})`;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Render Conduit Tracks + Magic UI Animated Beams
  const deadFade = smoothstep(0.45, 0.64, p);
  sc.conduits.forEach((conduit, cIdx) => {
    const g = smoothstep(conduit.tStart, conduit.tEnd, p);
    if (g <= 0.01) return;

    const isFalsified = conduit.kind === 'falsified';
    if (isFalsified && deadFade > 0.35) {
      drawPartialBezier(conduit.curve, g, COLORS.dead, 1.3, 0.65, true);
      // Crimson cut-off indicator near fork
      const flash = Math.sin(clamp01((p - 0.45) / 0.16) * Math.PI);
      if (flash > 0.05) {
        const cutPt = cubicPt(conduit.curve.p0, conduit.curve.p1, conduit.curve.p2, conduit.curve.p3, 0.22);
        ctx.save();
        ctx.strokeStyle = `rgba(239, 68, 68, ${flash * 0.9})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cutPt.x, cutPt.y, 7 + (1 - flash) * 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      return;
    }

    const activeColor = conduit.kind === 'feed-a'
      ? COLORS.sprout
      : (conduit.kind === 'feed-b'
        ? COLORS.verify
        : (p > 0.66 && conduit.isHero ? COLORS.amber : COLORS.sprout));

    drawPartialBezier(conduit.curve, g, 'rgba(255, 255, 255, 0.10)', 1.5, 1, false);
    drawAnimatedBeam(conduit.curve, g, t, (cIdx * 0.23) % 1, activeColor, conduit.isHero ? 2.8 : 2.1, 0.92);
  });

  // 3. Dual Radar Emitter Hubs + Real Orbital Source Dots
  function drawRadarEmitter(radar, satellites, isRight) {
    const pulse = (t * 0.45 + (isRight ? 0.5 : 0)) % 1;
    for (let k = 0; k < 2; k++) {
      const rp = (pulse + k * 0.5) % 1;
      ctx.save();
      ctx.strokeStyle = radar.color;
      ctx.globalAlpha = (1 - rp) * 0.28;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(radar.x, radar.y, 14 + rp * (sc.isPortrait ? 34 : 46), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = COLORS.cardBg;
    ctx.strokeStyle = radar.color;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = radar.color;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(radar.x, radar.y, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = radar.color;
    ctx.beginPath();
    ctx.arc(radar.x, radar.y, 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.font = '600 10.5px ui-monospace, "PingFang SC", monospace';
    ctx.fillStyle = radar.color;
    ctx.textAlign = 'center';
    ctx.fillText(radar.title, radar.x, radar.y + 28);
    ctx.restore();

    // Real source / clue satellites linked to emitter
    satellites.forEach((sat, sIdx) => {
      const sg = smoothstep(0.02 + sIdx * 0.025, 0.22 + sIdx * 0.025, p);
      if (sg <= 0.05) return;
      ctx.save();
      ctx.globalAlpha = sg * 0.85;
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(radar.x, radar.y);
      ctx.lineTo(lerp(radar.x, sat.x, sg), lerp(radar.y, sat.y, sg));
      ctx.stroke();

      const sx = lerp(radar.x, sat.x, sg);
      const sy = lerp(radar.y, sat.y, sg);
      ctx.fillStyle = sat.verified ? radar.color : COLORS.dim;
      ctx.beginPath();
      ctx.arc(sx, sy, sat.verified ? 4 : 3.2, 0, Math.PI * 2);
      ctx.fill();

      if (app.showLabels && sg > 0.85 && !sc.isPortrait) {
        ctx.font = '500 9.5px ui-monospace, SFMono-Regular, monospace';
        ctx.fillStyle = COLORS.muted;
        ctx.textAlign = isRight ? 'right' : 'right';
        ctx.fillText(sat.label, sx - 8, sy + 3);
      }
      ctx.restore();

      if (sg > 0.7) {
        app.hitTargets.push({
          id: sat.id,
          x: sx,
          y: sy,
          r: 14,
          title: sat.source ? `实证矿点 · ${sat.source.id}` : `嗅探线索 · ${sat.node.title}`,
          subtitle: sat.source ? (sat.source.title || sat.source.url) : (sat.node.summary || ''),
          payload: sat.source ? { type: 'source', data: sat.source } : { type: 'node', data: sat.node },
        });
      }
    });
  }
  drawRadarEmitter(sc.radarA, sc.leftSatellites, false);
  drawRadarEmitter(sc.radarB, sc.rightSatellites, true);

  // 4. Seed Core Hub (Center)
  const coreG = smoothstep(0.0, 0.20, p);
  const coreBeam = p > 0.16 ? [COLORS.sprout, COLORS.verify] : null;
  drawShadcnNodeCard(sc.seedHub.x, sc.seedHub.y, sc.seedHub.w, sc.seedHub.h, {
    stripeColor: p > 0.24 ? COLORS.sprout : COLORS.seed,
    title: sc.origin.title,
    meta: sc.origin.earn || '核心行业原点',
    badge: p > 0.24 ? 'SEED ACTIVE' : 'SEED',
    badgeColor: p > 0.24 ? COLORS.sprout : COLORS.dim,
    alpha: Math.max(0.5, coreG),
    borderBeam: coreBeam,
  });
  app.hitTargets.push({
    id: sc.origin.id,
    x: sc.seedHub.x,
    y: sc.seedHub.y,
    w: sc.seedHub.w,
    h: sc.seedHub.h,
    title: `行业种子 · ${sc.origin.title}`,
    subtitle: sc.origin.summary || '',
    payload: { type: 'node', data: sc.origin },
  });

  // 5. Opportunity Branch Cards
  sc.cardNodes.forEach((c, idx) => {
    const cg = smoothstep(0.28 + idx * 0.035, 0.56 + idx * 0.03, p);
    if (cg <= 0.04) return;
    const pruned = c.isFalsified && deadFade > 0.45;
    const bloomed = !c.isFalsified && p > 0.66 && (c.isHero || c.isStarred);
    const lockedFruit = !c.isFalsified && c.isHero && p > 0.86;

    const stripeColor = pruned
      ? COLORS.danger
      : (lockedFruit ? COLORS.fruit : (bloomed ? COLORS.amber : COLORS.sprout));
    const badge = pruned
      ? '红线剪除'
      : (lockedFruit ? '锁定可干' : (bloomed ? '强证点亮' : '推演中'));
    const badgeColor = pruned
      ? COLORS.danger
      : (lockedFruit ? COLORS.fruit : (bloomed ? COLORS.amber : COLORS.sprout));
    const beam = lockedFruit
      ? [COLORS.fruit, '#fde047']
      : (bloomed ? [COLORS.amber, COLORS.sprout] : null);

    drawShadcnNodeCard(c.x, c.y, c.w, c.h, {
      stripeColor,
      title: c.node.title,
      meta: pruned ? (c.node.killReason || c.node.risk) : (c.node.earn || c.node.summary),
      badge,
      badgeColor,
      alpha: pruned ? 0.55 : cg,
      borderBeam: beam,
      dimmed: pruned,
    });

    app.hitTargets.push({
      id: c.id,
      x: c.x,
      y: c.y,
      w: c.w,
      h: c.h,
      title: c.node.title,
      subtitle: pruned ? (c.node.killReason || '红线证伪') : (c.node.earn || c.node.summary || ''),
      payload: { type: 'node', data: c.node },
    });
  });

  // 6. Downstream Tool / Outcome Cards (16:9)
  sc.toolNodes.forEach((tn, idx) => {
    const tg = smoothstep(0.62 + idx * 0.04, 0.86 + idx * 0.04, p);
    if (tg <= 0.04) return;
    const locked = p > 0.86;
    drawShadcnNodeCard(tn.x, tn.y, tn.w, tn.h, {
      stripeColor: locked ? COLORS.fruit : COLORS.amber,
      title: tn.node.title,
      meta: tn.node.earn || tn.node.firstStep || '',
      badge: locked ? '工具闭环' : '待验证',
      badgeColor: locked ? COLORS.fruit : COLORS.amber,
      alpha: tg,
      borderBeam: locked ? [COLORS.fruit, COLORS.amber] : null,
    });
    app.hitTargets.push({
      id: tn.id,
      x: tn.x,
      y: tn.y,
      w: tn.w,
      h: tn.h,
      title: tn.node.title,
      subtitle: tn.node.summary || '',
      payload: { type: 'node', data: tn.node },
    });
  });

  requestAnimationFrame(drawFrame);
}

function openDrawerFor(target) {
  if (!target || !target.payload) return;
  const { type, data } = target.payload;
  if (type === 'source') {
    const verified = data.quote_verified === 'true';
    drawerKicker.textContent = `RADAR VERIFIED SOURCE · ${data.id || ''}`;
    drawerTitle.textContent = data.title || data.url || '外部公开来源';
    drawerBody.innerHTML = `
      <div>平台：<b>${esc(data.platform || 'web')}</b> · 等级：<b>${esc(data.evidence_level || '-')}</b> · 许可：<b>${esc(data.license || 'unknown')}</b></div>
      <div style="margin-top:6px;">核验状态：<b style="color:${verified ? '#34d399' : '#f59e0b'}">${verified ? '已联网原文核验 (' + esc(data.quote_verified_by || 'web') + ')' : '待核验'}</b></div>
      ${data.quotes && data.quotes[0] ? `<div class="drawer-quote">“${esc(data.quotes[0])}”</div>` : ''}
      ${data.why_selected ? `<div class="drawer-kv"><div class="drawer-kv-label">收录价值</div>${esc(data.why_selected)}</div>` : ''}
      ${data.limitations ? `<div class="drawer-kv"><div class="drawer-kv-label">边界限制</div>${esc(Array.isArray(data.limitations) ? data.limitations.join('; ') : data.limitations)}</div>` : ''}
      ${data.url ? `<a class="drawer-link" href="${esc(data.url)}" target="_blank" rel="noopener noreferrer">打开原始公开出处 ↗</a>` : ''}
    `;
  } else {
    const isFalsified = data.status === 'falsified';
    const isStarred = data.status === 'starred';
    drawerKicker.textContent = isFalsified ? 'FALSIFIED · 红线断流剪除' : (isStarred ? 'VALIDATED · 重点落地方向' : 'SEED / NODE');
    drawerTitle.textContent = data.title || '';
    drawerBody.innerHTML = `
      <div>${esc(data.summary || '暂无摘要')}</div>
      ${data.earn ? `<div class="drawer-kv"><div class="drawer-kv-label">商业空间 / 变现</div><b>${esc(data.earn)}</b>${data.barrier ? ' · 门槛：' + esc(data.barrier) : ''}</div>` : ''}
      ${data.firstStep ? `<div class="drawer-kv"><div class="drawer-kv-label">48 小时最小落地验证</div>${esc(data.firstStep)}</div>` : ''}
      ${isFalsified && data.killReason ? `<div class="drawer-kv" style="border-color:rgba(239,68,68,0.45);"><div class="drawer-kv-label" style="color:#ef4444;">证伪死因</div>${esc(data.killReason)}</div>` : ''}
      ${data.risk ? `<div class="drawer-kv"><div class="drawer-kv-label">合规与风控红线</div>${esc(data.risk)}</div>` : ''}
    `;
  }
  drawer.classList.add('open');
}

function hitTest(mx, my) {
  for (let i = app.hitTargets.length - 1; i >= 0; i--) {
    const t = app.hitTargets[i];
    if (t.w && t.h) {
      if (Math.abs(mx - t.x) <= t.w / 2 && Math.abs(my - t.y) <= t.h / 2) return t;
    } else if (Math.hypot(mx - t.x, my - t.y) <= (t.r || 14)) {
      return t;
    }
  }
  return null;
}

// Controls
playBtn.onclick = () => {
  if (app.progress >= 0.999) app.progress = 0;
  app.playing = !app.playing;
  playBtn.textContent = app.playing ? '⏸ 暂停' : '▶ 播放';
};
replayBtn.onclick = () => {
  app.progress = 0;
  app.playing = true;
  playBtn.textContent = '⏸ 暂停';
};
scrubber.oninput = (e) => {
  app.playing = false;
  playBtn.textContent = '▶ 播放';
  app.progress = Number(e.target.value) / 1000;
};
document.querySelectorAll('.ms-btn').forEach(btn => {
  btn.onclick = () => {
    app.playing = false;
    playBtn.textContent = '▶ 播放';
    app.progress = Number(btn.dataset.p);
    scrubber.value = String(Math.round(app.progress * 1000));
  };
});
labelsToggleBtn.onclick = () => {
  app.showLabels = !app.showLabels;
  labelsToggleBtn.classList.toggle('active', app.showLabels);
};
aspectToggleBtn.onclick = () => {
  app.portrait = !app.portrait;
  document.body.classList.toggle('portrait', app.portrait);
  aspectToggleBtn.classList.toggle('active', app.portrait);
  aspectToggleBtn.textContent = app.portrait ? '9:16 竖屏' : '16:9 横屏';
  setTimeout(resize, 40);
};
exportPngBtn.onclick = () => {
  const link = document.createElement('a');
  const slug = (app.originId || 'garden').replace(/[^a-z0-9_-]/gi, '_');
  link.download = `opportunity-garden-${slug}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
};
cinemaBtn.onclick = () => {
  document.body.classList.add('cinema');
  drawer.classList.remove('open');
  if (app.progress >= 0.98) {
    app.progress = 0;
    app.playing = true;
    playBtn.textContent = '⏸ 暂停';
  }
};
cinemaExitBtn.onclick = () => document.body.classList.remove('cinema');
drawerClose.onclick = () => drawer.classList.remove('open');

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.body.classList.remove('cinema');
    drawer.classList.remove('open');
  } else if (e.key === ' ' && document.activeElement?.tagName !== 'INPUT') {
    e.preventDefault();
    playBtn.click();
  }
});

canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const hit = hitTest(mx, my);
  app.hoveredTarget = hit;
  canvas.classList.toggle('hovering', !!hit);
  if (hit && !document.body.classList.contains('cinema')) {
    hoverTip.innerHTML = `<div style="font-weight:600;color:#fafafa;">${esc(hit.title)}</div><div style="color:#a1a1aa;margin-top:2px;">${esc(hit.subtitle).slice(0, 76)}</div><div style="color:#38bdf8;font-size:10.5px;margin-top:4px;">点击查看完整实证详情</div>`;
    hoverTip.style.left = Math.min(window.innerWidth - 260, Math.max(12, e.clientX + 14)) + 'px';
    hoverTip.style.top = Math.min(window.innerHeight - 100, Math.max(12, e.clientY - 16)) + 'px';
    hoverTip.classList.add('show');
  } else {
    hoverTip.classList.remove('show');
  }
});
canvas.addEventListener('mouseleave', () => hoverTip.classList.remove('show'));
canvas.addEventListener('click', () => {
  if (app.hoveredTarget) openDrawerFor(app.hoveredTarget);
  else drawer.classList.remove('open');
});

async function selectOrigin(originId) {
  app.originId = originId;
  drawer.classList.remove('open');
  const origin = app.doc.nodes.find(n => n.id === originId);
  app.radarDetail = (origin && origin.radarPack && DEMO_RADAR_SNAPSHOTS[origin.radarPack])
    ? DEMO_RADAR_SNAPSHOTS[origin.radarPack]
    : null;
  rebuildScene();
  app.progress = 0;
  app.playing = true;
  playBtn.textContent = '⏸ 暂停';
}

function hydrateOrigins() {
  const origins = (app.doc.nodes || []).filter(n => n.type === 'origin');
  originSelect.innerHTML = origins.map(o => `<option value="${esc(o.id)}">${esc(o.title)}</option>`).join('');
  const preferred = origins.find(o => o.radarPack) || origins[0];
  if (preferred) {
    originSelect.value = preferred.id;
    selectOrigin(preferred.id);
  }
}

originSelect.onchange = (e) => selectOrigin(e.target.value);

if (importJsonInput) {
  importJsonInput.onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const doc = (parsed && parsed.doc && Array.isArray(parsed.doc.nodes)) ? parsed.doc : parsed;
      if (doc && Array.isArray(doc.nodes) && Array.isArray(doc.edges)) {
        app.doc = doc;
        hydrateOrigins();
      }
    } catch (_) {}
    importJsonInput.value = '';
  };
}

function boot() {
  resize();
  hydrateOrigins();
  requestAnimationFrame(drawFrame);
}

boot();
