import { createDemoDeskDoc, DEMO_RADAR_SNAPSHOTS } from './demo-data.js';

const canvas = document.getElementById('gardenCanvas');
const ctx = canvas.getContext('2d');

const originSelect = document.getElementById('originSelect');
const statBranches = document.getElementById('statBranches');
const statSources = document.getElementById('statSources');
const statStrong = document.getElementById('statStrong');
const playBtn = document.getElementById('playBtn');
const replayBtn = document.getElementById('replayBtn');
const scrubber = document.getElementById('scrubber');
const pctReadout = document.getElementById('pctReadout');
const phaseBadge = document.getElementById('phaseBadge');
const phaseDesc = document.getElementById('phaseDesc');
const labelsToggleBtn = document.getElementById('labelsToggleBtn');
const cinemaBtn = document.getElementById('cinemaBtn');
const cinemaExitBtn = document.getElementById('cinemaExitBtn');
const cinemaCaption = document.getElementById('cinemaCaption');
const drawer = document.getElementById('drawer');
const drawerKicker = document.getElementById('drawerKicker');
const drawerTitle = document.getElementById('drawerTitle');
const drawerBody = document.getElementById('drawerBody');
const drawerClose = document.getElementById('drawerClose');
const hoverTip = document.getElementById('hoverTip');

const app = {
  doc: createDemoDeskDoc(),
  originId: null,
  radarDetail: null,
  progress: 0,
  playing: true,
  showLabels: true,
  time: 0,
  lastTs: performance.now(),
  scene: null,
  hitTargets: [],
  hoveredTarget: null,
  selectedId: null,
  // Ambient visual systems
  airMotes: [],
  sapParticles: [],
  fallingLeaves: [],
  pollenSparks: [],
  radarSweepA: 0,
  radarSweepB: 0,
};

let W = window.innerWidth;
let H = window.innerHeight;
let DPR = Math.min(window.devicePixelRatio || 1, 2);

function resize() {
  W = window.innerWidth;
  H = window.innerHeight;
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (app.originId) rebuildScene();
}
window.addEventListener('resize', resize);

// Deterministic PRNG so the same industry always grows the same graceful silhouette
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
function cubicTan(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return {
    x: 3*u*u*(p1.x - p0.x) + 6*u*t*(p2.x - p1.x) + 3*t*t*(p3.x - p2.x),
    y: 3*u*u*(p1.y - p0.y) + 6*u*t*(p2.y - p1.y) + 3*t*t*(p3.y - p2.y),
  };
}
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// Collect origin subtree cleanly (cycle-safe)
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

    const subQueue = [...(adj.get(cid) || [])];
    const subList = [];
    while (subQueue.length) {
      const sid = subQueue.shift();
      if (visited.has(sid)) continue;
      const sn = nodeMap.get(sid);
      if (!sn) continue;
      visited.add(sid);
      subList.push(sn);
      for (const nxt of adj.get(sid) || []) {
        if (!visited.has(nxt)) subQueue.push(nxt);
      }
    }
    toolsByParent.set(cid, subList);
  }

  return { origin, branches: level1, toolsByParent };
}

// Build complete botanical geometry & underground radar ore map bound to REAL data
function rebuildScene() {
  const { origin, branches, toolsByParent } = collectSubtree(app.doc, app.originId);
  if (!origin) return;

  const rand = mulberry32(hashStr(origin.id + ':' + (origin.radarPack || 'none')));
  const soilY = Math.round(H * 0.65);
  const cx = Math.round(W * 0.50);
  const spanX = Math.min(W * 0.42, 460);
  const canopyH = Math.min(soilY - 108, 490);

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

  // Majestic sculpted trunk rising gracefully from flared root collar
  const trunkTopY = soilY - canopyH * 0.42;
  const trunk = {
    p0: { x: cx, y: soilY + 10 },
    p1: { x: cx - 14, y: soilY - canopyH * 0.14 },
    p2: { x: cx + 18, y: soilY - canopyH * 0.28 },
    p3: { x: cx - 3, y: trunkTopY },
    baseW: Math.max(24, Math.min(34, 22 + branches.length * 2)),
    topW: 12,
  };

  // Separate healthy vs falsified branches
  const living = branches.filter(b => b.status !== 'falsified');
  const falsified = branches.filter(b => b.status === 'falsified');
  // Sort living so starred / higher evidence sit highest in the crown
  living.sort((a, b) => {
    const sa = (a.status === 'starred' ? 10 : 0) + (a.valid || 0) * 2 + (a.evidence || []).filter(Boolean).length;
    const sb = (b.status === 'starred' ? 10 : 0) + (b.valid || 0) * 2 + (b.evidence || []).filter(Boolean).length;
    return sb - sa;
  });

  const boughs = [];

  // Build falsified branches lower on the trunk (left/right alternating, drooping when pruned)
  falsified.forEach((node, idx) => {
    const side = idx % 2 === 0 ? 1 : -1;
    const tAttach = 0.42 + (idx * 0.13) % 0.20;
    const start = cubicPt(trunk.p0, trunk.p1, trunk.p2, trunk.p3, tAttach);
    const reachX = side * (spanX * (0.46 + rand() * 0.14));
    const liftY = -canopyH * (0.06 + rand() * 0.06);
    const bough = {
      id: node.id,
      node,
      kind: 'falsified',
      tStart: 0.24 + idx * 0.04,
      tEnd: 0.45 + idx * 0.03,
      p0: start,
      p1: { x: start.x + reachX * 0.34, y: start.y + liftY * 1.3 },
      p2: { x: start.x + reachX * 0.72, y: start.y + liftY * 0.6 },
      p3: { x: start.x + reachX, y: start.y + liftY * 0.2 },
      wStart: 7.2,
      wEnd: 1.6,
      twigs: [],
      leaves: [],
    };
    for (let k = 0; k < 4; k++) {
      const tu = 0.32 + k * 0.20;
      const sp = cubicPt(bough.p0, bough.p1, bough.p2, bough.p3, tu);
      const ang = (side > 0 ? -0.32 : -Math.PI + 0.32) + (k % 2 ? 0.52 : -0.46);
      const len = 34 + rand() * 26;
      bough.twigs.push({
        tAttach: tu,
        p0: sp,
        p1: { x: sp.x + Math.cos(ang) * len * 0.5, y: sp.y + Math.sin(ang) * len * 0.5 },
        p2: { x: sp.x + Math.cos(ang + 0.15) * len * 0.85, y: sp.y + Math.sin(ang + 0.15) * len * 0.85 },
        p3: { x: sp.x + Math.cos(ang + 0.22) * len, y: sp.y + Math.sin(ang + 0.22) * len },
        wStart: 2.5,
        wEnd: 0.65,
      });
    }
    boughs.push(bough);
  });

  // Build living main boughs fanning majestically across the upper crown (filling vertical sanctuary!)
  const liveCount = Math.max(1, living.length);
  living.forEach((node, idx) => {
    let dirX;
    if (liveCount === 1) dirX = 0.14;
    else if (liveCount === 2) dirX = idx === 0 ? 0.56 : -0.60;
    else {
      const spread = (idx / (liveCount - 1)) * 2 - 1;
      dirX = spread * 0.80 + (rand() - 0.5) * 0.10;
    }

    const isStarred = node.status === 'starred';
    const hasOfflineFruit = (node.did > 0 && node.valid > 0);
    const isHeroCrown = idx === 0 && (isStarred || strongCount > 0 || highClaimsCount > 0);
    const tAttach = idx === 0 ? 0.96 : clamp01(0.76 + (idx % 2) * 0.14);
    const start = cubicPt(trunk.p0, trunk.p1, trunk.p2, trunk.p3, tAttach);
    const reachX = dirX * spanX * (isHeroCrown ? 0.80 : 0.74);
    const reachY = -canopyH * (isHeroCrown ? 0.54 : 0.45 + rand() * 0.06);

    const p3 = { x: start.x + reachX, y: Math.max(122, start.y + reachY) };
    const bough = {
      id: node.id,
      node,
      kind: isHeroCrown ? 'crown' : (isStarred ? 'bloom' : 'living'),
      isStarred,
      hasOfflineFruit,
      strongBacked: strongCount > 0 || highClaimsCount > 0,
      tStart: 0.26 + idx * 0.04,
      tEnd: 0.64 + idx * 0.03,
      p0: start,
      p1: { x: start.x + reachX * 0.22, y: start.y + reachY * 0.54 },
      p2: { x: start.x + reachX * 0.64, y: start.y + reachY * 0.96 },
      p3,
      wStart: isHeroCrown ? 12.5 : 9.6,
      wEnd: isHeroCrown ? 3.2 : 2.5,
      twigs: [],
      leaves: [],
      subNodes: [],
      blossoms: [],
    };

    // Attach real child tool/skill nodes as tall crown sub-boughs
    const children = toolsByParent.get(node.id) || [];
    children.forEach((cn, cIdx) => {
      const tu = 0.44 + cIdx * 0.16;
      const sp = cubicPt(bough.p0, bough.p1, bough.p2, bough.p3, Math.min(0.72, tu));
      const cSide = dirX >= 0 ? -1 : 1;
      const cReachX = cSide * (105 + cIdx * 34);
      const cReachY = -(138 + cIdx * 24);
      bough.subNodes.push({
        id: cn.id,
        node: cn,
        tAttach: tu,
        tStart: 0.44 + cIdx * 0.05,
        tEnd: 0.74 + cIdx * 0.04,
        p0: sp,
        p1: { x: sp.x + cReachX * 0.20, y: sp.y + cReachY * 0.62 },
        p2: { x: sp.x + cReachX * 0.62, y: sp.y + cReachY * 0.96 },
        p3: { x: sp.x + cReachX, y: Math.max(114, sp.y + cReachY) },
        wStart: 6.4,
        wEnd: 2.0,
      });
    });

    // Generate lush 2-tier botanical twigs + dense graceful leaf clusters for a full tree canopy!
    const twigCount = isHeroCrown ? 10 : 8;
    for (let k = 0; k < twigCount; k++) {
      const tu = 0.20 + (k / (twigCount - 1)) * 0.74;
      const sp = cubicPt(bough.p0, bough.p1, bough.p2, bough.p3, tu);
      const tan = cubicTan(bough.p0, bough.p1, bough.p2, bough.p3, tu);
      const baseAng = Math.atan2(tan.y, tan.x);
      const side = (k % 2 === 0 ? 1 : -1);
      const ang = baseAng + side * (0.44 + rand() * 0.42);
      const len = (54 + rand() * 62) * (1 - tu * 0.22);
      const tp0 = sp;
      const tp3 = { x: sp.x + Math.cos(ang) * len, y: Math.max(96, sp.y + Math.sin(ang) * len) };
      const tp1 = { x: lerp(tp0.x, tp3.x, 0.36), y: lerp(tp0.y, tp3.y, 0.36) - 14 };
      const tp2 = { x: lerp(tp0.x, tp3.x, 0.74), y: lerp(tp0.y, tp3.y, 0.74) - 8 };
      const twig = {
        tAttach: tu, p0: tp0, p1: tp1, p2: tp2, p3: tp3,
        wStart: 3.6 * (1 - tu * 0.35), wEnd: 0.75, leaves: [], subTwigs: [],
      };

      // Tertiary fine fork on longer twigs
      if (len > 62) {
        const subSp = cubicPt(tp0, tp1, tp2, tp3, 0.56);
        const subAng = ang - side * (0.42 + rand() * 0.25);
        const subLen = len * 0.48;
        twig.subTwigs.push({
          p0: subSp,
          p1: { x: subSp.x + Math.cos(subAng) * subLen * 0.5, y: subSp.y + Math.sin(subAng) * subLen * 0.5 - 6 },
          p2: { x: subSp.x + Math.cos(subAng) * subLen * 0.85, y: subSp.y + Math.sin(subAng) * subLen * 0.85 - 3 },
          p3: { x: subSp.x + Math.cos(subAng) * subLen, y: Math.max(94, subSp.y + Math.sin(subAng) * subLen) },
        });
      }

      const leafN = 7 + Math.floor(rand() * 4);
      for (let m = 0; m < leafN; m++) {
        const lt = 0.18 + (m / leafN) * 0.82;
        const lSide = m % 2 === 0 ? 1 : -1;
        twig.leaves.push({
          t: lt,
          angleOffset: lSide * (0.48 + rand() * 0.42),
          size: 16 + rand() * 14,
          hueShift: rand(),
          phase: rand() * Math.PI * 2,
        });
      }
      bough.twigs.push(twig);

      if ((isHeroCrown || isStarred) && tu > 0.42) {
        bough.blossoms.push({
          pt: tp3,
          size: 8.5 + rand() * 6,
          tOpen: 0.64 + rand() * 0.16,
          phase: rand() * Math.PI * 2,
        });
      }
    }
    boughs.push(bough);
  });

  // Underground Dual-Radar Roots + Well-Spaced Mineral Ore Fans (ZERO overlap with bottom console!)
  const rootBase = { x: cx, y: soilY + 10 };
  const safeSoilBottom = H - 144; // Strictly above bottom timeline HUD!
  const soilBandH = Math.max(72, safeSoilBottom - (soilY + 34));
  const radarALeftCenter = { x: cx - Math.min(W * 0.26, 270), y: soilY + 34 + soilBandH * 0.48 };
  const radarBRightCenter = { x: cx + Math.min(W * 0.26, 270), y: soilY + 34 + soilBandH * 0.48 };

  // Left ores fanned horizontally across left subterranean chamber (zero overlapping labels!)
  const leftOres = branches.map((b, i, arr) => {
    const frac = arr.length <= 1 ? 0.5 : i / (arr.length - 1);
    const ox = Math.max(76, cx - 78 - frac * Math.min(W * 0.35, 340));
    const row = i % 2;
    const oy = soilY + 40 + row * Math.min(54, soilBandH * 0.48) + Math.sin(frac * Math.PI) * 18;
    const p1 = { x: lerp(rootBase.x, ox, 0.30), y: rootBase.y + 18 + row * 16 };
    const p2 = { x: lerp(rootBase.x, ox, 0.68), y: lerp(rootBase.y + 22, oy, 0.85) };
    // Tiny organic capillary side-rootlets
    const mid = cubicPt(rootBase, p1, p2, { x: ox, y: oy }, 0.58);
    return {
      id: 'ore_a_' + b.id,
      side: 'left',
      label: b.title.slice(0, 9),
      node: b,
      x: ox,
      y: oy,
      tDiscover: 0.04 + i * 0.04,
      p0: rootBase, p1, p2, p3: { x: ox, y: oy },
      hair: { p0: mid, p1: { x: mid.x - 16, y: mid.y + 16 }, p2: { x: mid.x - 28, y: mid.y + 28 }, p3: { x: mid.x - 36, y: Math.min(safeSoilBottom + 10, mid.y + 38) } },
    };
  });

  // Right ores = REAL radar sources fanned cleanly across right subterranean chamber
  const displaySources = radarSources.slice(0, 7);
  const rightOres = (displaySources.length ? displaySources : [{ id: 'WAIT-01', title: '尚未联网核验来源', platform: 'radar', quote_verified: 'unknown', quotes: [] }])
    .map((src, i, arr) => {
      const frac = arr.length <= 1 ? 0.5 : i / (arr.length - 1);
      const ox = Math.min(W - 64, cx + 76 + frac * Math.min(W * 0.36, 360));
      const row = i % 3;
      const oy = soilY + 38 + row * Math.min(34, soilBandH * 0.32) + Math.sin(frac * Math.PI) * 16;
      const p1 = { x: lerp(rootBase.x, ox, 0.30), y: rootBase.y + 16 + row * 12 };
      const p2 = { x: lerp(rootBase.x, ox, 0.68), y: lerp(rootBase.y + 20, oy, 0.82) };
      const mid = cubicPt(rootBase, p1, p2, { x: ox, y: oy }, 0.56);
      return {
        id: 'ore_b_' + src.id,
        side: 'right',
        source: src,
        verified: src.quote_verified === 'true',
        label: src.id,
        x: ox,
        y: oy,
        tDiscover: 0.03 + i * 0.035,
        p0: rootBase, p1, p2, p3: { x: ox, y: oy },
        hair: { p0: mid, p1: { x: mid.x + 14, y: mid.y + 14 }, p2: { x: mid.x + 26, y: mid.y + 24 }, p3: { x: mid.x + 34, y: Math.min(safeSoilBottom + 12, mid.y + 34) } },
      };
    });

  // Reset nutrient sap particles bound to real roots -> trunk -> living boughs
  const livingBoughs = boughs.filter(b => b.kind !== 'falsified');
  const allOres = [...leftOres, ...rightOres];
  app.sapParticles = Array.from({ length: 54 }, (_, i) => ({
    offset: i / 54,
    speed: 0.11 + (i % 6) * 0.017,
    oreIdx: allOres.length ? i % allOres.length : 0,
    boughIdx: livingBoughs.length ? i % livingBoughs.length : 0,
    size: 1.8 + (i % 3) * 0.65,
  }));

  app.airMotes = Array.from({ length: 38 }, () => ({
    x: rand() * W,
    y: rand() * soilY,
    vx: (rand() - 0.5) * 8,
    vy: -3 - rand() * 7,
    r: 0.8 + rand() * 1.7,
    alpha: 0.12 + rand() * 0.28,
    phase: rand() * Math.PI * 2,
  }));

  app.pollenSparks = Array.from({ length: 28 }, (_, i) => ({
    boughIdx: livingBoughs.length ? i % livingBoughs.length : 0,
    offset: rand(),
    driftX: (rand() - 0.5) * 46,
    riseY: 24 + rand() * 48,
    size: 1.1 + rand() * 1.6,
  }));

  // Deterministic falling withered leaves triggered during pruning phase (0.46 -> 0.66)
  app.fallingLeaves = [];
  boughs.filter(b => b.kind === 'falsified').forEach((fb) => {
    for (let k = 0; k < 10; k++) {
      const pt = cubicPt(fb.p0, fb.p1, fb.p2, fb.p3, 0.35 + (k / 10) * 0.65);
      app.fallingLeaves.push({
        startX: pt.x,
        startY: pt.y,
        tDrop: 0.46 + (k / 10) * 0.16,
        drift: (rand() - 0.5) * 58,
        spin: (rand() - 0.5) * 5,
        size: 6 + rand() * 4,
      });
    }
  });

  app.scene = {
    origin,
    soilY,
    cx,
    trunk,
    boughs,
    livingBoughs,
    leftOres,
    rightOres,
    allOres,
    radarALeftCenter,
    radarBRightCenter,
    radarSources,
    radarClaims,
    strongCount,
    verifiedCount: verifiedSources.length,
    highClaimsCount,
  };
}

// Tapered organic botanical stem renderer with subtle bark edge & luminous vascular core
function drawOrganicBranch(p0, p1, p2, p3, grow, wStart, wEnd, barkColor, coreColor, coreAlpha, alpha = 1, steps = 26) {
  if (grow <= 0.005) return null;
  const n = Math.max(5, Math.round(steps * grow));
  const left = [];
  const right = [];
  const center = [];
  let tipPt = p0;

  for (let i = 0; i <= n; i++) {
    const u = (i / n) * grow;
    const pt = cubicPt(p0, p1, p2, p3, u);
    const tan = cubicTan(p0, p1, p2, p3, u);
    const len = Math.hypot(tan.x, tan.y) || 1;
    const nx = -tan.y / len;
    const ny = tan.x / len;
    const r = lerp(wStart, wEnd, i / n) * 0.5;
    left.push({ x: pt.x + nx * r, y: pt.y + ny * r });
    right.push({ x: pt.x - nx * r, y: pt.y - ny * r });
    center.push(pt);
    tipPt = pt;
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = barkColor;
  ctx.beginPath();
  ctx.moveTo(left[0].x, left[0].y);
  for (let i = 1; i < left.length; i++) ctx.lineTo(left[i].x, left[i].y);
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
  ctx.closePath();
  ctx.fill();

  // Inner bioluminescent sap vein
  if (coreAlpha > 0.02 && center.length > 2) {
    ctx.strokeStyle = coreColor;
    ctx.globalAlpha = alpha * coreAlpha;
    ctx.lineWidth = Math.max(1, wEnd * 0.45);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(center[0].x, center[0].y);
    for (let i = 1; i < center.length; i++) ctx.lineTo(center[i].x, center[i].y);
    ctx.stroke();
  }
  ctx.restore();
  return tipPt;
}

function drawLeaf(x, y, angle, size, open, shift, alpha = 1) {
  if (open <= 0.03) return;
  const s = size * open;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = alpha * Math.min(1, open * 1.15);
  const grad = ctx.createLinearGradient(0, 0, s, 0);
  if (shift > 0.55) {
    grad.addColorStop(0, '#1f5c44');
    grad.addColorStop(1, '#5eead4');
  } else {
    grad.addColorStop(0, '#27593a');
    grad.addColorStop(1, '#6ee7b7');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(s * 0.28, -s * 0.42, s * 0.78, -s * 0.30, s, 0);
  ctx.bezierCurveTo(s * 0.78, s * 0.30, s * 0.28, s * 0.42, 0, 0);
  ctx.fill();
  ctx.strokeStyle = 'rgba(220, 252, 231, 0.22)';
  ctx.lineWidth = 0.65;
  ctx.beginPath();
  ctx.moveTo(1.5, 0);
  ctx.lineTo(s * 0.82, 0);
  ctx.stroke();
  ctx.restore();
}

function drawBlossom(x, y, open, size, sway, glowIntensity = 1) {
  if (open <= 0.02) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(sway * 0.4);

  // Bioluminescent bloom aura
  const haloR = size * (2.4 + 0.6 * open);
  const halo = ctx.createRadialGradient(0, 0, 1, 0, 0, haloR);
  halo.addColorStop(0, `rgba(251, 191, 36, ${0.42 * open * glowIntensity})`);
  halo.addColorStop(0.5, `rgba(245, 158, 11, ${0.14 * open * glowIntensity})`);
  halo.addColorStop(1, 'rgba(245, 158, 11, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, haloR, 0, Math.PI * 2);
  ctx.fill();

  // Outer 5 petals + inner 5 offset petals for rich botanical depth
  const layers = [
    { count: 5, rot: 0, scale: 1.0, c0: '#d97706', c1: '#fde68a', alpha: 0.86 },
    { count: 5, rot: Math.PI / 5, scale: 0.68, c0: '#f59e0b', c1: '#fffbeb', alpha: 0.92 },
  ];
  for (const layer of layers) {
    for (let i = 0; i < layer.count; i++) {
      const a = (i / layer.count) * Math.PI * 2 - Math.PI / 2 + layer.rot;
      const pLen = size * layer.scale * (0.35 + 0.82 * open);
      const pWid = size * layer.scale * (0.16 + 0.34 * open);
      ctx.save();
      ctx.rotate(a);
      const g = ctx.createLinearGradient(0, 0, 0, -pLen);
      g.addColorStop(0, layer.c0);
      g.addColorStop(1, layer.c1);
      ctx.fillStyle = g;
      ctx.globalAlpha = layer.alpha * Math.min(1, open * 1.35);
      ctx.beginPath();
      ctx.moveTo(0, -1);
      ctx.bezierCurveTo(-pWid, -pLen * 0.38, -pWid * 0.88, -pLen * 0.92, 0, -pLen);
      ctx.bezierCurveTo(pWid * 0.88, -pLen * 0.92, pWid, -pLen * 0.38, 0, -1);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.fillStyle = '#fffbeb';
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(2, size * 0.22 * open), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawGoldenFruit(x, y, ripe, sway) {
  if (ripe <= 0.03) return;
  const r = 13.5 * ripe;
  ctx.save();
  ctx.translate(x, y + r * 0.95);
  ctx.rotate(sway * 0.55);

  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 3.1);
  glow.addColorStop(0, 'rgba(250, 204, 21, 0.55)');
  glow.addColorStop(0.45, 'rgba(234, 179, 8, 0.20)');
  glow.addColorStop(1, 'rgba(234, 179, 8, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, r * 3.1, 0, Math.PI * 2);
  ctx.fill();

  // Delicate stem
  ctx.strokeStyle = '#6ee7b7';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.48);
  ctx.quadraticCurveTo(3, -r * 1.15, 0, -r * 0.86);
  ctx.stroke();

  // Sculpted glowing golden fruit
  const g = ctx.createRadialGradient(-r * 0.32, -r * 0.30, r * 0.12, 0, 0, r * 1.25);
  g.addColorStop(0, '#fef9c3');
  g.addColorStop(0.42, '#facc15');
  g.addColorStop(0.82, '#d97706');
  g.addColorStop(1, '#92400e');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.92);
  ctx.bezierCurveTo(r * 0.96, -r * 0.72, r * 1.12, r * 0.70, 0, r * 0.98);
  ctx.bezierCurveTo(-r * 1.12, r * 0.70, -r * 0.96, -r * 0.72, 0, -r * 0.92);
  ctx.fill();

  // Specular highlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.32, -r * 0.28, r * 0.18, r * 0.34, -0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPillLabel(x, y, text, borderColor, align = 'center', alpha = 1) {
  if (alpha <= 0.04) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = '500 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  const tw = ctx.measureText(text).width;
  const pw = tw + 16;
  const ph = 22;
  const bx = align === 'left' ? x : (align === 'right' ? x - pw : x - pw / 2);
  const clampedX = Math.max(14, Math.min(W - pw - 14, bx));
  const clampedY = Math.max(72, Math.min(H - 125, y - ph / 2));

  ctx.fillStyle = 'rgba(13, 15, 19, 0.78)';
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(clampedX, clampedY, pw, ph, 11);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ece7dc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, clampedX + pw / 2, clampedY + ph / 2 + 0.5);
  ctx.restore();
}

function updateNarrative(p, sc) {
  const pct = Math.round(p * 100);
  pctReadout.textContent = pct + '%';
  document.querySelectorAll('.ms-btn').forEach(btn => {
    const mp = Number(btn.dataset.p);
    btn.classList.toggle('active', Math.abs(p - mp) < 0.11);
  });

  const title = sc.origin.title;
  let badge = '';
  let desc = '';
  if (p < 0.18) {
    badge = '阶段 1 · 双雷达扎根探测';
    desc = `埋下「${title}」种子。地下双雷达率先发出声纳波，分别探测行业裂变线索（左）与 ${sc.radarSources.length} 条公开实证矿脉（右）。`;
  } else if (p < 0.44) {
    badge = '阶段 2 · 养分上涌破土抽枝';
    desc = `两个 radar 持续将真实养分泵入主茎，破土向上舒展，按第一性原理分化出 ${sc.boughs.length} 条商业主枝。`;
  } else if (p < 0.66) {
    const fCount = sc.boughs.filter(b => b.kind === 'falsified').length;
    badge = '阶段 3 · 红线断供与枯枝剪除';
    desc = fCount
      ? `radar 核查触发 ${fCount} 条红线/低净利证伪，养分在分叉口截断，伪商机枯枝失水落叶，全部营养集中供给健康树冠。`
      : '持续过滤薄弱线索，养分向高壁垒、可核验的重点枝干汇聚。';
  } else if (p < 0.86) {
    badge = '阶段 4 · 强证开花绽放';
    desc = `持续输入 ${sc.verifiedCount} 条原文核验来源（${sc.strongCount} 项 STRONG 强证 / ${sc.highClaimsCount} 条高信主张），健康枝头逐瓣绽放。`;
  } else {
    badge = '阶段 5 · 落地挂果（点击枝头/矿点查真凭实据）';
    desc = `核心路径已具备完整落地方案与 48 小时首步测试清单——点击任意花果、枯枝或地下矿点，直接查看真实数据与原文链接。`;
  }
  phaseBadge.textContent = badge;
  phaseDesc.textContent = desc;
  cinemaCaption.textContent = `${title} · ${badge}`;
}

function drawFrame(now) {
  const dt = Math.min(0.05, (now - app.lastTs) / 1000);
  app.lastTs = now;
  app.time += dt;
  app.radarSweepA = (app.radarSweepA + dt * 0.48) % 1;
  app.radarSweepB = (app.radarSweepB + dt * 0.56 + 0.0001) % 1;

  if (app.playing) {
    app.progress += dt * 0.072;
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
  const { soilY, cx, trunk } = sc;
  const wind = Math.sin(t * 1.15) * 0.032 + Math.sin(t * 2.1 + 1.2) * 0.012;
  const swayPx = wind * 190 * smoothstep(0.20, 0.78, p);

  updateNarrative(p, sc);
  app.hitTargets = [];

  // 1. Atmospheric sky + subterranean geological cross-section
  const skyG = ctx.createRadialGradient(cx, soilY * 0.45, 20, cx, soilY * 0.5, Math.max(W, H) * 0.75);
  skyG.addColorStop(0, '#14181e');
  skyG.addColorStop(0.55, '#0d1014');
  skyG.addColorStop(1, '#08090b');
  ctx.fillStyle = skyG;
  ctx.fillRect(0, 0, W, soilY);

  // Subtle warm canopy aura once blooming begins
  const bloomAura = smoothstep(0.62, 0.92, p);
  if (bloomAura > 0.01) {
    const cg = ctx.createRadialGradient(cx, soilY * 0.36, 10, cx, soilY * 0.38, Math.min(W, H) * 0.42);
    cg.addColorStop(0, `rgba(245, 184, 72, ${0.11 * bloomAura})`);
    cg.addColorStop(0.5, `rgba(52, 211, 153, ${0.05 * bloomAura})`);
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = cg;
    ctx.fillRect(0, 0, W, soilY);
  }

  // Deep underground soil gradient
  const soilG = ctx.createLinearGradient(0, soilY, 0, H);
  soilG.addColorStop(0, '#121518');
  soilG.addColorStop(0.35, '#0d1013');
  soilG.addColorStop(1, '#07090b');
  ctx.fillStyle = soilG;
  ctx.fillRect(0, soilY, W, H - soilY);

  // Ambient floating sky dust motes
  for (const m of app.airMotes) {
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    if (m.y < -10) { m.y = soilY - 6; m.x = Math.random() * W; }
    if (m.x < -10) m.x = W + 10;
    if (m.x > W + 10) m.x = -10;
    const tw = 0.5 + 0.5 * Math.sin(t * 2 + m.phase);
    ctx.fillStyle = `rgba(235, 226, 204, ${m.alpha * tw})`;
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. SUBTERRANEAN DUAL-RADAR SONAR FIELDS (Left: Opportunity Sniffer, Right: Radar Verifier)
  function drawSonarField(center, colorRgb, sweepPhase, label) {
    const maxR = Math.min(W * 0.23, 210);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, soilY, W, H - soilY);
    ctx.clip();

    for (let ring = 0; ring < 3; ring++) {
      const rp = (sweepPhase + ring / 3) % 1;
      const rad = 14 + rp * maxR;
      ctx.strokeStyle = `rgba(${colorRgb}, ${(1 - rp) * 0.22})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(center.x, center.y, rad, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Core emitter glow
    const eg = ctx.createRadialGradient(center.x, center.y, 1, center.x, center.y, 38);
    eg.addColorStop(0, `rgba(${colorRgb}, 0.22)`);
    eg.addColorStop(1, `rgba(${colorRgb}, 0)`);
    ctx.fillStyle = eg;
    ctx.beginPath();
    ctx.arc(center.x, center.y, 38, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillStyle = `rgba(${colorRgb}, 0.72)`;
    ctx.textAlign = center.x < cx ? 'left' : 'right';
    ctx.fillText(label, center.x < cx ? 24 : W - 24, soilY + 22);
    ctx.restore();
  }
  drawSonarField(sc.radarALeftCenter, '45, 212, 191', app.radarSweepA, 'RADAR A · 商机嗅探器（线索与裂变养分）');
  drawSonarField(sc.radarBRightCenter, '56, 189, 248', app.radarSweepB, 'RADAR B · 证据审计引擎（原文核验与红线养分）');

  // Soil horizon curved contour + subtle mineral highlight
  ctx.save();
  ctx.strokeStyle = 'rgba(214, 196, 165, 0.24)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, soilY + 2);
  ctx.bezierCurveTo(W * 0.3, soilY - 6, W * 0.7, soilY - 6, W, soilY + 2);
  ctx.stroke();
  ctx.restore();

  // 3. UNDERGROUND ROOTS + REAL MINERAL ORES
  for (const ore of sc.allOres) {
    const rg = smoothstep(ore.tDiscover, ore.tDiscover + 0.28, p);
    const isLeft = ore.side === 'left';
    const rootColor = isLeft ? '#134e4a' : '#0c4a6e';
    const coreColor = isLeft ? '#2dd4bf' : '#38bdf8';
    drawOrganicBranch(ore.p0, ore.p1, ore.p2, ore.p3, rg, 5.4, 1.0, rootColor, coreColor, 0.65, 0.92, 22);
    if (ore.hair && rg > 0.55) {
      const hg = smoothstep(0.55, 1.0, rg);
      drawOrganicBranch(ore.hair.p0, ore.hair.p1, ore.hair.p2, ore.hair.p3, hg, 2.0, 0.4, rootColor, coreColor, 0.35, 0.65, 10);
    }

    // Mineral ore node glows once discovered by radar sonar!
    if (rg > 0.45) {
      const pulse = 0.7 + 0.3 * Math.sin(t * 3 + ore.x * 0.04);
      const oreR = (ore.verified ? 5.2 : 4.0) * smoothstep(0.45, 0.9, rg);
      ctx.save();
      const og = ctx.createRadialGradient(ore.x, ore.y, 1, ore.x, ore.y, oreR * 3.8);
      og.addColorStop(0, isLeft ? `rgba(45, 212, 191, ${0.65 * pulse})` : `rgba(56, 189, 248, ${0.75 * pulse})`);
      og.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = og;
      ctx.beginPath();
      ctx.arc(ore.x, ore.y, oreR * 3.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = ore.verified ? '#e0f2fe' : coreColor;
      ctx.beginPath();
      ctx.arc(ore.x, ore.y, oreR, 0, Math.PI * 2);
      ctx.fill();

      if (app.showLabels && rg > 0.85) {
        ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
        ctx.fillStyle = isLeft ? 'rgba(153, 246, 228, 0.78)' : 'rgba(186, 230, 253, 0.85)';
        ctx.textAlign = 'center';
        ctx.fillText(ore.label, ore.x, ore.y + 15);
      }
      ctx.restore();

      app.hitTargets.push({
        id: ore.id,
        x: ore.x,
        y: ore.y,
        r: 18,
        kind: isLeft ? 'ore-left' : 'ore-right',
        title: isLeft ? `嗅探矿点 · ${ore.node.title}` : `实证矿点 · ${ore.source.id}`,
        subtitle: isLeft
          ? (ore.node.summary || '点击查看分支详情')
          : `${ore.source.title || ore.source.url} (${ore.verified ? '已原文核验' : '待核验'})`,
        payload: isLeft ? { type: 'node', data: ore.node } : { type: 'source', data: ore.source },
      });
    }
  }

  // 4. LIVING SEED HEART AT SOIL LINE (converges both radar streams)
  const heartGlowR = 16 + 10 * smoothstep(0.05, 0.6, p) + Math.sin(t * 2.5) * 2;
  const hg = ctx.createRadialGradient(cx, soilY + 6, 2, cx, soilY + 6, heartGlowR * 1.9);
  hg.addColorStop(0, 'rgba(52, 211, 153, 0.55)');
  hg.addColorStop(0.5, 'rgba(56, 189, 248, 0.22)');
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.arc(cx, soilY + 6, heartGlowR * 1.9, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.fillStyle = '#3f3528';
  ctx.strokeStyle = '#6ee7b7';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.ellipse(cx, soilY + 6, 9, 6, -0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  app.hitTargets.push({
    id: sc.origin.id,
    x: cx,
    y: soilY + 6,
    r: 22,
    kind: 'seed',
    title: `种子原点 · ${sc.origin.title}`,
    subtitle: sc.origin.summary || '',
    payload: { type: 'node', data: sc.origin },
  });

  // 5. MAIN LIVING TRUNK (breaks soil 0.08 -> 0.42, thickens as nutrients accumulate)
  const trunkGrow = smoothstep(0.08, 0.40, p);
  const trP0 = trunk.p0;
  const trP1 = { x: trunk.p1.x + swayPx * 0.15, y: trunk.p1.y };
  const trP2 = { x: trunk.p2.x + swayPx * 0.35, y: trunk.p2.y };
  const trP3 = { x: trunk.p3.x + swayPx * 0.52, y: trunk.p3.y };
  const wScale = 0.55 + 0.45 * smoothstep(0.18, 0.85, p);

  drawOrganicBranch(trP0, trP1, trP2, trP3, trunkGrow, trunk.baseW * wScale, trunk.topW * wScale, '#2c3d32', '#6ee7b7', 0.48, 1, 28);

  // Tender early sprout cotyledons near trunk base
  const cotOpen = smoothstep(0.14, 0.28, p);
  if (cotOpen > 0.02) {
    const cp = cubicPt(trP0, trP1, trP2, trP3, 0.20);
    drawLeaf(cp.x - 2, cp.y, -2.55 + wind * 2, 16, cotOpen, 0.7, 0.8);
    drawLeaf(cp.x + 2, cp.y, -0.58 + wind * 2, 15, cotOpen, 0.3, 0.8);
  }

  // 6. BOUGHS, SUB-TWIGS, LEAVES, WITHERING & FALLING LEAVES
  const activeBoughCurves = new Map();

  for (const b of sc.boughs) {
    const bg = smoothstep(b.tStart, b.tEnd, p);
    if (bg <= 0.01) continue;

    if (b.kind === 'falsified') {
      const wither = smoothstep(0.45, 0.64, p);
      const bp0 = b.p0;
      const bp1 = { x: b.p1.x, y: b.p1.y + wither * 12 };
      const bp2 = { x: b.p2.x, y: b.p2.y + wither * 26 };
      const bp3 = { x: b.p3.x, y: b.p3.y + wither * 40 };

      const barkCol = wither > 0.4 ? '#3e3a34' : '#2d4537';
      const coreAlpha = (1 - wither) * 0.4;
      const tip = drawOrganicBranch(bp0, bp1, bp2, bp3, bg, b.wStart, b.wEnd, barkCol, '#34d399', coreAlpha, 1 - wither * 0.35, 22);

      // Flash red blockade ring at fork when pruning cuts off nutrients!
      const blockFlash = Math.sin(clamp01((p - 0.44) / 0.16) * Math.PI);
      if (blockFlash > 0.05) {
        ctx.save();
        ctx.strokeStyle = `rgba(248, 113, 113, ${blockFlash * 0.85})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(bp0.x + (bp1.x - bp0.x) * 0.18, bp0.y + (bp1.y - bp0.y) * 0.18, 8 + (1 - blockFlash) * 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Sparse twigs on falsified branch
      for (const tw of b.twigs) {
        const tg = smoothstep(b.tStart + tw.tAttach * 0.16, b.tEnd + 0.04, p);
        if (tg <= 0.02) continue;
        const tp0 = cubicPt(bp0, bp1, bp2, bp3, tw.tAttach);
        const dx = tp0.x - tw.p0.x;
        const dy = tp0.y - tw.p0.y;
        drawOrganicBranch(
          tp0,
          { x: tw.p1.x + dx, y: tw.p1.y + dy + wither * 8 },
          { x: tw.p2.x + dx, y: tw.p2.y + dy + wither * 14 },
          { x: tw.p3.x + dx, y: tw.p3.y + dy + wither * 18 },
          tg, tw.wStart, tw.wEnd, barkCol, '#000', 0, 0.72 - wither * 0.25, 10
        );
      }

      if (tip && bg > 0.72) {
        const isRight = bp3.x >= cx;
        if (app.showLabels && wither > 0.45) {
          drawPillLabel(tip.x + (isRight ? 10 : -10), tip.y + 14, `枯枝 · ${b.node.title.slice(0, 14)}`, 'rgba(248, 113, 113, 0.45)', isRight ? 'left' : 'right', 0.82);
        }
        app.hitTargets.push({
          id: b.id,
          x: tip.x,
          y: tip.y,
          r: 24,
          kind: 'falsified',
          title: `枯枝证伪 · ${b.node.title}`,
          subtitle: b.node.killReason || b.node.risk || '红线/证伪已剪除',
          payload: { type: 'node', data: b.node },
        });
      }
      continue;
    }

    // Living healthy bough with gentle wind sway
    const bp0 = { x: b.p0.x + swayPx * 0.48, y: b.p0.y };
    const bp1 = { x: b.p1.x + swayPx * 0.72, y: b.p1.y };
    const bp2 = { x: b.p2.x + swayPx * 0.94, y: b.p2.y };
    const bp3 = { x: b.p3.x + swayPx * 1.12, y: b.p3.y };
    activeBoughCurves.set(b.id, { p0: bp0, p1: bp1, p2: bp2, p3: bp3, grow: bg });

    const coreCol = p > 0.65 && (b.kind === 'crown' || b.isStarred) ? '#fbbf24' : '#6ee7b7';
    const tip = drawOrganicBranch(bp0, bp1, bp2, bp3, bg, b.wStart * wScale, b.wEnd, '#2a4635', coreCol, 0.52, 1, 24);

    // Secondary organic twigs + rich leaf clusters
    for (const tw of b.twigs) {
      const tg = smoothstep(b.tStart + tw.tAttach * 0.22, b.tEnd + 0.08, p);
      if (tg <= 0.02) continue;
      const anchor = cubicPt(bp0, bp1, bp2, bp3, tw.tAttach);
      const dx = anchor.x - tw.p0.x;
      const dy = anchor.y - tw.p0.y;
      const tp1 = { x: tw.p1.x + dx + swayPx * 0.14, y: tw.p1.y + dy };
      const tp2 = { x: tw.p2.x + dx + swayPx * 0.22, y: tw.p2.y + dy };
      const tp3 = { x: tw.p3.x + dx + swayPx * 0.28, y: tw.p3.y + dy };
      drawOrganicBranch(anchor, tp1, tp2, tp3, tg, tw.wStart, tw.wEnd, '#2d4e3a', '#6ee7b7', 0.25, 0.95, 10);

      for (const st of tw.subTwigs || []) {
        if (tg < 0.55) continue;
        const stg = smoothstep(0.55, 1.0, tg);
        const sdx = dx + swayPx * 0.16;
        drawOrganicBranch(
          { x: st.p0.x + sdx, y: st.p0.y + dy },
          { x: st.p1.x + sdx, y: st.p1.y + dy },
          { x: st.p2.x + sdx, y: st.p2.y + dy },
          { x: st.p3.x + sdx, y: st.p3.y + dy },
          stg, 1.6, 0.45, '#2d4e3a', '#6ee7b7', 0.2, 0.85, 8
        );
      }

      for (const lf of tw.leaves) {
        const lo = smoothstep(b.tStart + tw.tAttach * 0.26 + lf.t * 0.12, b.tEnd + 0.12, p);
        if (lo <= 0.03 || lf.t > tg) continue;
        const lp = cubicPt(anchor, tp1, tp2, tp3, lf.t);
        const ltan = cubicTan(anchor, tp1, tp2, tp3, lf.t);
        const lAng = Math.atan2(ltan.y, ltan.x) + lf.angleOffset + Math.sin(t * 2.2 + lf.phase) * 0.07;
        drawLeaf(lp.x, lp.y, lAng, lf.size, lo, lf.hueShift, 0.88);
      }
    }

    // Real child tool/skill sub-boughs
    for (const sub of b.subNodes) {
      const sg = smoothstep(sub.tStart, sub.tEnd, p);
      if (sg <= 0.02) continue;
      const sp0 = cubicPt(bp0, bp1, bp2, bp3, sub.tAttach);
      const dx = sp0.x - sub.p0.x;
      const dy = sp0.y - sub.p0.y;
      const sp1 = { x: sub.p1.x + dx + swayPx * 0.18, y: sub.p1.y + dy };
      const sp2 = { x: sub.p2.x + dx + swayPx * 0.26, y: sub.p2.y + dy };
      const sp3 = { x: sub.p3.x + dx + swayPx * 0.34, y: sub.p3.y + dy };
      const subTip = drawOrganicBranch(sp0, sp1, sp2, sp3, sg, sub.wStart, sub.wEnd, '#2d523d', '#fbbf24', 0.45, 1, 18);
      if (subTip && p > 0.66) {
        const bo = smoothstep(0.66, 0.86, p);
        drawBlossom(subTip.x, subTip.y, bo, 15, wind, 0.95);
        if (app.showLabels && bo > 0.55) {
          drawPillLabel(subTip.x, subTip.y - 38, `开花 · ${sub.node.title.slice(0, 14)}`, 'rgba(251, 191, 36, 0.55)', 'center', bo);
        }
        app.hitTargets.push({
          id: sub.id,
          x: subTip.x,
          y: subTip.y,
          r: 22,
          kind: 'bloom',
          title: `效率工具开花 · ${sub.node.title}`,
          subtitle: sub.node.summary || sub.node.earn || '',
          payload: { type: 'node', data: sub.node },
        });
      }
    }

    // Companion blossoms on outer twigs
    for (const bl of b.blossoms) {
      const bo = smoothstep(bl.tOpen, bl.tOpen + 0.16, p);
      if (bo > 0.02) {
        drawBlossom(bl.pt.x + swayPx * 1.18, bl.pt.y, bo, bl.size, wind + Math.sin(t + bl.phase) * 0.05, 0.72);
      }
    }

    // Crown / main branch tip bloom & golden fruit
    if (tip && p > 0.60) {
      const bloomOpen = smoothstep(0.60, 0.82, p) * (b.kind === 'crown' ? 1.0 : (b.isStarred ? 0.85 : 0.55));
      const fruitRipe = b.kind === 'crown' ? smoothstep(0.84, 0.98, p) : 0;

      drawBlossom(tip.x, tip.y, bloomOpen * (1 - fruitRipe * 0.55), b.kind === 'crown' ? 18 : 13, wind, 1.05);
      if (fruitRipe > 0.03) {
        drawGoldenFruit(tip.x, tip.y + 4, fruitRipe, wind);
      }

      if (app.showLabels && bloomOpen > 0.45) {
        const tagPrefix = fruitRipe > 0.55
          ? (b.hasOfflineFruit ? '实测挂果 · ' : '成熟待摘 · ')
          : (b.isStarred ? '强证开花 · ' : '含苞成长 · ');
        const borderC = fruitRipe > 0.55 ? 'rgba(250, 204, 21, 0.75)' : 'rgba(251, 191, 36, 0.52)';
        const isRightTip = tip.x >= cx;
        drawPillLabel(
          tip.x + (isRightTip ? 24 : -24),
          tip.y - 40,
          `${tagPrefix}${b.node.title.slice(0, 15)}`,
          borderC,
          isRightTip ? 'left' : 'right',
          Math.min(1, bloomOpen * 1.3)
        );
      }

      app.hitTargets.push({
        id: b.id,
        x: tip.x,
        y: tip.y + (fruitRipe > 0.4 ? 10 : 0),
        r: 28,
        kind: fruitRipe > 0.4 ? 'fruit' : 'bloom',
        title: `${fruitRipe > 0.4 ? '成熟果实' : '绽放方向'} · ${b.node.title}`,
        subtitle: `${b.node.earn || ''} ${b.node.firstStep ? '· 首步: ' + b.node.firstStep.slice(0, 32) : ''}`.trim(),
        payload: { type: 'node', data: b.node },
      });
    }
  }

  // 7. FALLING WITHERED LEAVES during pruning (0.46 -> 0.72)
  for (const fl of app.fallingLeaves) {
    const dtFall = (p - fl.tDrop) / 0.22;
    if (dtFall <= 0 || dtFall >= 1) continue;
    const fx = fl.startX + Math.sin(dtFall * Math.PI * 2.5) * 14 + fl.drift * dtFall;
    const fy = lerp(fl.startY, soilY - 2, dtFall * dtFall * 0.4 + dtFall * 0.6);
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(fl.spin * dtFall * 3);
    ctx.globalAlpha = (1 - dtFall) * 0.78;
    ctx.fillStyle = '#8b7355';
    ctx.beginPath();
    ctx.ellipse(0, 0, fl.size, fl.size * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 8. CONTINUOUS BIOLUMINESCENT NUTRIENT STREAM (Underground Radar Ores -> Trunk -> Living Boughs)
  if (p > 0.05 && sc.allOres.length) {
    for (const sp of app.sapParticles) {
      const cycle = (t * sp.speed + sp.offset) % 1;
      const ore = sc.allOres[sp.oreIdx % sc.allOres.length];
      let pt = null;
      let col = ore.side === 'left' ? '#2dd4bf' : '#38bdf8';

      if (cycle < 0.36) {
        const rg = smoothstep(ore.tDiscover, ore.tDiscover + 0.28, p);
        if (rg < 0.25) continue;
        const u = (1 - cycle / 0.36) * rg;
        pt = cubicPt(ore.p0, ore.p1, ore.p2, ore.p3, u);
      } else if (cycle < 0.68 && trunkGrow > 0.15) {
        const u = ((cycle - 0.36) / 0.32) * trunkGrow;
        pt = cubicPt(trP0, trP1, trP2, trP3, u);
        col = '#6ee7b7';
      } else if (sc.livingBoughs.length) {
        const target = sc.livingBoughs[sp.boughIdx % sc.livingBoughs.length];
        const curve = activeBoughCurves.get(target.id);
        if (curve && curve.grow > 0.18) {
          const u = ((cycle - 0.68) / 0.32) * curve.grow;
          pt = cubicPt(curve.p0, curve.p1, curve.p2, curve.p3, u);
          col = p > 0.65 && target.kind === 'crown' ? '#fde047' : '#6ee7b7';
        }
      }

      if (pt) {
        ctx.save();
        ctx.fillStyle = col;
        ctx.shadowColor = col;
        ctx.shadowBlur = 10;
        ctx.globalAlpha = 0.88;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, sp.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // 9. RISING LUMINOUS POLLEN SPARKS once flowers open
  if (p > 0.68 && sc.livingBoughs.length) {
    const sparkAlpha = smoothstep(0.68, 0.88, p);
    for (const pk of app.pollenSparks) {
      const target = sc.livingBoughs[pk.boughIdx % sc.livingBoughs.length];
      const curve = activeBoughCurves.get(target.id);
      if (!curve) continue;
      const cy = (t * 0.22 + pk.offset) % 1;
      const sx = curve.p3.x + pk.driftX * cy + Math.sin(cy * 6 + pk.offset * 10) * 6;
      const sy = curve.p3.y - pk.riseY * cy;
      ctx.save();
      ctx.fillStyle = '#fef08a';
      ctx.globalAlpha = sparkAlpha * Math.sin(cy * Math.PI) * 0.72;
      ctx.beginPath();
      ctx.arc(sx, sy, pk.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  requestAnimationFrame(drawFrame);
}

// Open real evidence/business card drawer when user clicks any flower, fruit, withered twig, or underground mineral ore!
function openDrawerFor(target) {
  if (!target || !target.payload) return;
  const { type, data } = target.payload;
  if (type === 'source') {
    const verified = data.quote_verified === 'true';
    drawerKicker.textContent = `RADAR 实证矿点 · ${data.id || ''}`;
    drawerTitle.textContent = data.title || data.url || '外部公开来源';
    drawerBody.innerHTML = `
      <div>平台：<b>${esc(data.platform || 'web')}</b> · 等级：<b>${esc(data.evidence_level || '-')}</b> · 许可：<b>${esc(data.license || 'unknown')}</b></div>
      <div style="margin-top:6px;">核验状态：<b style="color:${verified ? '#34d399' : '#fbbf24'}">${verified ? '已联网原文核验 (' + esc(data.quote_verified_by || 'web') + ')' : '待核验'}</b></div>
      ${data.quotes && data.quotes[0] ? `<div class="drawer-quote">“${esc(data.quotes[0])}”</div>` : ''}
      ${data.why_selected ? `<div class="drawer-kv"><div class="drawer-kv-label">收录价值</div>${esc(data.why_selected)}</div>` : ''}
      ${data.limitations ? `<div class="drawer-kv"><div class="drawer-kv-label">边界限制</div>${esc(Array.isArray(data.limitations) ? data.limitations.join('; ') : data.limitations)}</div>` : ''}
      ${data.url ? `<a class="drawer-link" href="${esc(data.url)}" target="_blank" rel="noopener noreferrer">打开原始公开出处 ↗</a>` : ''}
    `;
  } else {
    const isFalsified = data.status === 'falsified';
    const isStarred = data.status === 'starred';
    drawerKicker.textContent = isFalsified ? '剪枝淘汰 · 已证伪' : (isStarred ? '强证开花 · 重点落地方向' : '商机节点 · 推演详情');
    drawerTitle.textContent = data.title || '';
    drawerBody.innerHTML = `
      <div>${esc(data.summary || '暂无摘要')}</div>
      ${data.earn ? `<div class="drawer-kv"><div class="drawer-kv-label">商业空间 / 变现</div><b>${esc(data.earn)}</b>${data.barrier ? ' · 门槛：' + esc(data.barrier) : ''}</div>` : ''}
      ${data.firstStep ? `<div class="drawer-kv"><div class="drawer-kv-label">48 小时最小落地验证</div>${esc(data.firstStep)}</div>` : ''}
      ${isFalsified && data.killReason ? `<div class="drawer-kv" style="border-color:rgba(248,113,113,0.4);"><div class="drawer-kv-label" style="color:#f87171;">证伪死因（养分断供依据）</div>${esc(data.killReason)}</div>` : ''}
      ${data.risk ? `<div class="drawer-kv"><div class="drawer-kv-label">合规与风控红线</div>${esc(data.risk)}</div>` : ''}
    `;
  }
  drawer.classList.add('open');
}

// Controls wiring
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
  } else if (e.key === ' ') {
    e.preventDefault();
    playBtn.click();
  }
});

canvas.addEventListener('mousemove', (e) => {
  const mx = e.clientX;
  const my = e.clientY;
  let hit = null;
  for (let i = app.hitTargets.length - 1; i >= 0; i--) {
    const item = app.hitTargets[i];
    if (Math.hypot(mx - item.x, my - item.y) <= item.r) {
      hit = item;
      break;
    }
  }
  app.hoveredTarget = hit;
  canvas.classList.toggle('hovering', !!hit);
  if (hit && !document.body.classList.contains('cinema')) {
    hoverTip.innerHTML = `<div style="font-weight:600;color:#ece7dc;">${esc(hit.title)}</div><div style="color:#a8a295;margin-top:2px;">${esc(hit.subtitle).slice(0, 80)}</div><div style="color:#38bdf8;font-size:10.5px;margin-top:4px;">点击查看完整实证详情</div>`;
    hoverTip.style.left = Math.min(W - 260, Math.max(12, mx + 16)) + 'px';
    hoverTip.style.top = Math.min(H - 100, Math.max(12, my - 18)) + 'px';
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

const importJsonInput = document.getElementById('importJsonInput');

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
