/* 「正常範圍（門檻）怎麼算」5 步動畫（Q2 方法段）。
   圖是 2 維、5 個產品的示意；第 4 步的 5 個門檻與考題條數由 app.js 從專案資料傳入。
   用法：MahalAnim(host, { steps: [[標題, 說明], ...5], thr: [5 個門檻], n: 考題條數 }) */
window.MahalAnim = function (host, opt) {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const thr = [...opt.thr].sort((x, y) => x - y);
  const T = thr.reduce((s, v) => s + v, 0) / thr.length, Tf = T.toFixed(2);
  const N = opt.n;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  host.classList.add("mh");
  host.innerHTML = `
    <div class="mh-tabs" role="tablist">${opt.steps.map((s, k) => `<button role="tab" type="button">${k + 1} ${s[0]}</button>`).join("")}</div>
    <svg class="mh-st" viewBox="0 0 600 400" role="img" aria-label="門檻計算的步驟動畫"></svg>
    <div class="mh-cap"><div class="mh-num">1</div><div class="mh-txt">${opt.steps.map((s) => `<div><h6>${s[0]}</h6><p>${s[1]}</p></div>`).join("")}</div></div>
    <div class="mh-ctl"><button type="button" data-k="prev" aria-label="上一步">◀</button><button type="button" data-k="play" class="pri"></button><button type="button" data-k="next" aria-label="下一步">▶</button><button type="button" data-k="again">重播這步</button></div>
    <p class="note">示意圖：真實判定空間是 3 維、25 個產品，這裡畫成 2 維、5 個產品（A–E）；點的位置與第 4 步 ${N} 個點的分佈是示意，5 個門檻是專案實際數值。</p>`;
  const S = host.querySelector("svg"), tabs = [...host.querySelectorAll(".mh-tabs button")];
  const q = (s) => host.querySelector(s);

  // 共同形狀：長軸 A、短軸 B（示意 2:1），旋轉 -30°
  const a = (-30 * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), A = 13, B = 6.5;
  const L = [ca, sa], W = [-sa, ca];
  const md = (dx, dy) => { const u = dx * ca + dy * sa, v = -dx * sa + dy * ca; return Math.hypot(u / A, v / B); };
  const P = [
    { n: "A", x: 130, y: 120, c: "#1f77b4" }, { n: "B", x: 300, y: 85, c: "#ff7f0e" }, { n: "C", x: 470, y: 130, c: "#2ca02c" },
    { n: "D", x: 180, y: 290, c: "#9467bd" }, { n: "E", x: 430, y: 295, c: "#e377c2" },
  ];
  [[1.2, 0.5], [-0.9, 0.7], [1.4, -0.4], [0.8, -0.6], [-1.1, -0.5]].forEach(([r1, r2], i) => {
    P[i].e = [L[0] * A * r1 + W[0] * B * r2, L[1] * A * r1 + W[1] * B * r2];
  });
  const O = [300, 200];

  let timers = [];
  const at = (t, f) => timers.push(setTimeout(f, reduce ? 0 : t));
  const el = (t, o, p = S) => { const e = document.createElementNS(NS, t); for (const k in o) e.setAttribute(k, o[k]); p.appendChild(e); return e; };
  const pos = (e, x, y) => { e.style.transform = `translate(${x}px,${y}px)`; };
  const g = (x, y, p = S) => { const e = el("g", {}, p); pos(e, x, y); return e; };
  const op = (e, o) => { e.style.opacity = o; };
  const hid = (e) => { op(e, 0); return e; };
  const dot = (x, y, c, r = 5) => { const e = g(x, y); el("circle", { r, fill: c }, e); return e; };
  const shape = (x, y, k, c, dash) => {
    const e = g(x, y), i = el("g", { class: "in" }, e);
    i.style.transform = "rotate(-30deg)";
    el("ellipse", { rx: A * k, ry: B * k, fill: "none", stroke: c, "stroke-width": dash ? 1.6 : 2.2, "stroke-dasharray": dash ? "5 4" : "none", "vector-effect": "non-scaling-stroke" }, i);
    e.inner = i; return e;
  };
  const cross = (x, y, c) => { const e = g(x, y); el("path", { d: "M-7-7L7 7M7-7L-7 7", stroke: c, "stroke-width": 3.5, "stroke-linecap": "round" }, e); return e; };
  const txt = (x, y, s, o = {}) => { const { fill, ...r } = o; const e = el("text", { x, y, ...r }); if (fill) e.style.fill = fill; e.textContent = s; return e; };
  const line = (x1, y1, x2, y2, c, w = 1.5, d) => el("line", { x1, y1, x2, y2, stroke: c, "stroke-width": w, "stroke-dasharray": d || "none" });
  const label = (p) => txt(p.x + 10, p.y - 10, p.n, { "font-weight": 700 });

  const steps = [
    () => { // 1 中心
      P.forEach((p, i) => {
        const s = [1, -1].map((k) => hid(dot(p.x + k * p.e[0], p.y + k * p.e[1], p.c)));
        at(200 + i * 220, () => s.forEach((d) => op(d, 1)));
        const ls = [1, -1].map((k) => hid(line(p.x + k * p.e[0], p.y + k * p.e[1], p.x, p.y, p.c, 1.2, "3 3")));
        const c = hid(cross(p.x, p.y, p.c)), t = hid(label(p));
        at(1700 + i * 250, () => { ls.forEach((l) => op(l, 1)); op(c, 1); op(t, 1); });
      });
      const n = hid(txt(300, 385, "圓點＝訓練用的 2 包；× ＝ 它們的平均位置", { "text-anchor": "middle" }));
      at(3000, () => op(n, 1));
    },
    () => { // 2 形狀
      const cs = P.map((p) => cross(p.x, p.y, p.c)), ts = P.map(label);
      const ds = [];
      P.forEach((p) => [1, -1].forEach((k) => ds.push([dot(p.x + k * p.e[0], p.y + k * p.e[1], p.c), k, p])));
      at(500, () => { cs.forEach((c) => op(c, 0.15)); ts.forEach((c) => op(c, 0.15)); ds.forEach(([d, k, p]) => pos(d, O[0] + k * p.e[0], O[1] + k * p.e[1])); });
      const l1 = hid(txt(300, 140, "每包都減掉自己的中心 → 疊在一起", { "text-anchor": "middle" }));
      at(700, () => op(l1, 1));
      const sh = hid(shape(O[0], O[1], 2.2, "var(--ink)"));
      sh.inner.style.transform = "rotate(-36deg) scale(1.3,.65)";
      at(1900, () => op(sh, 1));
      const l2 = hid(txt(300, 265, "Ledoit-Wolf 收縮：形狀變穩（往圓形拉）", { "text-anchor": "middle" }));
      at(2700, () => { sh.inner.style.transform = "rotate(-30deg) scale(1,1)"; op(l2, 1); });
      at(4000, () => {
        [l1, l2, sh].forEach((e) => op(e, 0)); ds.forEach(([d]) => op(d, 0));
        cs.forEach((c) => op(c, 1)); ts.forEach((c) => op(c, 1));
        P.forEach((p) => { const s = shape(O[0], O[1], 2.2, p.c); requestAnimationFrame(() => requestAnimationFrame(() => pos(s, p.x, p.y))); });
        const l3 = hid(txt(300, 385, "同一個形狀，搬到每個中心", { "text-anchor": "middle" }));
        timers.push(setTimeout(() => op(l3, 1), 600));
      });
    },
    () => { // 3 距離：放大 Z 倍畫，d 仍用原形狀算
      const Z = 2, C = [300, 190], c = P[1].c;
      cross(C[0], C[1], c);
      [1, 2, 3, 4].forEach((k, i) => {
        const s = hid(shape(C[0], C[1], k * Z, c, 1)), r = A * k * Z + 10;
        const t = hid(txt(C[0] - L[0] * r, C[1] - L[1] * r + 5, k, { "font-size": 14, "font-weight": 700, "text-anchor": "middle", fill: c }));
        at(300 + i * 350, () => { op(s, 1); op(t, 1); });
      });
      const r4 = A * 4 * Z + 10;
      const lg = hid(txt(C[0] - L[0] * r4 - 6, C[1] - L[1] * r4 + 30, "圈上的數字＝d", { "font-size": 13, "text-anchor": "middle", fill: "var(--ink-3)" }));
      at(1700, () => op(lg, 1));
      const r = 39 * Z, p1 = [C[0] + L[0] * r, C[1] + L[1] * r], p2 = [C[0] + W[0] * r, C[1] + W[1] * r];
      const dd = (p) => md((p[0] - C[0]) / Z, (p[1] - C[1]) / Z).toFixed(1);
      const g1 = [hid(line(C[0], C[1], ...p1, "var(--ink)", 2.2)), hid(dot(...p1, "var(--ink)", 6)), hid(line(p1[0] + 4, p1[1] - 6, p1[0] + 16, 104, "var(--ink)", 1)), hid(txt(p1[0] + 12, 96, `d = ${dd(p1)}（長邊方向）`))];
      const g2 = [hid(line(C[0], C[1], ...p2, "var(--bad)", 2.2)), hid(dot(...p2, "var(--bad)", 6)), hid(txt(p2[0] + 14, p2[1] + 20, `d = ${dd(p2)}（短邊方向）`))];
      at(2000, () => g1.forEach((e) => op(e, 1)));
      at(3000, () => g2.forEach((e) => op(e, 1)));
      const n = hid(txt(300, 370, "兩條線一樣長，往同產品不常偏的方向（短邊）d 比較大", { "text-anchor": "middle", "font-weight": 700 }));
      at(4000, () => op(n, 1));
    },
    () => { // 4 門檻：點的分佈為示意（3 維常態的距離，縮放到第 95 百分位＝平均門檻），5 個門檻為實際值
      let s = 7;
      const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
      const nrm = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
      let v = Array.from({ length: N }, () => Math.hypot(nrm(), nrm(), nrm()));
      const so = [...v].sort((x, y) => x - y), k = T / so[Math.ceil(0.95 * N) - 1];
      v = v.map((x) => x * k);
      const X = (d) => 50 + d * 62.5, y0 = 320, bw = 0.25, cnt = {};
      line(50, y0 + 8, 560, y0 + 8, "var(--ink-3)", 1.5);
      for (let i = 0; i <= 8; i += 2) txt(X(i), y0 + 28, i, { "text-anchor": "middle", "font-size": 13 });
      txt(300, 30, `${N} 條考題 → 各量到最近中心的距離`, { "text-anchor": "middle" });
      v.forEach((d, i) => {
        const b = Math.floor(d / bw); cnt[b] = (cnt[b] || 0) + 1;
        const x = X(b * bw + bw / 2), y = y0 - (cnt[b] - 0.5) * 9;
        const e = hid(dot(x, 50, d > T ? "var(--bad)" : "#1f77b4", 4));
        at(200 + i * 30, () => { op(e, 1); pos(e, x, y); });
      });
      const tl = hid(line(X(T), 60, X(T), y0 + 8, "var(--bad)", 2.5));
      const tt = hid(txt(X(T) + 8, 80, `門檻＝第 95 百分位 ≈ ${Tf}`));
      const t2 = hid(txt(X(T) + 8, 100, "右邊＝最遠的 5%", { "font-size": 13 }));
      at(2800, () => { op(tl, 1); op(tt, 1); op(t2, 1); });
      const ry = 372, lo = thr[0], hi = thr[thr.length - 1];
      const rl = hid(line(X(lo), ry, X(hi), ry, "var(--ink)", 2));
      const rt = hid(txt(X(hi) + 12, ry + 5, `5 次重訓：${lo.toFixed(2)}–${hi.toFixed(2)}，平均 ${Tf}`, { "font-size": 13 }));
      const rd = thr.map((r) => hid(dot(X(r), ry, "var(--ink)", 4)));
      at(4000, () => { op(rl, 1); op(rt, 1); rd.forEach((e, i) => timers.push(setTimeout(() => op(e, 1), i * 150))); });
    },
    () => { // 5 標註
      P.forEach((p) => { const s = shape(p.x, p.y, 2, p.c); op(s, 0.35); const r = hid(shape(p.x, p.y, T, p.c, 1)); at(200, () => op(r, 1)); });
      P.forEach((p) => { cross(p.x, p.y, p.c); label(p); });
      const lg = hid(txt(20, 390, `虛線圈＝門檻 ${Tf}`, { "font-size": 13 }));
      at(400, () => op(lg, 1));
      const near = (u) => P.map((p) => ({ p, d: md(u[0] - p.x, u[1] - p.y) })).sort((x, y) => x.d - y.d)[0];
      const mark = (u, lab, t0, dx, dy) => {
        const n = near(u), far = n.d > T;
        const m = hid(g(u[0], u[1]));
        el("rect", { x: -6, y: -6, width: 12, height: 12, fill: "var(--ink)", transform: "rotate(45)" }, m);
        const lb = hid(txt(u[0] + dx, u[1] + dy, lab, { "font-weight": 700 }));
        const ln = hid(line(u[0], u[1], n.p.x, n.p.y, n.p.c, 2.5));
        const t1 = hid(txt(u[0] + dx, u[1] + dy + 20, `判給 ${n.p.n}，d = ${n.d.toFixed(1)} ${far ? ">" : "≤"} ${Tf}`, { "font-size": 14 }));
        const t2 = hid(txt(u[0] + dx, u[1] + dy + 40, far ? `→ 標「偏遠」（仍判給 ${n.p.n}）` : "→ 在範圍內", { "font-weight": 700, fill: far ? "var(--bad)" : "var(--ok)" }));
        at(t0, () => { op(m, 1); op(lb, 1); });
        at(t0 + 700, () => { op(ln, 1); op(t1, 1); });
        at(t0 + 1500, () => op(t2, 1));
      };
      mark([P[1].x + L[0] * 28, P[1].y + L[1] * 28], "U1", 900, 14, -52);
      mark([300, 215], "U2", 3300, 12, -50);
    },
  ];

  const dur = [4200, 6000, 5600, 6400, 6800];
  let i = 0, auto = !reduce, seen = false, next;
  const setPlay = () => { q('[data-k="play"]').textContent = auto ? "暫停" : "自動播放"; };
  function go(n) {
    timers.forEach(clearTimeout); timers = []; clearTimeout(next);
    i = (n + 5) % 5; S.textContent = ""; steps[i]();
    tabs.forEach((b, k) => { b.classList.toggle("on", k === i); b.setAttribute("aria-selected", k === i); });
    q(".mh-num").textContent = i + 1;
    host.querySelectorAll(".mh-txt > div").forEach((d, k) => d.classList.toggle("on", k === i));
    if (auto && seen) next = setTimeout(() => go(i + 1), dur[i] + 2500);
  }
  tabs.forEach((b, k) => (b.onclick = () => go(k)));
  q('[data-k="prev"]').onclick = () => go(i - 1);
  q('[data-k="next"]').onclick = () => go(i + 1);
  q('[data-k="again"]').onclick = () => go(i);
  q('[data-k="play"]').onclick = () => { auto = !auto; setPlay(); go(i); };
  setPlay();
  go(0);
  // 捲到看得到時才開始播，看不到就停（收合的段落裡也不會在背景跑）
  const io = new IntersectionObserver(([e]) => {
    if (e.isIntersecting && !seen) { seen = true; go(i); }
    else if (!e.isIntersecting && seen) { seen = false; timers.forEach(clearTimeout); clearTimeout(next); }
  }, { threshold: 0.35 });
  io.observe(S);
};
