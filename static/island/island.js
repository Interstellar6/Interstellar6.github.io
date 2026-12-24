/* Aletheia Isle · 旅途之岛
 * 俯视小岛探索：收集光（splat），重建五座圣所。纯 Canvas 2D，无外部依赖。
 * 结构：常量 → 确定性世界生成（纯函数，可在 node 下测试）→ 渲染 → 输入 → 挑战 → 存档。
 */
(function () {
  "use strict";

  const TS = 16; // 每格像素（地图坐标）
  const MW = 120;
  const MH = 90;
  const SEED = 20251224;
  const SAVE_KEY = "aletheia-isle-v1";
  const SPLAT_COUNT = 72;
  const PEAK_H = 0.93;

  const T = { DEEP: 0, SHALLOW: 1, SAND: 2, GRASS: 3, FOREST: 4, ROCK: 5, SNOW: 6, PEAK: 7, RUIN: 8, WALL: 9 };
  const WALKABLE = [false, false, true, true, true, true, true, false, true, false];
  const SPEED = [0, 0, 0.95, 1, 0.82, 0.9, 0.85, 0, 1, 0];
  const BIOME_NAME = ["深海", "浅滩", "海岸", "草原", "森林", "岩坡", "雪原", "山巅", "废墟", "残墙"];

  const SHRINES = [
    {
      code: "MMGS", name: "协同之环", biome: "草原", keys: "多模型协同 · 稀疏视角", kind: "静态", cost: 5, color: "#9fd4ff",
      lore: "只有寥寥几个视角时，单一模型看到的总是残缺的。让几个模型各自看一部分、再彼此校准，轮廓才会闭合。",
      task: "三枚视环彼此牵连：转动一枚，会带动下一枚。把三道光标都转到正上方。",
    },
    {
      code: "TA-GS", name: "纹理之林", biome: "森林", keys: "纹理强度 × 深度梯度", kind: "静态", cost: 8, color: "#a8f0b0",
      lore: "高斯不该平均地撒。纹理浓的地方、深度陡变的地方，才值得多放几颗。",
      task: "每格标着纹理强度 T 与深度梯度 ∇。只在 T × ∇ ≥ 4 的格子里「致密化」。",
    },
    {
      code: "Sparse4DGS", name: "潮汐钟楼", biome: "海岸", keys: "TADR + TACO · 稀疏帧", kind: "动态", cost: 10, color: "#ffd08a",
      lore: "动态场景只给了稀疏的几帧。看不见的那些时刻，要靠运动的连续性去补。",
      task: "光点只在稀疏帧里闪现。读出它的节奏，在它经过金色区间时按下（空格 / 点击）。命中 3 次。",
    },
    {
      code: "SR4D", name: "残响遗迹", biome: "废墟", keys: "渐进残差 + 子像素", kind: "动态 · 低分辨率单目", cost: 12, color: "#f5a3c7",
      lore: "单目、低分辨率、还在动。那就一层一层地补残差，在子像素的缝隙里找对齐。",
      task: "左边是低分辨率的观测。三个候选里只有一个下采样后与它完全一致——选出它。三轮，分辨率逐级升高。",
    },
    {
      code: "SRSplat", name: "雪顶星台", biome: "雪原", keys: "RGFE + TADC · 稀疏低分辨率多视图", kind: "静态", cost: 14, color: "#c9b8ff",
      lore: "多视图都又少又糊。借一张清晰的参考去增强特征，模糊的视图才认得出彼此。",
      task: "把每一张模糊的低分辨率视图，配对到它对应的清晰参考。",
    },
  ];

  const STONES = [
    "这座岛只剩下零散的光点。走过的地方，才会慢慢被看见。",
    "只有几张照片，也能拼出一座城——前提是你知道该相信哪一张。",
    "纹理浓的地方要多放几颗高斯；边缘陡的地方，也是。",
    "会动的东西最难记住。相邻两帧之间，运动应当是连续的。",
    "画面很糊的时候，就一点点补上残差，别急着一步到位。",
    "从山顶往下看，每一束光都在回应另一束光。",
  ];

  // ---------------------------------------------------------------
  // 确定性随机 + 值噪声
  // ---------------------------------------------------------------
  function mulberry32(a) {
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeNoise(seed) {
    const rnd = mulberry32(seed);
    const perm = new Uint16Array(512);
    const vals = new Float32Array(256);
    const p = [];
    for (let i = 0; i < 256; i += 1) { vals[i] = rnd(); p.push(i); }
    for (let i = 255; i > 0; i -= 1) { const j = Math.floor(rnd() * (i + 1)); const tmp = p[i]; p[i] = p[j]; p[j] = tmp; }
    for (let i = 0; i < 512; i += 1) perm[i] = p[i & 255];
    const lattice = (ix, iy) => vals[perm[(ix & 255) + perm[iy & 255]]];
    const noise = (x, y) => {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const a = lattice(ix, iy);
      const b = lattice(ix + 1, iy);
      const c = lattice(ix, iy + 1);
      const d = lattice(ix + 1, iy + 1);
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };
    return (x, y, octaves) => {
      let sum = 0;
      let amp = 0.5;
      let norm = 0;
      let f = 1;
      for (let o = 0; o < octaves; o += 1) {
        sum += noise(x * f, y * f) * amp;
        norm += amp;
        amp *= 0.5;
        f *= 2.03;
      }
      return sum / norm;
    };
  }

  // ---------------------------------------------------------------
  // 世界生成（纯函数）
  // ---------------------------------------------------------------
  function generateWorld() {
    const fbm = makeNoise(SEED);
    const fbm2 = makeNoise(SEED + 99);
    const rnd = mulberry32(SEED + 7);
    const mountain = { x: MW * 0.5, y: MH * 0.2 };
    const ruin = { x: MW * 0.79, y: MH * 0.52, r: 8.5 };

    const heightAt = (x, y) => {
      const nx = (x - MW / 2) / (MW * 0.47);
      const ny = (y - MH / 2) / (MH * 0.47);
      const d2 = nx * nx + ny * ny;
      let h = 0.5 - d2 * 0.72 + (fbm(x * 0.05, y * 0.05, 4) - 0.5) * 0.62;
      const mx = x - mountain.x;
      const my = y - mountain.y;
      h += 0.72 * Math.exp(-(mx * mx + my * my * 1.6) / (2 * 12 * 12));
      // 废墟一带抬平
      const rx = x - ruin.x;
      const ry = y - ruin.y;
      const rd = Math.sqrt(rx * rx + ry * ry);
      if (rd < ruin.r + 3) {
        const k = Math.max(0, 1 - Math.max(0, rd - ruin.r) / 3);
        h = h * (1 - k) + Math.max(0.22, Math.min(0.4, h)) * k;
      }
      return h;
    };
    const moistAt = (x, y) => fbm2(x * 0.07, y * 0.07, 3) + (0.5 - x / MW) * 0.32 + 0.02;

    // 高度网格：每格 4 个采样（4px 一格）
    const GS = 4;
    const GW = MW * GS + 1;
    const GH = MH * GS + 1;
    const hgrid = new Float32Array(GW * GH);
    for (let gy = 0; gy < GH; gy += 1) {
      for (let gx = 0; gx < GW; gx += 1) hgrid[gy * GW + gx] = heightAt(gx / GS, gy / GS);
    }
    const sampleH = (wx, wy) => {
      // wx, wy：地图像素坐标
      let fx = (wx / TS) * GS;
      let fy = (wy / TS) * GS;
      if (fx < 0) fx = 0;
      if (fy < 0) fy = 0;
      if (fx > GW - 1.001) fx = GW - 1.001;
      if (fy > GH - 1.001) fy = GH - 1.001;
      const ix = fx | 0;
      const iy = fy | 0;
      const tx = fx - ix;
      const ty = fy - iy;
      const i = iy * GW + ix;
      const a = hgrid[i];
      const b = hgrid[i + 1];
      const c = hgrid[i + GW];
      const d = hgrid[i + GW + 1];
      return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    };

    const tiles = new Uint8Array(MW * MH);
    const moist = new Float32Array(MW * MH);
    for (let y = 0; y < MH; y += 1) {
      for (let x = 0; x < MW; x += 1) {
        const h = heightAt(x + 0.5, y + 0.5);
        const m = moistAt(x + 0.5, y + 0.5);
        moist[y * MW + x] = m;
        const rd = Math.hypot(x + 0.5 - ruin.x, y + 0.5 - ruin.y);
        let t;
        if (h < -0.14) t = T.DEEP;
        else if (h < 0) t = T.SHALLOW;
        else if (h < 0.06) t = T.SAND;
        else if (h > PEAK_H) t = T.PEAK;
        else if (h > 0.7) t = T.SNOW;
        else if (h > 0.58) t = T.ROCK;
        else if (rd < ruin.r) t = T.RUIN;
        else if (m > 0.6) t = T.FOREST;
        else t = T.GRASS;
        tiles[y * MW + x] = t;
      }
    }
    // 废墟：一圈残墙（四个缺口）+ 内圈石柱
    for (let y = 0; y < MH; y += 1) {
      for (let x = 0; x < MW; x += 1) {
        if (tiles[y * MW + x] !== T.RUIN) continue;
        const dx = x + 0.5 - ruin.x;
        const dy = y + 0.5 - ruin.y;
        const rd = Math.hypot(dx, dy);
        const ang = Math.atan2(dy, dx);
        const gate = Math.min(...[0, Math.PI / 2, Math.PI, -Math.PI / 2, -Math.PI].map((g) => Math.abs(ang - g)));
        if (rd > 5.6 && rd < 6.6 && gate > 0.32) tiles[y * MW + x] = T.WALL;
        if (rd > 2.8 && rd < 3.6 && Math.abs(Math.sin(ang * 4)) > 0.92) tiles[y * MW + x] = T.WALL;
      }
    }

    const tileAt = (tx, ty) => (tx < 0 || ty < 0 || tx >= MW || ty >= MH ? T.DEEP : tiles[ty * MW + tx]);
    const walkableAt = (wx, wy) => {
      const t = tileAt(Math.floor(wx / TS), Math.floor(wy / TS));
      if (t === T.WALL) return false;
      const h = sampleH(wx, wy);
      return h >= 0 && h <= PEAK_H;
    };
    const tileWalk = (tx, ty) => {
      const t = tileAt(tx, ty);
      return WALKABLE[t] && walkableAt(tx * TS + TS / 2, ty * TS + TS / 2);
    };

    // 起点：南岸沙滩
    let start = null;
    let best = Infinity;
    for (let y = 0; y < MH; y += 1) {
      for (let x = 0; x < MW; x += 1) {
        if (tileAt(x, y) !== T.SAND || !tileWalk(x, y)) continue;
        if (!tileWalk(x, y + 1) || !tileWalk(x, y - 1) || !tileWalk(x - 1, y) || !tileWalk(x + 1, y)) continue;
        const d = Math.hypot(x - MW * 0.5, (y - MH * 0.97) * 1.4);
        if (d < best) { best = d; start = { x, y }; }
      }
    }
    // 连通域
    const reach = new Uint8Array(MW * MH);
    const queue = [start.y * MW + start.x];
    reach[queue[0]] = 1;
    for (let qi = 0; qi < queue.length; qi += 1) {
      const i = queue[qi];
      const x = i % MW;
      const y = (i / MW) | 0;
      const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (let k = 0; k < 4; k += 1) {
        const nx = x + nb[k][0];
        const ny = y + nb[k][1];
        if (nx < 0 || ny < 0 || nx >= MW || ny >= MH) continue;
        const ni = ny * MW + nx;
        if (reach[ni] || !tileWalk(nx, ny)) continue;
        reach[ni] = 1;
        queue.push(ni);
      }
    }
    const roomy = (x, y) => {
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (!reach[(y + dy) * MW + x + dx]) return false;
      return true;
    };
    const pick = (types, score) => {
      let res = null;
      let bestScore = -Infinity;
      for (let y = 2; y < MH - 2; y += 1) {
        for (let x = 2; x < MW - 2; x += 1) {
          if (!types.includes(tileAt(x, y)) || !roomy(x, y)) continue;
          const s = score(x, y);
          if (s > bestScore) { bestScore = s; res = { x, y }; }
        }
      }
      return res;
    };
    const near = (tx, ty) => (x, y) => -Math.hypot(x - tx, y - ty);
    const shrineTiles = [
      pick([T.GRASS], near(MW * 0.47, MH * 0.66)),
      pick([T.FOREST], near(MW * 0.2, MH * 0.45)),
      pick([T.SAND], (x, y) => -Math.hypot(x - MW * 0.08, y - MH * 0.62)),
      pick([T.RUIN], near(ruin.x - 0.5, ruin.y - 0.5)),
      pick([T.SNOW], (x, y) => heightAt(x + 0.5, y + 0.5) - Math.abs(x - mountain.x) * 0.004),
    ];
    // 兜底：若某类地貌不可达，退到任意可达草地
    shrineTiles.forEach((tile, i) => {
      if (!tile) shrineTiles[i] = pick([T.GRASS, T.SAND, T.ROCK], near(MW * (0.2 + i * 0.15), MH * 0.5));
    });

    const taken = (x, y, list, dist) => list.some((p) => Math.hypot(p.x - x, p.y - y) < dist);
    const reachable = [];
    for (let i = 0; i < MW * MH; i += 1) if (reach[i]) reachable.push(i);
    const splats = [];
    let minD = 5.2;
    let guard = 0;
    while (splats.length < SPLAT_COUNT && guard < 40000) {
      guard += 1;
      if (guard % 6000 === 0) minD *= 0.85;
      const i = reachable[Math.floor(rnd() * reachable.length)];
      const x = i % MW;
      const y = (i / MW) | 0;
      if (Math.hypot(x - start.x, y - start.y) < 3) continue;
      if (taken(x, y, splats, minD) || taken(x, y, shrineTiles, 2.5)) continue;
      splats.push({ x, y, hue: Math.floor(rnd() * 3), rot: rnd() * Math.PI });
    }
    const stones = [];
    const stoneTargets = [[0.5, 0.86], [0.33, 0.66], [0.22, 0.36], [0.16, 0.78], [0.72, 0.4], [0.52, 0.26]];
    stoneTargets.forEach((t, k) => {
      let res = null;
      let bd = Infinity;
      for (let n = 0; n < reachable.length; n += 7) {
        const i = reachable[n];
        const x = i % MW;
        const y = (i / MW) | 0;
        const d = Math.hypot(x - MW * t[0], y - MH * t[1]);
        if (d < bd && !taken(x, y, shrineTiles, 3) && !taken(x, y, splats, 1) && !taken(x, y, stones, 6)) { bd = d; res = { x, y }; }
      }
      if (res) stones.push({ x: res.x, y: res.y, text: STONES[k] });
    });

    // 光照网格：西北来光，按高度梯度预先算好，渲染时插值
    const sgrid = new Float32Array(GW * GH);
    for (let gy = 0; gy < GH; gy += 1) {
      for (let gx = 0; gx < GW; gx += 1) {
        const l = hgrid[gy * GW + Math.max(0, gx - 1)];
        const r = hgrid[gy * GW + Math.min(GW - 1, gx + 1)];
        const u = hgrid[Math.max(0, gy - 1) * GW + gx];
        const d = hgrid[Math.min(GH - 1, gy + 1) * GW + gx];
        sgrid[gy * GW + gx] = 1 - ((r - l) + (d - u)) * 4.5;
      }
    }
    const sampleGrid = (grid, wx, wy) => {
      let fx = (wx / TS) * GS;
      let fy = (wy / TS) * GS;
      if (fx > GW - 1.001) fx = GW - 1.001;
      if (fy > GH - 1.001) fy = GH - 1.001;
      const ix = fx | 0;
      const iy = fy | 0;
      const tx = fx - ix;
      const ty = fy - iy;
      const i = iy * GW + ix;
      const a = grid[i];
      const b = grid[i + 1];
      const c = grid[i + GW];
      const d = grid[i + GW + 1];
      return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    };

    return { tiles, moist, hgrid, sgrid, sampleGrid, GW, GH, GS, sampleH, tileAt, walkableAt, start, reach, shrineTiles, splats, stones, ruin, mountain };
  }

  if (typeof document === "undefined") {
    if (typeof module === "object" && module.exports) module.exports = { generateWorld, MW, MH, TS, T, SHRINES };
    return;
  }

  // ---------------------------------------------------------------
  // DOM
  // ---------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const canvas = $("world");
  const ctx = canvas.getContext("2d");
  const mini = $("minimap");
  const mctx = mini.getContext("2d");
  const ui = {
    light: $("lightCount"), explore: $("exploreCount"), pips: $("shrinePips"), objective: $("objective"), compass: $("compass"),
    interact: $("interactButton"), joystick: $("joystick"), toasts: $("toasts"), menu: $("menuButton"),
    modal: $("modal"), modalKicker: $("modalKicker"), modalTitle: $("modalTitle"), modalBody: $("modalBody"), modalActions: $("modalActions"), modalClose: $("modalClose"),
  };
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  const world = generateWorld();
  const WORLD_W = MW * TS;
  const WORLD_H = MH * TS;

  // ---------------------------------------------------------------
  // 存档
  // ---------------------------------------------------------------
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const packBits = (arr) => {
    let out = "";
    for (let i = 0; i < arr.length; i += 6) {
      let v = 0;
      for (let k = 0; k < 6; k += 1) if (arr[i + k]) v |= 1 << k;
      out += B64[v];
    }
    return out;
  };
  const unpackBits = (str, len) => {
    const arr = new Uint8Array(len);
    for (let c = 0; c < str.length; c += 1) {
      const v = B64.indexOf(str[c]);
      if (v < 0) continue;
      for (let k = 0; k < 6; k += 1) if (v & (1 << k) && c * 6 + k < len) arr[c * 6 + k] = 1;
    }
    return arr;
  };

  const state = {
    x: (world.start.x + 0.5) * TS,
    y: (world.start.y + 0.5) * TS,
    light: 0,
    spent: 0,
    collected: new Uint8Array(world.splats.length),
    rebuilt: [false, false, false, false, false],
    explored: new Uint8Array(MW * MH),
    readStones: 0,
    intro: false,
    ended: false,
    playTime: 0,
  };
  let saveDirty = false;

  function loadSave() {
    try {
      const raw = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
      if (!raw || raw.v !== 1) return;
      if (Number.isFinite(raw.x) && Number.isFinite(raw.y) && world.walkableAt(raw.x, raw.y)) { state.x = raw.x; state.y = raw.y; }
      state.light = Math.max(0, raw.light | 0);
      state.spent = Math.max(0, raw.spent | 0);
      state.collected = unpackBits(raw.c || "", world.splats.length);
      state.explored = unpackBits(raw.e || "", MW * MH);
      if (Array.isArray(raw.r)) state.rebuilt = SHRINES.map((_, i) => Boolean(raw.r[i]));
      state.readStones = raw.s | 0;
      state.intro = Boolean(raw.i);
      state.ended = Boolean(raw.end);
      state.playTime = +raw.t || 0;
    } catch (_error) { /* 存档损坏就重新开始 */ }
  }

  function save() {
    saveDirty = false;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        v: 1, x: Math.round(state.x), y: Math.round(state.y), light: state.light, spent: state.spent,
        c: packBits(state.collected), e: packBits(state.explored), r: state.rebuilt.map(Number),
        s: state.readStones, i: state.intro ? 1 : 0, end: state.ended ? 1 : 0, t: Math.round(state.playTime),
      }));
    } catch (_error) { /* 隐私模式等：静默 */ }
  }

  const progress = () => state.rebuilt.filter(Boolean).length;
  const nextShrine = () => state.rebuilt.findIndex((v) => !v);

  // ---------------------------------------------------------------
  // 地形预渲染：每像素高度插值 + 山体光照，一次性画进离屏画布
  // ---------------------------------------------------------------
  const mapCanvas = document.createElement("canvas");
  mapCanvas.width = WORLD_W;
  mapCanvas.height = WORLD_H;
  const fogCanvas = document.createElement("canvas");
  const FOG_S = 4; // 每格 4 个雾像素
  fogCanvas.width = MW * FOG_S;
  fogCanvas.height = MH * FOG_S;
  const fctx = fogCanvas.getContext("2d");
  const miniBase = document.createElement("canvas");
  miniBase.width = MW;
  miniBase.height = MH;

  function renderTerrain() {
    const m = mapCanvas.getContext("2d");
    const img = m.createImageData(WORLD_W, WORLD_H);
    const data = img.data;
    const { tiles, moist } = world;
    const hash = (x, y) => {
      let n = (x * 374761393 + y * 668265263) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) & 255) / 255;
    };
    // 复用一个 3 元素缓冲，避免每像素分配数组
    const c = [0, 0, 0];
    const set = (a) => { c[0] = a[0]; c[1] = a[1]; c[2] = a[2]; };
    const mix = (a, b, t) => { c[0] = a[0] + (b[0] - a[0]) * t; c[1] = a[1] + (b[1] - a[1]) * t; c[2] = a[2] + (b[2] - a[2]) * t; };
    const mixTo = (b, t) => { c[0] += (b[0] - c[0]) * t; c[1] += (b[1] - c[1]) * t; c[2] += (b[2] - c[2]) * t; };
    const C = {
      deep: [24, 50, 104], shallow: [70, 170, 196], foam: [226, 248, 250], sand: [234, 214, 160], sandWet: [204, 184, 132],
      grassA: [134, 190, 96], grassB: [86, 154, 82], forest: [52, 112, 70], rock: [140, 132, 128], snow: [238, 243, 255], peak: [108, 104, 128],
      ruin: [168, 158, 144], ruinB: [150, 140, 128], wall: [112, 104, 98],
    };
    const { sgrid, hgrid, GW, GH } = world;
    const k = world.GS / TS;
    // 每列的网格下标/权重只算一次
    const colI = new Int32Array(WORLD_W);
    const colT = new Float32Array(WORLD_W);
    for (let x = 0; x < WORLD_W; x += 1) {
      const fx = Math.min((x + 0.5) * k, GW - 1.001);
      colI[x] = fx | 0;
      colT[x] = fx - (fx | 0);
    }
    // 废墟石板：不规则圆边 + 随机缺砖露出草地
    const ruinC = world.ruin;
    const ruinFloor = (x, y) => {
      const dx = x / TS - ruinC.x;
      const dy = y / TS - ruinC.y;
      const a = Math.atan2(dy, dx);
      const edge = ruinC.r - 0.6 + Math.sin(a * 5) * 0.5 + Math.sin(a * 11 + 1) * 0.3;
      if (dx * dx + dy * dy > edge * edge) return false;
      return hash(x >> 3, (y >> 3) + 999) > 0.16;
    };
    const SIN = new Float32Array(1024);
    for (let i = 0; i < 1024; i += 1) SIN[i] = Math.sin((i / 1024) * TAU);
    const SIN_K = 1024 / TAU;
    let o = 0;
    for (let y = 0; y < WORLD_H; y += 1) {
      const ty = (y / TS) | 0;
      const fy = Math.min((y + 0.5) * k, GH - 1.001);
      const row = (fy | 0) * GW;
      const wy = fy - (fy | 0);
      const rowPhase = y * 0.05 + Math.sin(y * 0.03) * 3 + 100;
      for (let x = 0; x < WORLD_W; x += 1) {
        const tx = (x / TS) | 0;
        const ti = ty * MW + tx;
        const gi = row + colI[x];
        const wx = colT[x];
        const h00 = hgrid[gi];
        const h10 = hgrid[gi + 1];
        const h0 = h00 + (h10 - h00) * wx;
        const h1 = hgrid[gi + GW] + (hgrid[gi + GW + 1] - hgrid[gi + GW]) * wx;
        const h = h0 + (h1 - h0) * wy;
        const t = tiles[ti];
        const n = hash(x, y);
        let shade;
        if (h < 0) {
          const depth = -h / 0.32;
          mix(C.shallow, C.deep, depth >= 1 ? 1 : Math.pow(depth, 0.7));
          if (h > -0.022) mixTo(C.foam, (1 + h / 0.022) * 0.7);
          const wave = SIN[((x * 0.09 + rowPhase) * SIN_K) & 1023];
          shade = 1 + (wave > 0.93 ? 0.08 : 0) + (n - 0.5) * 0.03;
        } else {
          if (h < 0.06 && t !== T.RUIN) mix(C.sandWet, C.sand, h >= 0.03 ? 1 : h / 0.03);
          else if (t === T.WALL || ((t === T.RUIN || t === T.GRASS || t === T.FOREST) && ruinFloor(x, y))) {
            if ((x & 7) === 0 || (y & 7) === 0) set(C.wall);
            else set((((x >> 3) + (y >> 3)) & 1) ? C.ruin : C.ruinB);
          } else if (h > PEAK_H) set(C.peak);
          else if (h > 0.7) mix(C.rock, C.snow, clamp((h - 0.7) / 0.04, 0, 1));
          else if (h > 0.58) mix(C.grassB, C.rock, clamp((h - 0.58) / 0.05, 0, 1));
          else {
            const mx = clamp((x + 0.5) / TS - 0.5, 0, MW - 1.001);
            const ix = mx | 0;
            const fxm = mx - ix;
            const my = clamp((y + 0.5) / TS - 0.5, 0, MH - 1.001);
            const iy = my | 0;
            const fym = my - iy;
            const mi = iy * MW + ix;
            const m0 = moist[mi] + (moist[mi + 1] - moist[mi]) * fxm;
            const m1 = moist[mi + MW] + (moist[mi + MW + 1] - moist[mi + MW]) * fxm;
            const mv = m0 + (m1 - m0) * fym;
            if (mv > 0.6 && t !== T.RUIN) set(C.forest);
            else if (mv > 0.57) mix(C.grassB, C.forest, Math.min(1, (mv - 0.57) / 0.03));
            else mix(C.grassA, C.grassB, clamp((mv - 0.3) / 0.3, 0, 1));
          }
          // 西北来光的山体阴影（预计算网格插值）
          const s00 = sgrid[gi];
          const s0 = s00 + (sgrid[gi + 1] - s00) * wx;
          const s1 = sgrid[gi + GW] + (sgrid[gi + GW + 1] - sgrid[gi + GW]) * wx;
          shade = clamp(s0 + (s1 - s0) * wy + (n - 0.5) * 0.07, 0.62, 1.3);
        }
        data[o] = c[0] * shade;
        data[o + 1] = c[1] * shade;
        data[o + 2] = c[2] * shade;
        data[o + 3] = 255;
        o += 4;
      }
    }
    m.putImageData(img, 0, 0);

    // 装饰：树、花、石、残墙
    const rnd = mulberry32(SEED + 31);
    for (let ty = 0; ty < MH; ty += 1) {
      for (let tx = 0; tx < MW; tx += 1) {
        const t = tiles[ty * MW + tx];
        const bx = tx * TS;
        const by = ty * TS;
        if (t === T.FOREST) {
          const count = rnd() < 0.7 ? 2 : 1;
          for (let k = 0; k < count; k += 1) {
            const x = bx + 3 + rnd() * 10;
            const y = by + 3 + rnd() * 10;
            const r = 4 + rnd() * 3.5;
            m.fillStyle = "rgba(10,30,20,0.35)";
            m.beginPath(); m.ellipse(x + 2.5, y + 3, r, r * 0.8, 0, 0, TAU); m.fill();
            m.fillStyle = rnd() < 0.5 ? "#2f6b45" : "#3a7a4c";
            m.beginPath(); m.arc(x, y, r, 0, TAU); m.fill();
            m.fillStyle = "rgba(170,230,150,0.35)";
            m.beginPath(); m.arc(x - r * 0.3, y - r * 0.35, r * 0.45, 0, TAU); m.fill();
          }
        } else if (t === T.GRASS) {
          const v = rnd();
          if (v < 0.06) {
            m.fillStyle = ["#ffd6e8", "#fff3b0", "#ffffff", "#c8b8ff"][Math.floor(rnd() * 4)];
            for (let k = 0; k < 3; k += 1) m.fillRect(bx + rnd() * 14, by + rnd() * 14, 1.5, 1.5);
          } else if (v < 0.16) {
            m.strokeStyle = "rgba(40,90,40,0.5)";
            m.lineWidth = 1;
            const x = bx + 4 + rnd() * 8;
            const y = by + 6 + rnd() * 8;
            m.beginPath(); m.moveTo(x - 2, y); m.lineTo(x - 3, y - 4); m.moveTo(x, y); m.lineTo(x, y - 5); m.moveTo(x + 2, y); m.lineTo(x + 3, y - 4); m.stroke();
          } else if (v < 0.18) {
            // 孤树
            const x = bx + 8;
            const y = by + 8;
            m.fillStyle = "rgba(10,30,20,0.3)";
            m.beginPath(); m.ellipse(x + 3, y + 3, 6, 4.5, 0, 0, TAU); m.fill();
            m.fillStyle = "#4b8c4f";
            m.beginPath(); m.arc(x, y, 6, 0, TAU); m.fill();
            m.fillStyle = "rgba(200,240,160,0.35)";
            m.beginPath(); m.arc(x - 2, y - 2, 2.6, 0, TAU); m.fill();
          }
        } else if (t === T.ROCK || t === T.SNOW) {
          if (rnd() < 0.08) {
            const x = bx + 4 + rnd() * 8;
            const y = by + 4 + rnd() * 8;
            m.fillStyle = "rgba(40,40,60,0.35)";
            m.beginPath(); m.ellipse(x + 1.5, y + 1.5, 3.5, 2.5, 0, 0, TAU); m.fill();
            m.fillStyle = t === T.SNOW ? "#9aa0b8" : "#77716e";
            m.beginPath(); m.ellipse(x, y, 3.5, 2.6, 0, 0, TAU); m.fill();
          } else if (t === T.ROCK && rnd() < 0.1) {
            // 针叶树
            const x = bx + 8;
            const y = by + 10;
            m.fillStyle = "#2d5a48";
            m.beginPath(); m.moveTo(x, y - 9); m.lineTo(x + 4.5, y + 2); m.lineTo(x - 4.5, y + 2); m.closePath(); m.fill();
          }
        } else if (t === T.WALL) {
          m.fillStyle = "rgba(30,24,30,0.35)";
          m.fillRect(bx + 3, by + 4, TS, TS);
          m.fillStyle = "#8c8378";
          m.fillRect(bx, by, TS, TS - 2);
          m.fillStyle = "#b5ab9c";
          m.fillRect(bx, by, TS, 3);
          m.strokeStyle = "rgba(60,50,46,0.5)";
          m.strokeRect(bx + 0.5, by + 0.5, TS - 1, TS - 3);
        } else if (t === T.SAND && rnd() < 0.03) {
          m.fillStyle = "#fff6e6";
          m.fillRect(bx + rnd() * 14, by + rnd() * 14, 2, 1.5);
        }
      }
    }
    const mm = miniBase.getContext("2d");
    mm.imageSmoothingEnabled = true;
    mm.drawImage(mapCanvas, 0, 0, MW, MH);
  }

  // 雾：深色 + 稀疏光点（像稀疏点云），走过的地方擦掉
  function initFog() {
    fctx.globalCompositeOperation = "source-over";
    fctx.fillStyle = "#0a0c1e";
    fctx.fillRect(0, 0, fogCanvas.width, fogCanvas.height);
    const rnd = mulberry32(SEED + 5);
    for (let i = 0; i < 2600; i += 1) {
      const x = rnd() * fogCanvas.width;
      const y = rnd() * fogCanvas.height;
      const h = world.sampleH((x / FOG_S) * TS, (y / FOG_S) * TS);
      if (h < -0.03) continue;
      fctx.fillStyle = `rgba(${150 + rnd() * 80 | 0},${170 + rnd() * 60 | 0},255,${0.18 + rnd() * 0.3})`;
      fctx.fillRect(x, y, 1, 1);
    }
    fctx.globalCompositeOperation = "destination-out";
    fctx.fillStyle = "#000"; // 必须不透明，否则只会擦掉一部分
    for (let i = 0; i < state.explored.length; i += 1) {
      if (!state.explored[i]) continue;
      fctx.fillRect((i % MW) * FOG_S - 1, ((i / MW) | 0) * FOG_S - 1, FOG_S + 2, FOG_S + 2);
    }
  }

  let exploredCount = 0;
  let landCount = 0;
  for (let i = 0; i < MW * MH; i += 1) if (world.reach[i]) landCount += 1;
  function recountExplored() {
    exploredCount = 0;
    for (let i = 0; i < MW * MH; i += 1) if (state.explored[i] && world.reach[i]) exploredCount += 1;
  }

  let lastRevealTile = -1;
  function reveal() {
    const tx = Math.floor(state.x / TS);
    const ty = Math.floor(state.y / TS);
    const key = ty * MW + tx;
    if (key === lastRevealTile) return;
    lastRevealTile = key;
    const R = 6;
    let changed = false;
    for (let dy = -R; dy <= R; dy += 1) {
      for (let dx = -R; dx <= R; dx += 1) {
        const x = tx + dx;
        const y = ty + dy;
        if (x < 0 || y < 0 || x >= MW || y >= MH || dx * dx + dy * dy > R * R) continue;
        const i = y * MW + x;
        if (!state.explored[i]) {
          state.explored[i] = 1;
          if (world.reach[i]) exploredCount += 1;
          changed = true;
        }
      }
    }
    if (!changed) return;
    const cx = (state.x / TS) * FOG_S;
    const cy = (state.y / TS) * FOG_S;
    const g = fctx.createRadialGradient(cx, cy, 0, cx, cy, (R + 1.5) * FOG_S);
    g.addColorStop(0, "rgba(0,0,0,1)");
    g.addColorStop(0.72, "rgba(0,0,0,1)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    fctx.globalCompositeOperation = "destination-out";
    fctx.fillStyle = g;
    fctx.fillRect(cx - (R + 2) * FOG_S, cy - (R + 2) * FOG_S, (R + 2) * FOG_S * 2, (R + 2) * FOG_S * 2);
    saveDirty = true;
    miniDirty = true;
  }

  // ---------------------------------------------------------------
  // 精灵（预渲染）
  // ---------------------------------------------------------------
  const SPLAT_COLORS = [[255, 222, 150], [150, 220, 255], [255, 170, 210]];
  const splatSprites = SPLAT_COLORS.map((c) => {
    const s = document.createElement("canvas");
    s.width = 64;
    s.height = 64;
    const g = s.getContext("2d");
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.18, `rgba(${c[0]},${c[1]},${c[2]},0.95)`);
    grad.addColorStop(0.5, `rgba(${c[0]},${c[1]},${c[2]},0.35)`);
    grad.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return s;
  });
  const glowSprite = (() => {
    const s = document.createElement("canvas");
    s.width = 128;
    s.height = 128;
    const g = s.getContext("2d");
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, "rgba(255,240,200,0.9)");
    grad.addColorStop(0.3, "rgba(255,220,160,0.35)");
    grad.addColorStop(1, "rgba(255,220,160,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return s;
  })();
  const beamSprites = SHRINES.map((shrine) => {
    const s = document.createElement("canvas");
    s.width = 32;
    s.height = 256;
    const g = s.getContext("2d");
    const grad = g.createLinearGradient(0, 256, 0, 0);
    grad.addColorStop(0, shrine.color);
    grad.addColorStop(1, "rgba(255,255,255,0)");
    const side = g.createLinearGradient(0, 0, 32, 0);
    side.addColorStop(0, "rgba(0,0,0,1)");
    side.addColorStop(0.5, "rgba(0,0,0,0)");
    side.addColorStop(1, "rgba(0,0,0,1)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 256);
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = side;
    g.fillRect(0, 0, 32, 256);
    return s;
  });

  // ---------------------------------------------------------------
  // 视口
  // ---------------------------------------------------------------
  let VW = 0;
  let VH = 0;
  let DPR = 1;
  let zoom = 2;
  let camX = 0;
  let camY = 0;
  let miniDirty = true;
  let miniBig = false;

  function resize() {
    VW = window.innerWidth;
    VH = window.innerHeight;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(VW * DPR);
    canvas.height = Math.round(VH * DPR);
    canvas.style.width = `${VW}px`;
    canvas.style.height = `${VH}px`;
    zoom = clamp(Math.min(VW, VH) / (TS * 17), 1.6, 3.2);
    miniDirty = true;
  }

  // ---------------------------------------------------------------
  // 输入
  // ---------------------------------------------------------------
  const keys = new Set();
  const joy = { active: false, id: -1, ox: 0, oy: 0, dx: 0, dy: 0 };
  const KEYMAP = { arrowup: "u", w: "u", arrowdown: "d", s: "d", arrowleft: "l", a: "l", arrowright: "r", d: "r" };

  window.addEventListener("keydown", (event) => {
    const k = String(event.key || "").toLowerCase();
    if (!ui.modal.hidden) {
      if (k === "escape") closeModal();
      return;
    }
    if (KEYMAP[k]) { keys.add(KEYMAP[k]); event.preventDefault(); }
    if (k === "e" || k === " " || k === "enter") { event.preventDefault(); interact(); }
    if (k === "m") toggleMinimap();
  });
  window.addEventListener("keyup", (event) => {
    const k = String(event.key || "").toLowerCase();
    if (KEYMAP[k]) keys.delete(KEYMAP[k]);
  });
  window.addEventListener("blur", () => keys.clear());

  canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse") {
      // 鼠标：按住即朝指针方向走
      joy.active = true;
      joy.id = event.pointerId;
      joy.mouse = true;
      updateMouseJoy(event);
      try { canvas.setPointerCapture(event.pointerId); } catch (_error) { /* ignore */ }
      return;
    }
    joy.active = true;
    joy.mouse = false;
    joy.id = event.pointerId;
    joy.ox = event.clientX;
    joy.oy = event.clientY;
    joy.dx = 0;
    joy.dy = 0;
    ui.joystick.hidden = false;
    ui.joystick.style.left = `${joy.ox}px`;
    ui.joystick.style.top = `${joy.oy}px`;
    ui.joystick.firstElementChild.style.transform = "translate(-50%, -50%)";
    try { canvas.setPointerCapture(event.pointerId); } catch (_error) { /* ignore */ }
  });
  function updateMouseJoy(event) {
    const px = (state.x - camX) * zoom;
    const py = (state.y - camY) * zoom;
    const dx = event.clientX - px;
    const dy = event.clientY - py;
    const len = Math.hypot(dx, dy);
    joy.dx = len > 12 ? dx / len : 0;
    joy.dy = len > 12 ? dy / len : 0;
  }
  canvas.addEventListener("pointermove", (event) => {
    if (!joy.active || event.pointerId !== joy.id) return;
    if (joy.mouse) { updateMouseJoy(event); return; }
    let dx = event.clientX - joy.ox;
    let dy = event.clientY - joy.oy;
    const len = Math.hypot(dx, dy);
    const max = 46;
    if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
    joy.dx = len > 6 ? dx / max : 0;
    joy.dy = len > 6 ? dy / max : 0;
    ui.joystick.firstElementChild.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  });
  const endJoy = (event) => {
    if (event.pointerId !== joy.id) return;
    joy.active = false;
    joy.dx = 0;
    joy.dy = 0;
    ui.joystick.hidden = true;
  };
  canvas.addEventListener("pointerup", endJoy);
  canvas.addEventListener("pointercancel", endJoy);
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  ui.interact.addEventListener("click", () => interact());
  mini.addEventListener("click", () => toggleMinimap());
  ui.menu.addEventListener("click", () => openMenu());
  ui.modalClose.addEventListener("click", () => closeModal());
  ui.modal.addEventListener("click", (event) => { if (event.target === ui.modal) closeModal(); });

  function toggleMinimap() {
    miniBig = !miniBig;
    mini.classList.toggle("is-big", miniBig);
    const size = miniBig ? 4 : 1;
    mini.width = MW * size;
    mini.height = MH * size;
    miniDirty = true;
  }

  // ---------------------------------------------------------------
  // 反馈：浮字、粒子、提示
  // ---------------------------------------------------------------
  const floats = [];
  for (let i = 0; i < 12; i += 1) floats.push({ life: 0, x: 0, y: 0, text: "", color: "#fff" });
  let floatSlot = 0;
  function floatText(x, y, text, color) {
    const f = floats[floatSlot];
    floatSlot = (floatSlot + 1) % floats.length;
    f.life = 1;
    f.x = x;
    f.y = y;
    f.text = text;
    f.color = color || "#ffe7a8";
  }
  const sparks = [];
  for (let i = 0; i < 90; i += 1) sparks.push({ life: 0, x: 0, y: 0, vx: 0, vy: 0, c: 0 });
  let sparkSlot = 0;
  function burst(x, y, n, hue, speed) {
    for (let i = 0; i < n; i += 1) {
      const s = sparks[sparkSlot];
      sparkSlot = (sparkSlot + 1) % sparks.length;
      const a = Math.random() * TAU;
      const v = (speed || 40) * (0.4 + Math.random());
      s.life = 0.8 + Math.random() * 0.6;
      s.x = x;
      s.y = y;
      s.vx = Math.cos(a) * v;
      s.vy = Math.sin(a) * v - 20;
      s.c = hue == null ? Math.floor(Math.random() * 3) : hue;
    }
  }
  function toast(text, tone) {
    const node = el("div", `toast${tone ? ` toast--${tone}` : ""}`, text);
    ui.toasts.appendChild(node);
    while (ui.toasts.children.length > 3) ui.toasts.firstElementChild.remove();
    setTimeout(() => node.classList.add("is-out"), 3200);
    setTimeout(() => node.remove(), 3800);
  }

  // ---------------------------------------------------------------
  // HUD
  // ---------------------------------------------------------------
  const pipNodes = SHRINES.map((shrine) => {
    const li = el("li", "pip");
    li.style.setProperty("--pip", shrine.color);
    li.title = `${shrine.code} · ${shrine.name}`;
    li.appendChild(el("span", "", shrine.code));
    ui.pips.appendChild(li);
    return li;
  });
  const shrinePos = world.shrineTiles.map((t) => ({ x: (t.x + 0.5) * TS, y: (t.y + 0.5) * TS }));
  const stonePos = world.stones.map((s) => ({ x: (s.x + 0.5) * TS, y: (s.y + 0.5) * TS, text: s.text }));

  function compassDir(dx, dy) {
    const a = Math.atan2(dy, dx);
    const names = ["东", "东南", "南", "西南", "西", "西北", "北", "东北"];
    return names[(Math.round(a / (Math.PI / 4)) + 8) % 8];
  }

  function updateHud() {
    ui.light.textContent = String(state.light);
    ui.explore.textContent = `${Math.min(100, Math.round((exploredCount / Math.max(1, landCount)) * 100))}%`;
    const next = nextShrine();
    pipNodes.forEach((node, i) => {
      node.classList.toggle("is-lit", state.rebuilt[i]);
      node.classList.toggle("is-next", i === next);
    });
    if (state.ended || next < 0) {
      ui.objective.textContent = "岛已经亮起来了。随意漫游吧，旅人。";
      ui.compass.style.opacity = "0";
      return;
    }
    const shrine = SHRINES[next];
    const p = shrinePos[next];
    const dx = p.x - state.x;
    const dy = p.y - state.y;
    const dist = Math.hypot(dx, dy) / TS;
    const need = Math.max(0, shrine.cost - state.light);
    const where = dist < 3 ? "就在附近" : `往${compassDir(dx, dy)}约 ${Math.round(dist)} 步`;
    ui.objective.textContent = need > 0
      ? `再收集 ${need} 束光，然后去${shrine.biome}的「${shrine.code} · ${shrine.name}」（${where}）`
      : `光已足够。去${shrine.biome}重建「${shrine.code} · ${shrine.name}」（${where}）`;
    ui.compass.style.opacity = dist < 3 ? "0.35" : "1";
    ui.compass.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
  }

  // ---------------------------------------------------------------
  // 交互
  // ---------------------------------------------------------------
  let nearby = null;
  function findNearby() {
    let res = null;
    let best = 30;
    shrinePos.forEach((p, i) => {
      const d = Math.hypot(p.x - state.x, p.y - state.y);
      if (d < best) { best = d; res = { kind: "shrine", index: i }; }
    });
    stonePos.forEach((p, i) => {
      const d = Math.hypot(p.x - state.x, p.y - state.y);
      if (d < Math.min(best, 22)) { best = d; res = { kind: "stone", index: i }; }
    });
    return res;
  }

  function interact() {
    if (!ui.modal.hidden || !nearby) return;
    if (nearby.kind === "stone") {
      const stone = stonePos[nearby.index];
      if (!(state.readStones & (1 << nearby.index))) {
        state.readStones |= 1 << nearby.index;
        state.light += 1;
        floatText(stone.x, stone.y - 14, "+1 光", "#ffe7a8");
        saveDirty = true;
      }
      openModal({
        kicker: `旅人碑 · ${["一", "二", "三", "四", "五", "六"][nearby.index]}`,
        title: "碑上刻着一行字",
        body: textBlock(stone.text),
        actions: [{ label: "继续上路", primary: true, onClick: closeModal }],
      });
      return;
    }
    openShrine(nearby.index);
  }

  function textBlock(text, cls) {
    const p = el("p", cls || "modal-text", text);
    return p;
  }

  function openShrine(i) {
    const shrine = SHRINES[i];
    const body = el("div", "shrine-card");
    const meta = el("dl", "shrine-meta");
    [["关键词", shrine.keys], ["类型", shrine.kind], ["地貌", shrine.biome], ["需要", `${shrine.cost} 束光`]].forEach(([k, v]) => {
      meta.appendChild(el("dt", "", k));
      meta.appendChild(el("dd", "", v));
    });
    body.appendChild(meta);
    body.appendChild(textBlock(shrine.lore));
    const kicker = `圣所 ${i + 1} / 5 · ${shrine.code}`;
    if (state.rebuilt[i]) {
      body.appendChild(textBlock("这座圣所已经重建。柱石间的光很安静。", "modal-note is-good"));
      openModal({ kicker, title: shrine.name, body, accent: shrine.color, actions: [{ label: "好", primary: true, onClick: closeModal }] });
      return;
    }
    const next = nextShrine();
    if (i !== next) {
      body.appendChild(textBlock(`轮廓还太稀疏，看不清。先去重建「${SHRINES[next].code} · ${SHRINES[next].name}」。`, "modal-note"));
      openModal({ kicker, title: `${shrine.name}（未解锁）`, body, accent: shrine.color, actions: [{ label: "记下了", primary: true, onClick: closeModal }] });
      return;
    }
    if (state.light < shrine.cost) {
      body.appendChild(textBlock(`还差 ${shrine.cost - state.light} 束光。岛上四处都散落着光点，去雾里找找。`, "modal-note"));
      openModal({ kicker, title: shrine.name, body, accent: shrine.color, actions: [{ label: "去收集", primary: true, onClick: closeModal }] });
      return;
    }
    body.appendChild(textBlock(shrine.task, "modal-note is-task"));
    openModal({
      kicker, title: shrine.name, body, accent: shrine.color,
      actions: [
        { label: `献上 ${shrine.cost} 束光，开始重建`, primary: true, onClick: () => startChallenge(i) },
        { label: "再等等", onClick: closeModal },
      ],
    });
  }

  let modalCleanup = null;
  let modalOpen = false;
  function openModal(opts) {
    if (modalCleanup) { modalCleanup(); modalCleanup = null; }
    ui.modalKicker.textContent = opts.kicker || "";
    ui.modalTitle.textContent = opts.title || "";
    ui.modalBody.replaceChildren();
    if (opts.body) ui.modalBody.appendChild(opts.body);
    ui.modalActions.replaceChildren();
    (opts.actions || []).forEach((action) => {
      const button = el("button", action.primary ? "btn btn--primary" : "btn", action.label);
      button.type = "button";
      button.addEventListener("click", action.onClick);
      ui.modalActions.appendChild(button);
    });
    ui.modal.style.setProperty("--accent", opts.accent || "#ffd08a");
    ui.modal.hidden = false;
    modalOpen = true;
    keys.clear();
    joy.active = false;
    joy.dx = 0;
    joy.dy = 0;
    ui.joystick.hidden = true;
    const primary = ui.modalActions.querySelector(".btn--primary");
    if (primary) primary.focus({ preventScroll: true });
  }
  function closeModal() {
    if (modalCleanup) { modalCleanup(); modalCleanup = null; }
    ui.modal.hidden = true;
    modalOpen = false;
    canvas.focus({ preventScroll: true });
  }

  function openMenu() {
    const body = el("div");
    body.appendChild(textBlock(`已重建 ${progress()} / 5 座圣所 · 收集光 ${state.collected.reduce((a, b) => a + b, 0)} / ${world.splats.length} · 游玩 ${Math.round(state.playTime / 60)} 分钟`));
    body.appendChild(textBlock("进度自动保存在本机浏览器（localStorage）。", "modal-note"));
    openModal({
      kicker: "Aletheia Isle", title: "旅途手账", body,
      actions: [
        { label: "继续", primary: true, onClick: closeModal },
        { label: "回 /home", onClick: () => { save(); window.location.href = "/home/"; } },
        {
          label: "从头再来", onClick: () => {
            openModal({
              kicker: "重置", title: "把岛还给雾？", body: textBlock("所有光、圣所与探索记录都会清空。"),
              actions: [
                { label: "确定重置", primary: true, onClick: () => { try { localStorage.removeItem(SAVE_KEY); } catch (_e) { /* ignore */ } window.location.reload(); } },
                { label: "算了", onClick: closeModal },
              ],
            });
          },
        },
      ],
    });
  }

  // ---------------------------------------------------------------
  // 五个挑战
  // ---------------------------------------------------------------
  function startChallenge(i) {
    const shrine = SHRINES[i];
    const host = el("div", "challenge");
    const status = el("p", "challenge-status", "");
    const finish = () => {
      if (modalCleanup) { modalCleanup(); modalCleanup = null; }
      completeShrine(i);
    };
    const builders = [challengeRings, challengeDensify, challengeTiming, challengeSubpixel, challengeReference];
    const cleanup = builders[i](host, status, finish);
    host.appendChild(status);
    openModal({
      kicker: `重建中 · ${shrine.code}`, title: shrine.name, body: host, accent: shrine.color,
      actions: [{ label: "暂时离开", onClick: closeModal }],
    });
    modalCleanup = cleanup || null;
  }

  // 1) MMGS：三枚牵连的视环
  function challengeRings(host, status, finish) {
    const STEPS = 6;
    const rot = [0, 0, 0];
    const press = (k) => { rot[k] = (rot[k] + 1) % STEPS; rot[(k + 1) % 3] = (rot[(k + 1) % 3] + 1) % STEPS; };
    // 从已解状态反向打乱，保证可解
    const rnd = mulberry32(Date.now() & 0xffff);
    for (let n = 0; n < 4; n += 1) press(Math.floor(rnd() * 3));
    if (rot.every((r) => r === 0)) press(0);
    host.appendChild(textBlock("转动一枚视环，会带动顺时针方向的下一枚。三个模型，要一起看向同一个方向。", "challenge-hint"));
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "-110 -110 220 220");
    svg.setAttribute("class", "rings");
    const radii = [92, 66, 40];
    const colors = ["#9fd4ff", "#c9b8ff", "#ffd08a"];
    const groups = radii.map((r, k) => {
      const g = document.createElementNS(NS, "g");
      g.setAttribute("class", "ring");
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute("aria-label", `转动第 ${k + 1} 枚视环`);
      const hit = document.createElementNS(NS, "circle");
      hit.setAttribute("r", String(r));
      hit.setAttribute("class", "ring-hit");
      const circle = document.createElementNS(NS, "circle");
      circle.setAttribute("r", String(r));
      circle.setAttribute("class", "ring-line");
      circle.setAttribute("stroke", colors[k]);
      const mark = document.createElementNS(NS, "path");
      mark.setAttribute("d", `M0 ${-r - 9} L7 ${-r + 4} L-7 ${-r + 4} Z`);
      mark.setAttribute("fill", colors[k]);
      g.append(hit, circle, mark);
      for (let t = 0; t < STEPS; t += 1) {
        const a = (t / STEPS) * Math.PI * 2;
        const tick = document.createElementNS(NS, "circle");
        tick.setAttribute("cx", String(Math.sin(a) * r));
        tick.setAttribute("cy", String(-Math.cos(a) * r));
        tick.setAttribute("r", "2.2");
        tick.setAttribute("fill", colors[k]);
        tick.setAttribute("opacity", "0.45");
        g.appendChild(tick);
      }
      svg.appendChild(g);
      return g;
    });
    const target = document.createElementNS(NS, "path");
    target.setAttribute("d", "M0 -108 V-20");
    target.setAttribute("class", "ring-target");
    svg.insertBefore(target, svg.firstChild);
    host.appendChild(svg);
    let moves = 0;
    let solved = false;
    const render = () => {
      groups.forEach((g, k) => { g.style.transform = `rotate(${(rot[k] / STEPS) * 360}deg)`; });
      status.textContent = solved ? "三道光标重合了。" : `转动次数：${moves}`;
    };
    groups.forEach((g, k) => {
      const act = () => {
        if (solved) return;
        press(k);
        moves += 1;
        if (rot.every((r) => r === 0)) {
          solved = true;
          svg.classList.add("is-solved");
          setTimeout(finish, 900);
        }
        render();
      };
      g.addEventListener("click", act);
      g.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); act(); } });
    });
    render();
    return null;
  }

  // 2) TA-GS：纹理 × 深度梯度 致密化
  function challengeDensify(host, status, finish) {
    const N = 5;
    const rnd = mulberry32((Date.now() >> 3) & 0xffff);
    let cells;
    let targets;
    do {
      cells = [];
      for (let i = 0; i < N * N; i += 1) cells.push({ t: Math.floor(rnd() * 4), g: Math.floor(rnd() * 4), on: false });
      targets = cells.filter((c) => c.t * c.g >= 4).length;
    } while (targets < 5 || targets > 9);
    host.appendChild(textBlock("条纹越密 = 纹理越强（T）；边框越亮 = 深度梯度越陡（∇）。点选 T × ∇ ≥ 4 的格子，再按「致密化」。", "challenge-hint"));
    const grid = el("div", "densify");
    const nodes = cells.map((c) => {
      const b = el("button", "cell");
      b.type = "button";
      b.style.setProperty("--t", String(c.t));
      b.style.setProperty("--g", String(c.g));
      b.dataset.t = String(c.t);
      b.dataset.g = String(c.g);
      b.appendChild(el("span", "cell-label", `T${c.t}·∇${c.g}`));
      b.addEventListener("click", () => { c.on = !c.on; b.classList.toggle("is-on", c.on); b.classList.remove("is-wrong", "is-miss"); });
      grid.appendChild(b);
      return b;
    });
    host.appendChild(grid);
    const go = el("button", "btn btn--primary btn--inline", "致密化");
    go.type = "button";
    let tries = 0;
    go.addEventListener("click", () => {
      tries += 1;
      let wrong = 0;
      let miss = 0;
      cells.forEach((c, i) => {
        const should = c.t * c.g >= 4;
        nodes[i].classList.toggle("is-wrong", c.on && !should);
        nodes[i].classList.toggle("is-miss", !c.on && should);
        if (c.on && !should) wrong += 1;
        if (!c.on && should) miss += 1;
      });
      if (!wrong && !miss) {
        status.textContent = "高斯恰好落在了该落的地方。";
        grid.classList.add("is-solved");
        go.disabled = true;
        setTimeout(finish, 900);
      } else {
        status.textContent = `第 ${tries} 次：${wrong ? `${wrong} 处多余（红）` : ""}${wrong && miss ? "，" : ""}${miss ? `${miss} 处漏掉（虚线）` : ""}。再调整一下。`;
      }
    });
    host.appendChild(go);
    return null;
  }

  // 3) Sparse4DGS：稀疏帧节奏
  function challengeTiming(host, status, finish) {
    host.appendChild(textBlock("光点沿轨道匀速运动，但只在稀疏帧里闪现。在它穿过金色区间时按空格或点击画面。", "challenge-hint"));
    const c = el("canvas", "timing");
    c.width = 260;
    c.height = 260;
    host.appendChild(c);
    const g = c.getContext("2d");
    let angle = Math.random() * TAU;
    let speed = 1.5;
    let hits = 0;
    let misses = 0;
    let target = Math.random() * TAU;
    const width = 0.72;
    let frameT = 0;
    let flash = 0;
    let feedback = 0;
    let feedbackGood = false;
    let raf = 0;
    let last = performance.now();
    let done = false;
    let lockUntil = 0;
    const inTarget = () => {
      let d = Math.abs(((angle - target) % TAU + TAU) % TAU);
      if (d > Math.PI) d = TAU - d;
      return d < width / 2;
    };
    const press = () => {
      if (done || performance.now() < lockUntil) return;
      if (inTarget()) {
        hits += 1;
        feedbackGood = true;
        target = (target + Math.PI * (0.6 + Math.random() * 0.8)) % TAU;
        speed *= 1.12;
      } else {
        misses += 1;
        feedbackGood = false;
        lockUntil = performance.now() + 700; // 失手后短暂失焦，乱按没有用
      }
      feedback = 1;
      status.textContent = `命中 ${hits} / 3 · 失手 ${misses}${feedbackGood ? "" : "（稍等片刻再按）"}`;
      if (hits >= 3) {
        done = true;
        status.textContent = "看不见的帧，被节奏补上了。";
        setTimeout(finish, 900);
      }
    };
    const onKey = (event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); event.stopPropagation(); press(); } };
    c.addEventListener("pointerdown", press);
    window.addEventListener("keydown", onKey, true);
    const draw = (now) => {
      raf = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!done) angle = (angle + speed * dt) % TAU;
      frameT += dt;
      // 每 0.42s 一个稀疏帧，闪现 0.09s
      if (frameT > 0.42) { frameT = 0; flash = 0.09; }
      flash = Math.max(0, flash - dt);
      feedback = Math.max(0, feedback - dt * 2);
      g.clearRect(0, 0, 260, 260);
      g.save();
      g.translate(130, 130);
      g.strokeStyle = "rgba(255,255,255,0.14)";
      g.lineWidth = 10;
      g.beginPath(); g.arc(0, 0, 92, 0, TAU); g.stroke();
      g.strokeStyle = "#ffd08a";
      g.beginPath(); g.arc(0, 0, 92, target - width / 2, target + width / 2); g.stroke();
      for (let k = 0; k < 24; k += 1) {
        const a = (k / 24) * TAU;
        g.fillStyle = "rgba(255,255,255,0.18)";
        g.fillRect(Math.cos(a) * 110 - 1, Math.sin(a) * 110 - 1, 2, 2);
      }
      if (flash > 0 || done) {
        g.fillStyle = "#fff6dc";
        g.shadowColor = "#ffd08a";
        g.shadowBlur = 16;
        g.beginPath(); g.arc(Math.cos(angle) * 92, Math.sin(angle) * 92, 8, 0, TAU); g.fill();
        g.shadowBlur = 0;
      }
      if (feedback > 0) {
        g.strokeStyle = feedbackGood ? `rgba(168,240,176,${feedback})` : `rgba(255,120,120,${feedback})`;
        g.lineWidth = 3;
        g.beginPath(); g.arc(0, 0, 60 + (1 - feedback) * 20, 0, TAU); g.stroke();
      }
      g.fillStyle = "rgba(255,255,255,0.75)";
      g.font = "600 28px system-ui, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(`${hits}/3`, 0, 0);
      g.restore();
    };
    raf = requestAnimationFrame(draw);
    status.textContent = "命中 0 / 3";
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey, true);
    };
  }

  // 4) SR4D：渐进 + 子像素对齐
  function challengeSubpixel(host, status, finish) {
    host.appendChild(textBlock("每一轮：左边是低分辨率观测（2×2 平均）。哪个高分辨率候选下采样后与它一模一样？", "challenge-hint"));
    const stage = el("div", "subpixel");
    host.appendChild(stage);
    const sizes = [8, 12, 16];
    let round = 0;
    const rnd = mulberry32((Date.now() >> 5) & 0xffff);
    const makePattern = (n) => {
      const p = new Uint8Array(n * n);
      // 对称的符文：左右镜像
      for (let y = 0; y < n; y += 1) {
        for (let x = 0; x < n / 2; x += 1) {
          const v = rnd() < 0.42 ? 1 : 0;
          p[y * n + x] = v;
          p[y * n + (n - 1 - x)] = v;
        }
      }
      return p;
    };
    const shift = (p, n, dx, dy) => {
      const q = new Uint8Array(n * n);
      for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) q[y * n + x] = p[((y - dy + n) % n) * n + ((x - dx + n) % n)];
      return q;
    };
    const down = (p, n) => {
      const m = n / 2;
      const q = new Float32Array(m * m);
      for (let y = 0; y < m; y += 1) for (let x = 0; x < m; x += 1) {
        q[y * m + x] = (p[2 * y * n + 2 * x] + p[2 * y * n + 2 * x + 1] + p[(2 * y + 1) * n + 2 * x] + p[(2 * y + 1) * n + 2 * x + 1]) / 4;
      }
      return q;
    };
    const same = (a, b) => a.every((v, i) => v === b[i]);
    const paint = (canvasNode, data, n, gray) => {
      const g = canvasNode.getContext("2d");
      const cell = canvasNode.width / n;
      g.fillStyle = "#151329";
      g.fillRect(0, 0, canvasNode.width, canvasNode.height);
      for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) {
        const v = data[y * n + x];
        if (!v) continue;
        g.fillStyle = gray ? `rgba(245,163,199,${0.2 + v * 0.8})` : "#f5a3c7";
        g.fillRect(x * cell, y * cell, cell - (gray ? 0 : 0.6), cell - (gray ? 0 : 0.6));
      }
    };
    const runRound = () => {
      stage.replaceChildren();
      const n = sizes[round];
      let truth;
      let cands;
      let guard = 0;
      do {
        truth = makePattern(n);
        cands = [truth, shift(truth, 1, 0), shift(truth, 0, 1)];
        guard += 1;
      } while (guard < 50 && (same(down(cands[1], n), down(truth, n)) || same(down(cands[2], n), down(truth, n))));
      const obsWrap = el("figure", "sp-obs");
      const obs = el("canvas");
      obs.width = 120;
      obs.height = 120;
      paint(obs, down(truth, n), n / 2, true);
      obsWrap.append(obs, el("figcaption", "", `观测 ${n / 2}×${n / 2}`));
      stage.appendChild(obsWrap);
      const list = el("div", "sp-cands");
      const order = [0, 1, 2].sort(() => rnd() - 0.5);
      order.forEach((k) => {
        const b = el("button", "sp-cand");
        b.type = "button";
        const cv = el("canvas");
        cv.width = 96;
        cv.height = 96;
        paint(cv, cands[k], n, false);
        b.append(cv, el("span", "", `${n}×${n}`));
        b.addEventListener("click", () => {
          if (k === 0) {
            b.classList.add("is-right");
            round += 1;
            if (round >= sizes.length) {
              status.textContent = "残差一层层补齐，画面清晰了。";
              setTimeout(finish, 900);
            } else {
              status.textContent = `第 ${round} 轮对齐。分辨率提升到 ${sizes[round]}×${sizes[round]}…`;
              setTimeout(runRound, 650);
            }
          } else {
            b.classList.add("is-wrong");
            status.textContent = "偏了半个像素——下采样后对不上。再看看。";
          }
        });
        list.appendChild(b);
      });
      stage.appendChild(list);
    };
    status.textContent = "第 1 / 3 轮";
    runRound();
    return null;
  }

  // 5) SRSplat：参考引导配对
  function challengeReference(host, status, finish) {
    host.appendChild(textBlock("先点左边一张模糊视图，再点右边它对应的清晰参考。", "challenge-hint"));
    const N = 5;
    const n = 6;
    const rnd = mulberry32((Date.now() >> 7) & 0xffff);
    const glyphs = [];
    const lowOf = (p) => {
      const m = 3;
      const q = new Float32Array(m * m);
      for (let y = 0; y < m; y += 1) for (let x = 0; x < m; x += 1) {
        let s = 0;
        for (let yy = 0; yy < 2; yy += 1) for (let xx = 0; xx < 2; xx += 1) s += p[(2 * y + yy) * n + 2 * x + xx];
        q[y * m + x] = s / 4;
      }
      return q;
    };
    let guard = 0;
    while (glyphs.length < N && guard < 500) {
      guard += 1;
      const p = new Uint8Array(n * n);
      for (let y = 0; y < n; y += 1) for (let x = 0; x < n / 2; x += 1) { const v = rnd() < 0.5 ? 1 : 0; p[y * n + x] = v; p[y * n + n - 1 - x] = v; }
      const low = lowOf(p);
      const distinct = glyphs.every((g) => g.low.reduce((s, v, i) => s + Math.abs(v - low[i]), 0) > 1.2);
      if (distinct) glyphs.push({ p, low });
    }
    const paint = (cv, data, size, soft) => {
      const g = cv.getContext("2d");
      const cell = cv.width / size;
      g.fillStyle = "#14122a";
      g.fillRect(0, 0, cv.width, cv.height);
      for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
        const v = data[y * size + x];
        if (!v) continue;
        g.fillStyle = soft ? `rgba(201,184,255,${v})` : "#c9b8ff";
        g.fillRect(x * cell, y * cell, cell - (soft ? 0 : 1), cell - (soft ? 0 : 1));
      }
    };
    const wrap = el("div", "refmatch");
    const left = el("div", "ref-col");
    const right = el("div", "ref-col");
    left.appendChild(el("p", "ref-head", "低分辨率视图"));
    right.appendChild(el("p", "ref-head", "清晰参考"));
    let picked = null;
    let pairs = 0;
    let errors = 0;
    const lowNodes = [];
    glyphs.forEach((gl, k) => {
      const b = el("button", "ref-card");
      b.type = "button";
      const cv = el("canvas");
      cv.width = 54;
      cv.height = 54;
      paint(cv, gl.low, 3, true);
      b.appendChild(cv);
      b.addEventListener("click", () => {
        if (b.classList.contains("is-done")) return;
        lowNodes.forEach((x) => x.classList.remove("is-picked"));
        b.classList.add("is-picked");
        picked = k;
      });
      lowNodes.push(b);
    });
    const order = glyphs.map((_, k) => k).sort(() => rnd() - 0.5);
    order.forEach((k) => left.appendChild(lowNodes[k]));
    const refOrder = glyphs.map((_, k) => k).sort(() => rnd() - 0.5);
    refOrder.forEach((k) => {
      const b = el("button", "ref-card");
      b.type = "button";
      const cv = el("canvas");
      cv.width = 54;
      cv.height = 54;
      paint(cv, glyphs[k].p, n, false);
      b.appendChild(cv);
      b.addEventListener("click", () => {
        if (picked == null || b.classList.contains("is-done")) return;
        if (picked === k) {
          b.classList.add("is-done");
          lowNodes[k].classList.remove("is-picked");
          lowNodes[k].classList.add("is-done");
          pairs += 1;
          picked = null;
          status.textContent = `已对齐 ${pairs} / ${glyphs.length}`;
          if (pairs === glyphs.length) {
            status.textContent = "每一张模糊视图都找到了自己的参考。";
            setTimeout(finish, 900);
          }
        } else {
          errors += 1;
          b.classList.add("is-wrong");
          setTimeout(() => b.classList.remove("is-wrong"), 400);
          status.textContent = `对不上（误配 ${errors} 次）。比一比每个 2×2 块的明暗。`;
        }
      });
      right.appendChild(b);
    });
    wrap.append(left, right);
    host.appendChild(wrap);
    status.textContent = `已对齐 0 / ${glyphs.length}`;
    return null;
  }

  // ---------------------------------------------------------------
  // 重建 & 结局
  // ---------------------------------------------------------------
  let celebrate = 0;
  let celebrateIndex = -1;
  let ending = 0;

  function completeShrine(i) {
    const shrine = SHRINES[i];
    state.light -= shrine.cost;
    state.spent += shrine.cost;
    state.rebuilt[i] = true;
    saveDirty = true;
    celebrate = 1;
    celebrateIndex = i;
    const p = shrinePos[i];
    burst(p.x, p.y, 40, null, 70);
    closeModal();
    const left = 5 - progress();
    if (left === 0) {
      startEnding();
      return;
    }
    const next = SHRINES[nextShrine()];
    toast(`「${shrine.code} · ${shrine.name}」重建完成。`, "good");
    setTimeout(() => toast(`远处，${next.biome}方向亮起一道微光：${next.code}。`), 1200);
    updateHud();
    save();
  }

  function startEnding() {
    state.ended = true;
    ending = reduceMotion ? 1 : 0.0001;
    save();
    setTimeout(() => {
      const body = el("div", "ending");
      body.appendChild(textBlock("五座圣所的光彼此相连，雾从海岸一直退到山顶。"));
      body.appendChild(textBlock("稀疏的光，也足以把一个世界重新拼回来。", "ending-line"));
      const mins = Math.max(1, Math.round(state.playTime / 60));
      body.appendChild(textBlock(`用时约 ${mins} 分钟 · 收集光 ${state.collected.reduce((a, b) => a + b, 0)} 束 · 探索 ${ui.explore.textContent}`, "modal-note"));
      openModal({
        kicker: "Aletheia Isle · 终章", title: "岛，亮起来了", body, accent: "#ffe3a6",
        actions: [
          { label: "继续漫游", primary: true, onClick: closeModal },
          { label: "回 /home", onClick: () => { window.location.href = "/home/"; } },
        ],
      });
    }, reduceMotion ? 100 : 3800);
  }

  // ---------------------------------------------------------------
  // 主循环
  // ---------------------------------------------------------------
  let lastTime = performance.now();
  let clock = 0;
  let raf = 0;
  let hudTimer = 0;
  let saveTimer = 0;
  let moving = false;
  let facing = 1;

  function step(dt) {
    clock += dt;
    if (!modalOpen) state.playTime += dt;
    let ix = 0;
    let iy = 0;
    if (!modalOpen) {
      if (keys.has("l")) ix -= 1;
      if (keys.has("r")) ix += 1;
      if (keys.has("u")) iy -= 1;
      if (keys.has("d")) iy += 1;
      if (joy.active) { ix += joy.dx; iy += joy.dy; }
    }
    const len = Math.hypot(ix, iy);
    moving = len > 0.05;
    if (moving) {
      const tile = world.tileAt(Math.floor(state.x / TS), Math.floor(state.y / TS));
      const sp = 84 * (SPEED[tile] || 1) * Math.min(1, len);
      const vx = (ix / len) * sp * dt;
      const vy = (iy / len) * sp * dt;
      if (vx) facing = vx > 0 ? 1 : -1;
      const ok = (x, y) => world.walkableAt(x - 4, y) && world.walkableAt(x + 4, y) && world.walkableAt(x, y - 2) && world.walkableAt(x, y + 4);
      // 万一卡在不可走的位置（旧存档等），允许任意方向脱身
      const stuck = !ok(state.x, state.y);
      if (stuck || ok(state.x + vx, state.y)) state.x += vx;
      if (stuck || ok(state.x, state.y + vy)) state.y += vy;
      state.x = clamp(state.x, TS, WORLD_W - TS);
      state.y = clamp(state.y, TS, WORLD_H - TS);
      saveDirty = true;
      reveal();
    }
    // 收集光
    const ptx = state.x / TS;
    const pty = state.y / TS;
    world.splats.forEach((s, i) => {
      if (state.collected[i]) return;
      const dx = s.x + 0.5 - ptx;
      const dy = s.y + 0.5 - pty;
      if (dx * dx + dy * dy < 0.8) {
        state.collected[i] = 1;
        state.light += 1;
        floatText((s.x + 0.5) * TS, (s.y + 0.5) * TS - 10, "+1 光", ["#ffe7a8", "#bfe8ff", "#ffc4e0"][s.hue]);
        burst((s.x + 0.5) * TS, (s.y + 0.5) * TS, 10, s.hue, 40);
        saveDirty = true;
        const next = nextShrine();
        if (next >= 0 && state.light === SHRINES[next].cost) toast(`光够了。可以去重建 ${SHRINES[next].code} 了。`, "good");
      }
    });
    nearby = modalOpen ? null : findNearby();
    if (nearby) {
      const label = nearby.kind === "stone" ? "读碑" : `调查 ${SHRINES[nearby.index].code}`;
      if (ui.interact.textContent !== label) ui.interact.textContent = label;
      ui.interact.hidden = false;
    } else if (!ui.interact.hidden) ui.interact.hidden = true;

    sparks.forEach((s) => {
      if (s.life <= 0) return;
      s.life -= dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 30 * dt;
      s.vx *= 1 - dt * 1.5;
    });
    floats.forEach((f) => { if (f.life > 0) { f.life -= dt * 0.8; f.y -= dt * 14; } });
    if (celebrate > 0) celebrate = Math.max(0, celebrate - dt * 0.5);
    if (ending > 0 && ending < 1) ending = Math.min(1, ending + dt / 3.5);

    hudTimer += dt;
    if (hudTimer > 0.2) { hudTimer = 0; updateHud(); }
    saveTimer += dt;
    if (saveTimer > 3) { saveTimer = 0; if (saveDirty) save(); }
  }

  function draw() {
    const viewW = VW / zoom;
    const viewH = VH / zoom;
    camX += (clamp(state.x - viewW / 2, -40, WORLD_W - viewW + 40) - camX) * 0.18;
    camY += (clamp(state.y - viewH / 2, -40, WORLD_H - viewH + 40) - camY) * 0.18;
    if (viewW > WORLD_W + 80) camX = (WORLD_W - viewW) / 2;
    if (viewH > WORLD_H + 80) camY = (WORLD_H - viewH) / 2;
    const S = zoom * DPR;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#18315f";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // 地形（像素风放大）
    ctx.imageSmoothingEnabled = false;
    const sx = Math.max(0, camX);
    const sy = Math.max(0, camY);
    const sw = Math.min(WORLD_W, camX + viewW) - sx;
    const sh = Math.min(WORLD_H, camY + viewH) - sy;
    if (sw > 0 && sh > 0) ctx.drawImage(mapCanvas, sx, sy, sw, sh, (sx - camX) * S, (sy - camY) * S, sw * S, sh * S);
    ctx.imageSmoothingEnabled = true;

    // 世界坐标
    ctx.setTransform(S, 0, 0, S, -camX * S, -camY * S);
    const inView = (x, y, m) => x > camX - m && x < camX + viewW + m && y > camY - m && y < camY + viewH + m;

    // 旅人碑
    stonePos.forEach((p, i) => {
      if (!inView(p.x, p.y, 20)) return;
      ctx.fillStyle = "rgba(20,20,40,0.35)";
      ctx.beginPath(); ctx.ellipse(p.x + 2, p.y + 5, 6, 2.5, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = "#8d8aa3";
      ctx.beginPath();
      ctx.moveTo(p.x - 4.5, p.y + 5); ctx.lineTo(p.x - 4.5, p.y - 5); ctx.quadraticCurveTo(p.x, p.y - 10, p.x + 4.5, p.y - 5); ctx.lineTo(p.x + 4.5, p.y + 5);
      ctx.closePath(); ctx.fill();
      const read = state.readStones & (1 << i);
      ctx.strokeStyle = read ? "rgba(200,200,220,0.5)" : `rgba(255,226,160,${0.6 + Math.sin(clock * 3) * 0.3})`;
      ctx.lineWidth = 0.8;
      // 碑面符文：一个小菱形 + 一点（像一颗 splat）
      ctx.beginPath(); ctx.moveTo(p.x, p.y - 5); ctx.lineTo(p.x + 2.2, p.y - 2); ctx.lineTo(p.x, p.y + 1); ctx.lineTo(p.x - 2.2, p.y - 2); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fillRect(p.x - 0.5, p.y - 2.5, 1, 1);
    });

    // 圣所
    const next = nextShrine();
    shrinePos.forEach((p, i) => {
      if (!inView(p.x, p.y, 60)) return;
      drawShrine(p.x, p.y, i, state.rebuilt[i], i === next);
    });

    // 光点（各向异性高斯椭圆）
    ctx.globalCompositeOperation = "lighter";
    world.splats.forEach((s, i) => {
      if (state.collected[i]) return;
      const x = (s.x + 0.5) * TS;
      const y = (s.y + 0.5) * TS + Math.sin(clock * 2 + i) * 1.5;
      if (!inView(x, y, 16)) return;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(s.rot + clock * 0.3);
      ctx.scale(1, 0.55);
      ctx.globalAlpha = 0.75 + Math.sin(clock * 3 + i) * 0.25;
      ctx.drawImage(splatSprites[s.hue], -11, -11, 22, 22);
      ctx.restore();
    });
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    drawPlayer();

    // 火花
    ctx.globalCompositeOperation = "lighter";
    sparks.forEach((s) => {
      if (s.life <= 0) return;
      ctx.globalAlpha = Math.min(1, s.life);
      ctx.drawImage(splatSprites[s.c], s.x - 4, s.y - 4, 8, 8);
    });
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    // 未重建 = 昏暗；每重建一座更亮一些；玩家提着一盏灯
    const dark = (0.5 - progress() * 0.085) * (1 - ending);
    if (dark > 0.01) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const px = (state.x - camX) * S;
      const py = (state.y - camY) * S;
      const r = Math.max(VW, VH) * DPR * 0.55;
      const g = ctx.createRadialGradient(px, py, 20 * DPR, px, py, r);
      g.addColorStop(0, "rgba(8,10,30,0)");
      g.addColorStop(0.35, `rgba(8,10,30,${dark * 0.45})`);
      g.addColorStop(1, `rgba(8,10,30,${dark})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(S, 0, 0, S, -camX * S, -camY * S);
    }
    // 重建后的圣所光柱、玩家灯光
    ctx.globalCompositeOperation = "lighter";
    shrinePos.forEach((p, i) => {
      if (!state.rebuilt[i] || !inView(p.x, p.y - 120, 160)) return;
      const pulse = 0.75 + Math.sin(clock * 1.5 + i) * 0.15 + (celebrateIndex === i ? celebrate * 0.8 : 0);
      ctx.globalAlpha = 0.45 * pulse;
      ctx.drawImage(beamSprites[i], p.x - 9, p.y - 150, 18, 150);
      ctx.globalAlpha = 0.3 * pulse;
      ctx.drawImage(glowSprite, p.x - 32, p.y - 32, 64, 64);
    });
    ctx.globalAlpha = (0.28 + Math.sin(clock * 5) * 0.03) * (1 - ending * 0.6);
    ctx.drawImage(glowSprite, state.x - 26, state.y - 30, 52, 52);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    // 雾
    const fogA = 1 - ending;
    if (fogA > 0.01) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = fogA;
      const f = FOG_S / TS;
      const fx = camX * f;
      const fy = camY * f;
      ctx.drawImage(fogCanvas, fx, fy, viewW * f, viewH * f, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    }

    // 终章：金色涟漪
    if (ending > 0 && ending < 1) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const px = (state.x - camX) * S;
      const py = (state.y - camY) * S;
      ctx.strokeStyle = `rgba(255,230,170,${(1 - ending) * 0.8})`;
      ctx.lineWidth = 3 * DPR;
      ctx.beginPath(); ctx.arc(px, py, ending * Math.max(VW, VH) * DPR, 0, TAU); ctx.stroke();
      ctx.fillStyle = `rgba(255,236,190,${Math.sin(ending * Math.PI) * 0.12})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    // 浮字
    ctx.setTransform(S, 0, 0, S, -camX * S, -camY * S);
    ctx.textAlign = "center";
    ctx.font = "600 7px system-ui, sans-serif";
    floats.forEach((fl) => {
      if (fl.life <= 0) return;
      ctx.globalAlpha = Math.min(1, fl.life * 1.5);
      ctx.fillStyle = "rgba(10,10,30,0.6)";
      ctx.fillText(fl.text, fl.x + 0.5, fl.y + 0.5);
      ctx.fillStyle = fl.color;
      ctx.fillText(fl.text, fl.x, fl.y);
    });
    ctx.globalAlpha = 1;
    // 附近提示
    if (nearby) {
      const p = nearby.kind === "stone" ? stonePos[nearby.index] : shrinePos[nearby.index];
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.font = "600 6px system-ui, sans-serif";
      ctx.fillText("E", p.x, p.y - (nearby.kind === "stone" ? 14 : 26) + Math.sin(clock * 4) * 1);
    }

    drawMinimap();
  }

  function drawShrine(x, y, i, lit, isNext) {
    const shrine = SHRINES[i];
    const t = clock;
    ctx.fillStyle = "rgba(20,16,40,0.3)";
    ctx.beginPath(); ctx.ellipse(x + 2, y + 3, 17, 7, 0, 0, TAU); ctx.fill();
    if (lit) {
      // 平台 + 四柱 + 晶核
      ctx.fillStyle = "#d9d2c4";
      ctx.beginPath(); ctx.ellipse(x, y, 16, 7.5, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = shrine.color;
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.ellipse(x, y, 12, 5.5, 0, 0, TAU); ctx.stroke();
      [[-12, -1], [12, -1], [-7, 4], [7, 4]].forEach(([ox, oy]) => {
        ctx.fillStyle = "#b9b0a2";
        ctx.fillRect(x + ox - 1.6, y + oy - 14, 3.2, 14);
        ctx.fillStyle = "#efe8da";
        ctx.fillRect(x + ox - 2.2, y + oy - 15, 4.4, 1.6);
      });
      const bob = Math.sin(t * 2 + i) * 1.5;
      ctx.fillStyle = shrine.color;
      ctx.beginPath();
      ctx.moveTo(x, y - 22 + bob); ctx.lineTo(x + 4, y - 15 + bob); ctx.lineTo(x, y - 8 + bob); ctx.lineTo(x - 4, y - 15 + bob);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.7)";
      ctx.beginPath(); ctx.moveTo(x, y - 22 + bob); ctx.lineTo(x + 1.5, y - 15 + bob); ctx.lineTo(x - 1.5, y - 15 + bob); ctx.closePath(); ctx.fill();
    } else {
      // 稀疏点云形态的残骸
      const rnd = mulberry32(SEED + i * 13);
      ctx.fillStyle = isNext ? shrine.color : "rgba(220,220,240,0.55)";
      for (let k = 0; k < 34; k += 1) {
        const a = rnd() * TAU;
        const r = 4 + rnd() * 12;
        const hy = rnd() < 0.4 ? -rnd() * 14 : 0;
        const flicker = isNext ? 0.5 + 0.5 * Math.sin(t * 3 + k) : 0.6;
        ctx.globalAlpha = flicker;
        ctx.fillRect(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.45 + hy, 1.4, 1.4);
      }
      ctx.globalAlpha = 1;
      if (isNext) {
        const pr = 14 + ((t * 10) % 10);
        ctx.strokeStyle = shrine.color;
        ctx.globalAlpha = 1 - ((t * 10) % 10) / 10;
        ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.ellipse(x, y, pr, pr * 0.45, 0, 0, TAU); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    ctx.textAlign = "center";
    ctx.font = "600 5.5px system-ui, sans-serif";
    ctx.fillStyle = lit ? "rgba(255,255,255,0.95)" : "rgba(230,230,250,0.75)";
    ctx.fillText(shrine.code, x, y + 15);
  }

  function drawPlayer() {
    const x = state.x;
    const y = state.y;
    const bob = moving ? Math.abs(Math.sin(clock * 10)) * 1.2 : Math.sin(clock * 2) * 0.3;
    ctx.fillStyle = "rgba(10,12,30,0.35)";
    ctx.beginPath(); ctx.ellipse(x, y + 4.5, 5.5, 2.2, 0, 0, TAU); ctx.fill();
    // 斗篷（无面孔）
    ctx.fillStyle = "#3a3560";
    ctx.beginPath();
    ctx.moveTo(x - 5, y + 4);
    ctx.quadraticCurveTo(x - 5.5, y - 4 - bob, x, y - 9 - bob);
    ctx.quadraticCurveTo(x + 5.5, y - 4 - bob, x + 5, y + 4);
    ctx.quadraticCurveTo(x, y + 5.5, x - 5, y + 4);
    ctx.fill();
    ctx.fillStyle = "#4d4780";
    ctx.beginPath(); ctx.arc(x + facing * 0.6, y - 8 - bob, 3.4, 0, TAU); ctx.fill();
    ctx.fillStyle = "#1c1934";
    ctx.beginPath(); ctx.arc(x + facing * 1.4, y - 7.6 - bob, 2, 0, TAU); ctx.fill();
    // 提灯
    const lx = x + facing * 6;
    const ly = y - 1 - bob * 0.5 + Math.sin(clock * 3) * 0.4;
    ctx.strokeStyle = "#2a2645";
    ctx.lineWidth = 0.7;
    ctx.beginPath(); ctx.moveTo(x + facing * 4, y - 3 - bob); ctx.lineTo(lx, ly - 2); ctx.stroke();
    ctx.fillStyle = "#ffe3a0";
    ctx.beginPath(); ctx.arc(lx, ly, 1.6, 0, TAU); ctx.fill();
  }

  let miniTimer = 0;
  function drawMinimap() {
    miniTimer += 1;
    if (!miniDirty && miniTimer % 15) return;
    miniDirty = false;
    const w = mini.width;
    const h = mini.height;
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.imageSmoothingEnabled = true;
    mctx.drawImage(miniBase, 0, 0, w, h);
    if (!state.ended) {
      mctx.globalAlpha = 0.92;
      mctx.drawImage(fogCanvas, 0, 0, w, h);
      mctx.globalAlpha = 1;
    }
    const sc = w / MW;
    const next = nextShrine();
    shrinePos.forEach((p, i) => {
      const tx = p.x / TS;
      const ty = p.y / TS;
      const seen = state.explored[Math.floor(ty) * MW + Math.floor(tx)] || state.rebuilt[i];
      if (!seen && i !== next) return;
      mctx.fillStyle = state.rebuilt[i] ? SHRINES[i].color : seen ? "rgba(255,255,255,0.85)" : "rgba(255,226,160,0.8)";
      mctx.beginPath(); mctx.arc(tx * sc, ty * sc, Math.max(2, 1.4 * sc), 0, TAU); mctx.fill();
      if (!seen) {
        mctx.fillStyle = "#1a1530";
        mctx.font = `700 ${Math.max(7, 3 * sc)}px system-ui, sans-serif`;
        mctx.textAlign = "center";
        mctx.textBaseline = "middle";
        mctx.fillText("?", tx * sc, ty * sc + 0.5);
      }
    });
    mctx.fillStyle = "#ffffff";
    mctx.strokeStyle = "#1a1530";
    mctx.lineWidth = 1;
    mctx.beginPath(); mctx.arc((state.x / TS) * sc, (state.y / TS) * sc, Math.max(2, 1.2 * sc), 0, TAU); mctx.fill(); mctx.stroke();
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - lastTime < 15) return; // 高刷屏上也只跑 ~60fps
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    // 弹窗盖住世界、且没有动画在播时，不重画（挑战自带的小画布有自己的 rAF）
    if (modalOpen && celebrate <= 0 && !(ending > 0 && ending < 1)) return;
    step(dt);
    draw();
  }

  function startLoop() {
    if (raf) return;
    lastTime = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { stopLoop(); if (saveDirty) save(); } else startLoop();
  });
  window.addEventListener("pagehide", () => save());
  window.addEventListener("resize", resize);

  // ---------------------------------------------------------------
  // 启动
  // ---------------------------------------------------------------
  loadSave();
  renderTerrain();
  initFog();
  recountExplored();
  resize();
  reveal();
  camX = state.x - VW / zoom / 2;
  camY = state.y - VH / zoom / 2;
  if (state.ended) ending = 1;
  updateHud();
  canvas.tabIndex = 0;
  startLoop();
  if (!state.intro) {
    state.intro = true;
    saveDirty = true;
    const body = el("div");
    body.appendChild(textBlock("你醒在一片沙滩上。整座岛只剩零散的光点，像一团还没拼好的点云。"));
    body.appendChild(textBlock("收集散落的光，带去五座圣所，把它们一座一座重建起来。走过的地方，雾才会散。"));
    body.appendChild(textBlock("WASD / 方向键 移动 · E / 空格 调查 · M 放大地图 · 触屏：按住拖动即可行走", "modal-note"));
    openModal({ kicker: "Aletheia Isle · 序章", title: "旅途之岛", body, actions: [{ label: "出发", primary: true, onClick: closeModal }] });
  }
})();
