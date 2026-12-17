/* 黑糖光譜網頁：工具（Q3 生成、Q2 判定）與報告區塊。運算在 engine.js；資料在 data/*.js（由 build/export_web_data.py 匯出）。 */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, attrs = {}, html) => {
    const e = document.createElement(tag);
    for (const k in attrs) {
      if (k === "class") e.className = attrs[k];
      else if (k === "style") e.style.cssText = attrs[k];
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    if (html !== undefined) e.innerHTML = html;
    return e;
  };
  const C = window.CONTENT, R = window.REPORT;
  const pct = (v, d = 0) => `${(v * 100).toFixed(d)}%`;
  const f2 = (v) => v.toFixed(2);
  const mse = (v) => (v < 0.0001 ? "< 0.0001" : v.toFixed(4));
  const GROUPS = ["A", "C", "M", "R", "V", "W", "Y"];
  const gcol = (g) => (GROUPS.includes(g) ? `var(--g${g})` : "var(--ink-3)");
  const groupOf = (p) => (/^[A-Z]/.test(p) ? p[0] : "");
  const glossMap = {};
  C.glossary.forEach((g) => g.items.forEach((it) => (glossMap[it.k] = it)));
  const term = (k, txt) => `<span class="t" data-g="${k}" tabindex="0">${txt || glossMap[k].t}</span>`;

  // 產品色：同組內依名稱排序給不同深淺（組別色與報告圖相同）
  function productColor(p, all) {
    const g = groupOf(p);
    const same = [...new Set(all.filter((x) => groupOf(x) === g))].sort();
    const k = same.indexOf(p), mix = [100, 62, 40, 26][Math.min(k, 3)];
    return mix === 100 ? gcol(g) : `color-mix(in oklab, ${gcol(g)} ${mix}%, #fff)`;
  }

  // ================================================================ 熱力圖（pcolormesh shading=nearest + 等高線）
  const Q3 = Engine.unpack(window.Q3DATA, 32);
  const NC = Q3.dls.length, NL = Q3.ex.length;
  const LEVELS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

  function marching(S, level) {
    const segs = [];
    const v = (i, c) => S[c * NL + i];
    const lerp = (a, b) => (level - a) / (b - a);
    for (let c = 0; c < NC - 1; c++)
      for (let i = 0; i < NL - 1; i++) {
        const a = v(i, c), b = v(i + 1, c), d = v(i + 1, c + 1), e = v(i, c + 1);   // 左下、右下、右上、左上
        const idx = (a > level) | ((b > level) << 1) | ((d > level) << 2) | ((e > level) << 3);
        if (idx === 0 || idx === 15) continue;
        const B = [i + lerp(a, b), c], Rr = [i + 1, c + lerp(b, d)], T = [i + lerp(e, d), c + 1], L = [i, c + lerp(a, e)];
        const center = (a + b + d + e) / 4 > level;
        const map = {
          1: [[L, B]], 2: [[B, Rr]], 3: [[L, Rr]], 4: [[Rr, T]], 6: [[B, T]], 7: [[L, T]], 8: [[T, L]],
          9: [[T, B]], 11: [[T, Rr]], 12: [[Rr, L]], 13: [[Rr, B]], 14: [[B, L]],
          5: center ? [[L, T], [B, Rr]] : [[L, B], [Rr, T]],
          10: center ? [[B, L], [T, Rr]] : [[B, Rr], [T, L]],
        };
        map[idx].forEach((s) => segs.push(s));
      }
    return segs;
  }

  class Heat {
    constructor(host, onHover, opts = {}) {
      this.host = host; this.S = null; this.onHover = onHover;
      this.lut = opts.lut || Q3.viridis; this.vmin = opts.vmin ?? 0; this.vmax = opts.vmax ?? 1;
      host.innerHTML = "";
      this.plot = el("div", { class: "plot" });
      this.cv = el("canvas", { class: "img", width: NL, height: NC });
      this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      this.svg.setAttribute("class", "ov");
      this.cross = el("div", { class: "cross" });
      this.plot.append(this.cv, this.svg, this.cross);
      this.emptyBox = el("div", { class: "empty-map" });
      host.append(this.plot, this.emptyBox);
      [200, 250, 300, 350, 400, 450, 500, 550].forEach((x) => {
        const p = ((x - Q3.ex[0]) / (Q3.ex[1] - Q3.ex[0]) + 0.5) / NL;
        host.append(el("span", { class: "ax ax-x", style: `left: calc(40px + (100% - 40px) * ${p})` }, x));
      });
      [25, 75, 125, 175, 225].forEach((y) => {
        const p = 1 - ((y - Q3.dls[0]) / (Q3.dls[1] - Q3.dls[0]) + 0.5) / NC;
        host.append(el("span", { class: "ax ax-y", style: `top: calc((100% - 26px) * ${p})` }, y));
      });
      host.append(el("span", { class: "ax-title-x" }, "Ex (nm)"));
      new ResizeObserver(() => this.drawContours()).observe(this.plot);
      this.plot.addEventListener("mousemove", (ev) => {
        const r = this.plot.getBoundingClientRect();
        const i = Math.min(NL - 1, Math.max(0, Math.floor(((ev.clientX - r.left) / r.width) * NL)));
        const c = Math.min(NC - 1, Math.max(0, NC - 1 - Math.floor(((ev.clientY - r.top) / r.height) * NC)));
        this.onHover && this.onHover(i, c);
      });
      this.plot.addEventListener("mouseleave", () => this.onHover && this.onHover(null));
      this.empty("—");
    }
    empty(msg) { this.S = null; this.emptyBox.style.display = ""; this.emptyBox.textContent = msg; this.plot.style.visibility = "hidden"; }
    draw(S, contours = true) {
      this.S = S; this.emptyBox.style.display = "none"; this.plot.style.visibility = "";
      const ctx = this.cv.getContext("2d"), img = ctx.createImageData(NL, NC);
      for (let c = 0; c < NC; c++)
        for (let i = 0; i < NL; i++) {
          const v = Math.min(1, Math.max(0, (S[c * NL + i] - this.vmin) / (this.vmax - this.vmin)));
          const col = this.lut[Math.round(v * 255)], o = ((NC - 1 - c) * NL + i) * 4;
          img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
        }
      ctx.putImageData(img, 0, 0);
      this.withContours = contours;
      this.drawContours();
    }
    drawContours() {
      const svg = this.svg;
      svg.innerHTML = "";
      if (!this.S || !this.withContours) return;
      const W = this.plot.clientWidth, H = this.plot.clientHeight;
      const px = (p) => [((p[0] + 0.5) / NL) * W, (1 - (p[1] + 0.5) / NC) * H];
      let out = "";
      const placed = [];
      LEVELS.forEach((lv) => {
        const segs = marching(this.S, lv);
        if (!segs.length) return;
        let d = "";
        segs.forEach(([p, q]) => { const a = px(p), b = px(q); d += `M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`; });
        out += `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width=".8"/>`;
        if (segs.length > 4) {
          const mids = segs.map(([p, q]) => px([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]));
          const cx = mids.reduce((s, m) => s + m[0], 0) / mids.length, cy = mids.reduce((s, m) => s + m[1], 0) / mids.length;
          const cand = mids.filter((m) => m[0] > 16 && m[0] < W - 16 && m[1] > 10 && m[1] < H - 8)
            .sort((a, b) => ((a[0] - cx) ** 2 + (a[1] - cy) ** 2) - ((b[0] - cx) ** 2 + (b[1] - cy) ** 2));
          const spot = cand.find((m) => placed.every((q) => (q[0] - m[0]) ** 2 + (q[1] - m[1]) ** 2 > 44 * 44));
          if (spot) {
            placed.push(spot);
            out += `<text x="${spot[0]}" y="${spot[1] + 3}" text-anchor="middle" font-size="9.5" font-family="IBM Plex Mono, monospace" fill="#fff" stroke="rgba(0,0,0,.5)" stroke-width="2.4" paint-order="stroke">${lv.toFixed(2)}</text>`;
          }
        }
      });
      svg.innerHTML = out;
    }
    mark(i, c) {
      if (i === null || !this.S) { this.cross.style.display = "none"; return; }
      this.cross.style.display = "block";
      this.cross.style.left = `${((i + 0.5) / NL) * 100}%`;
      this.cross.style.top = `${(1 - (c + 0.5) / NC) * 100}%`;
    }
  }

  function colorbar(id, lut) {
    const cv = $(id), ctx = cv.getContext("2d"), img = ctx.createImageData(256, 1);
    lut.forEach((c, i) => img.data.set([c[0], c[1], c[2], 255], i * 4));
    ctx.putImageData(img, 0, 0);
  }
  colorbar("#cbar", Q3.viridis);
  colorbar("#cbar-diff", Q3.rdbu);

  // ================================================================ Q3 生成工具
  const q3 = { model: null, cond: null, name: null, seed: Math.floor(Math.random() * 10000), busy: false };
  const hover = (i, c) => {
    [genMap, realMap, diffMap].forEach((m) => m.mark(i, c));
    if (i === null) { $("#q3-readout").textContent = "滑鼠移到圖上可讀數值"; return; }
    const g = genMap.S ? genMap.S[c * NL + i].toFixed(3) : "—", r = realMap.S ? realMap.S[c * NL + i].toFixed(3) : "—";
    const d = diffMap.S ? ` · 差（生成 − ${q3.cmpLabel}）${diffMap.S[c * NL + i] >= 0 ? "+" : ""}${diffMap.S[c * NL + i].toFixed(3)}` : "";
    $("#q3-readout").textContent = `Ex ${Q3.ex[i]} nm · Δλ ${Q3.dls[c]} nm · 生成 ${g} · 右圖真實平均 ${r}${d}`;
  };
  const genMap = new Heat($("#heat-gen"), hover), realMap = new Heat($("#heat-real"), hover);
  const diffMap = new Heat($("#heat-diff"), hover, { lut: Q3.rdbu, vmin: -0.2, vmax: 0.2 });
  genMap.empty("按「生成光譜」");

  function sameCond(a, b) { return a.length === b.length && a.every((v, i) => v === b[i]); }
  function q3Info() {
    const m = q3.model;
    const same = m.products.filter((p) => p.n > 0 && sameCond(p.cond, q3.cond)).map((p) => p.name);
    let realNames, n = 0;
    const sum = new Float64Array(NC * NL);
    if (q3.name) realNames = [q3.name];
    else realNames = same;
    realNames.forEach((p) => {
      const r = Q3.real[p];
      if (!r || !r.n) return;
      for (let k = 0; k < sum.length; k++) sum[k] += r.sum[k];
      n += r.n;
    });
    const mean = n ? sum.map((v) => v / n) : null;
    return { same, mean, n, realLabel: q3.name || same.join("、") };
  }
  const condText = (m, c) => m.cond_cols.map((k, i) => (c[i] ? `${k}=${c[i]}` : null)).filter(Boolean).join("、") || "全部 0";

  function q3Render() {
    const m = q3.model, info = q3Info();
    // 模型按鈕
    $("#q3-models").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.m === m.name));
    $("#q3-model-hint").textContent = C.q3models[m.name].hint;
    // 產品
    const box = $("#q3-products");
    box.innerHTML = "";
    GROUPS.forEach((g) => {
      const ps = m.products.filter((p) => groupOf(p.name) === g);
      if (!ps.length) return;
      const row = el("div", { class: "chip-row" }, `<span class="g">${g}</span>`);
      ps.forEach((p) => {
        const b = el("button", { class: "chip", style: `--gc:${gcol(g)}`, title: condText(m, p.cond) }, p.name);
        if (q3.name === p.name) b.classList.add("on");
        else if (sameCond(p.cond, q3.cond)) b.classList.add("same");
        b.onclick = () => { q3.name = p.name; q3.cond = p.cond.slice(); q3Render(); };
        row.append(b);
      });
      box.append(row);
    });
    // 條件開關
    const grid = $("#q3-conds");
    grid.innerHTML = "";
    m.cond_cols.forEach((k, i) => {
      const max = Math.max(1, ...m.products.map((p) => p.cond[i]));
      const opts = Array.from({ length: max + 1 }, (_, v) => v);
      const cell = el("div", { class: "cond" + (q3.cond[i] ? " on" : "") }, `<span>${k}</span>`);
      const sw = el("div", { class: "sw" });
      opts.forEach((v) => {
        const b = el("button", { class: q3.cond[i] === v ? "on" : "", "aria-label": `${k} = ${v}` }, v);
        b.onclick = () => { q3.cond[i] = v; q3.name = null; q3Render(); };
        sw.append(b);
      });
      cell.append(sw);
      grid.append(cell);
    });
    // 狀態
    const st = $("#q3-status");
    if (info.same.length) {
      st.className = "status";
      st.innerHTML = `條件 <b>[${q3.cond.join(" ")}]</b>（${condText(m, q3.cond)}）<br>訓練資料中同條件：<b>${info.same.join("、")}</b>` +
        (info.same.length > 1 ? `<br>${term("same", "模型只看條件")}，這幾個產品生成的是同一個分布。` : "");
    } else {
      st.className = "status warn";
      st.innerHTML = `條件 <b>[${q3.cond.join(" ")}]</b>（${condText(m, q3.cond)}）<br>訓練資料沒有這個條件組合：結果是模型${term("extrap", "外插")}的，可信度較低。`;
    }
    // 真實平均
    if (info.mean) { realMap.draw(info.mean); $("#q3-real-cap").textContent = `真實平均：${info.realLabel}（n=${info.n}）`; }
    else { realMap.empty("沒有可用的真實光譜可以比較"); $("#q3-real-cap").textContent = "真實平均"; }
    $("#q3-seed").value = q3.seed;
    bindTerms(st);
  }

  function q3Generate() {
    if (q3.busy) return;
    q3.busy = true;
    const btn = $("#q3-go");
    btn.disabled = true; btn.textContent = "生成中…";
    const m = q3.model, cond = q3.cond.slice(), seed = q3.seed, info = q3Info();
    setTimeout(() => {
      const noise = Engine.gaussian(Engine.mulberry32(seed));
      const frames = [];
      const z = Engine.sampleLatent(Q3, m, cond, noise, (step, x0) => {
        if (step % 40 === 39 || step < 40 && step % 8 === 0) frames.push([step, Float64Array.from(x0)]);
      });
      const S = Engine.decodeSpectrum(Q3, z);
      $("#q3-title").textContent = `條件 [${cond.join(" ")}]（${condText(m, cond)}）`;
      $("#q3-sub").textContent = info.same.length
        ? `模型 ${m.name}｜訓練資料中同條件：${info.same.join("、")}｜顏色 = 前處理後強度 log(1+x)/最大值`
        : `模型 ${m.name}｜訓練資料沒有這個條件組合，結果是模型外插的，可信度較低`;
      $("#q3-gen-cap").textContent = `生成（seed=${seed}，單一條）`;
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      let k = 0;
      const tick = () => {
        if (reduce || k >= frames.length) {
          genMap.draw(S);
          $("#q3-step").textContent = "完成：t = 0";
          q3.last = { S, m, cond, name: q3.name, seed };
          q3.cmp = "cond";
          q3Errors();
          btn.disabled = false; btn.textContent = "生成光譜"; q3.busy = false;
          return;
        }
        const [step, x0] = frames[k++];
        genMap.draw(Engine.decodeSpectrum(Q3, Engine.toLatent(m, x0)), false);
        $("#q3-step").textContent = `去噪中：t = ${step}（模型此刻估計的光譜）`;
        setTimeout(() => requestAnimationFrame(tick), 34);
      };
      tick();
    }, 30);
  }

  // ---------------------------------------------------------------- 誤差比對（定義同 analyze.py 的 光譜MSE_生成，但只有這 1 條）
  const fmtMse = (v) => (v < 0.0001 ? v.toExponential(1) : v.toFixed(4));
  function q3Errors() {
    const L = q3.last, box = $("#q3-err");
    if (!L) return;
    box.hidden = false;
    const groups = L.m._groups || (L.m._groups = Engine.conditionMeans(Q3, L.m));
    const key = L.cond.join(" ");
    const table = R.q3[L.m.name] || [];
    const labelOf = (g) => (table.find((r) => r["條件值"] === g.cond.join(" ")) || {})["條件"] || g.products.join("/");
    const own = groups.find((g) => g.cond.join(" ") === key);
    const row = table.find((r) => r["條件值"] === key);
    // 比對對象：同條件平均（報告定義）或右圖那個產品的平均
    const showProduct = own && L.name && own.products.length > 1;
    const seg = $("#q3-cmp");
    seg.innerHTML = "";
    if (own) {
      const opts = [["cond", `同條件平均 ${labelOf(own)}（報告的算法）`]];
      if (showProduct) opts.push(["prod", `只比 ${L.name}`]);
      opts.forEach(([k, t]) => {
        const b = el("button", { class: q3.cmp === k ? "on" : "" }, t);
        b.onclick = () => { q3.cmp = k; q3Errors(); };
        seg.append(b);
      });
    }
    $("#q3-err-what").textContent = `比的是剛生成的這一張（${L.m.name}，seed=${L.seed}）`;
    if (!own) {
      diffMap.empty("訓練資料沒有這個條件組合，沒有真實光譜可以相減");
      q3.cmpLabel = "";
      $("#q3-err-mse").innerHTML = `<div class="rk">② 誤差多大（MSE）</div><p class="err-say">這個條件是模型${term("extrap", "外插")}的，訓練資料裡沒有同條件的真實光譜，所以算不出誤差。下面③可以看它最像哪個條件的真實平均。</p>`;
    } else {
      let target, tLabel;
      if (q3.cmp === "prod" && showProduct) {
        const r = Q3.real[L.name]; target = r.sum.map((v) => v / r.n); tLabel = `${L.name}（n=${r.n}）`;
      } else { target = own.mean; tLabel = `${labelOf(own)}（n=${own.n}）`; }
      q3.cmpLabel = tLabel.replace(/（.*/, "");
      const D = new Float64Array(L.S.length);
      for (let k = 0; k < D.length; k++) D[k] = L.S[k] - target[k];
      diffMap.draw(D, false);
      const v = Engine.mse(L.S, target);
      const refs = q3.cmp === "cond" && row ? [
        { k: "mse_real", t: "同條件真實彼此差異", v: row["光譜MSE_真實"], c: "#9fd3be" },
        { k: "mse_gen", t: "報告：100 條生成的平均", v: row["光譜MSE_生成"], c: "#bba996" },
        { k: "mse_near", t: "和最近的其他條件差多少", v: row["光譜MSE_最近他群"], c: "#f2a59d" },
      ] : [];
      let say;
      if (refs.length) {
        const [real, gen, near] = refs.map((r) => r.v);
        say = v <= real ? `比同條件真實光譜彼此的差異還小，<b>非常像</b>。`
          : near <= real ? `比同條件真實光譜彼此的差異大。注意這個條件的<b>真實光譜本來就和最近的其他條件分不太開</b>（其他條件的差距 ${fmtMse(near)} ≤ 自己內部差異 ${fmtMse(real)}），所以③排名不一定第 1。`
          : v <= near ? `比同條件真實光譜彼此的差異大，但<b>仍比最近的其他條件更接近自己的條件</b>。`
          : `<b>超過和最近其他條件的差距</b>：這一張比別的條件的平均還不像自己的條件。`;
        say += `報告裡同條件 100 條的平均是 ${fmtMse(gen)}，這一張${v <= gen ? "比平均好" : "比平均差"}；單一條本來就會上下浮動，可以換幾個 seed 看看。`;
      } else {
        say = `這是和 ${tLabel} 一個產品比的結果；報告的數字是和同條件全部產品的平均比，切回「同條件平均」才能直接對照。`;
      }
      // 對數尺度：1e-6 ～ 1e-1
      const W = 380, x = (u) => 10 + ((Math.log10(Math.max(u, 1e-6)) + 6) / 5) * (W - 20);
      let svg = `<svg class="err-scale" viewBox="0 0 ${W} 48">`;
      svg += `<line x1="10" x2="${W - 10}" y1="26" y2="26" stroke="var(--dk-line)" stroke-width="2"/>`;
      [-6, -5, -4, -3, -2, -1].forEach((e) => { svg += `<line x1="${x(10 ** e)}" x2="${x(10 ** e)}" y1="22" y2="30" stroke="var(--dk-ink-3)"/><text x="${x(10 ** e)}" y="44" text-anchor="middle">${e >= -4 ? (10 ** e).toFixed(-e) : "1e" + e}</text>`; });
      refs.forEach((r) => { svg += `<circle cx="${x(r.v)}" cy="26" r="5" fill="${r.c}" stroke="var(--dk-bg)" stroke-width="1.5"/>`; });
      svg += `<circle cx="${x(v)}" cy="26" r="7.5" fill="var(--caramel)" stroke="var(--dk-bg)" stroke-width="2"/><text x="${x(v)}" y="11" text-anchor="middle" style="fill:var(--caramel);font-weight:600">這一張</text></svg>`;
      if (refs.length) svg += `<ul class="err-legend">${refs.map((r) => `<li><i style="background:${r.c}"></i>${term(r.k, r.t)}<b>${fmtMse(r.v)}</b></li>`).join("")}</ul>`;
      $("#q3-err-mse").innerHTML = `<div class="rk">② 誤差多大：${term("mse_gen", "光譜MSE")}（和 ${tLabel} 比）</div>
        <div class="err-big">${fmtMse(v)}<small>越小越像</small></div>${svg}<p class="err-note">對數尺度：往左一格＝小 10 倍。</p>
        <p class="err-say">${say}</p>`;
    }
    // ③ 排名：和每個條件的真實平均比
    const ranked = groups.map((g) => ({ g, v: Engine.mse(L.S, g.mean) })).sort((a, b) => a.v - b.v);
    const top = ranked.slice(0, 3), ownRank = ranked.findIndex((r) => r.g === own) + 1;
    const vmax = Math.max(...top.map((r) => r.v));
    $("#q3-err-rank").innerHTML = `<div class="rk">③ 最像哪個條件的真實平均（共 ${groups.length} 個條件）</div>
      <ol class="rank">${top.map((r, i) => `<li class="${r.g === own ? "own" : ""}"><span class="no">${i + 1}</span><span class="nm" title="${r.g.products.join("、")}">${labelOf(r.g)}</span><span class="bar" style="width:${Math.max(4, (r.v / vmax) * 100)}%"></span><span class="v">${fmtMse(r.v)}</span></li>`).join("")}</ol>
      <p class="err-note">${own ? (ownRank === 1 ? "自己的條件排第 1：生成的光譜最像自己的條件。" : `自己的條件（${labelOf(own)}）排第 ${ownRank}。M、C、V、A、R 的真實光譜本來就彼此很像（報告 3.4 節），排第 1 的不一定是自己。`) : "這個條件沒有真實光譜，上面是它最像的已知條件。"}這裡用光譜逐點的 MSE 排名；報告的「落在正確群比例」是在 latent 空間算的，兩者不同。</p>`;
    bindTerms(box);
  }

  function q3Init() {
    const order = ["balanced", "refined_v2", "detailed", "more_detailed"];
    const box = $("#q3-models");
    order.forEach((n) => {
      const m = Q3.models.find((x) => x.name === n), meta = C.q3models[n];
      const b = el("button", { "data-m": n }, `${meta.label}${meta.tag ? `<em>${meta.tag}</em>` : ""}`);
      b.onclick = () => {
        const prevName = q3.name;
        q3.model = m;
        const p = m.products.find((x) => x.name === prevName) || m.products.find((x) => x.name === "M3");
        q3.name = p.name; q3.cond = p.cond.slice();
        q3Render();
      };
      box.append(b);
    });
    q3.model = Q3.models.find((x) => x.name === "balanced");
    const p = q3.model.products.find((x) => x.name === "M3");
    q3.name = p.name; q3.cond = p.cond.slice();
    $("#q3-seed").addEventListener("change", (e) => { q3.seed = Math.max(0, Math.floor(+e.target.value || 0)); });
    $("#q3-dice").onclick = () => { q3.seed = Math.floor(Math.random() * 10000); $("#q3-seed").value = q3.seed; };
    $("#q3-go").onclick = q3Generate;
    q3Render();
    q3Generate();
  }

  // ================================================================ Q2 判定工具
  const EX = Engine.unpack(window.Q2EXAMPLES, 64);
  const q2 = { picks: new Set(["U7"]), file: null, fileName: "", Q2: null };
  const loadScript = (src) => new Promise((ok, bad) => { const s = el("script", { src }); s.onload = ok; s.onerror = () => bad(new Error(`載入 ${src} 失敗`)); document.body.append(s); });

  function q2Init() {
    const box = $("#q2-examples");
    [...new Set(EX.spectra.map((s) => Engine.parseName(s.name).product))].forEach((u) => {
      const b = el("button", { class: q2.picks.has(u) ? "on" : "" }, u);
      b.onclick = () => {
        q2.file = null; $("#q2-file-name").textContent = "";
        q2.picks.has(u) ? q2.picks.delete(u) : q2.picks.add(u);
        b.classList.toggle("on", q2.picks.has(u));
      };
      box.append(b);
    });
    const drop = $("#q2-drop"), input = $("#q2-file");
    drop.onclick = () => input.click();
    drop.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } };
    input.onchange = () => input.files[0] && q2ReadFile(input.files[0]);
    ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("drag"); }));
    ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("drag"); }));
    drop.addEventListener("drop", (e) => e.dataTransfer.files[0] && q2ReadFile(e.dataTransfer.files[0]));
    $("#q2-go").onclick = q2Run;
  }

  async function q2ReadFile(f) {
    const out = $("#q2-out");
    try {
      if (!window.XLSX) await loadScript("vendor/xlsx.full.min.js");
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      const sheets = wb.SheetNames.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) }));
      const got = Engine.readSheets(sheets);
      if (got.dls.join() !== EX.dls.join() || got.ex.length !== EX.ex.length || got.ex.some((v, i) => Math.abs(v - EX.ex[i]) > 1e-9))
        throw new Error(`Δλ 或 Ex 和訓練資料不同：讀到 Δλ ${got.dls.length} 個、Ex ${got.ex.length} 點；需要 Δλ ${EX.dls.join("、")}（${EX.dls.length} 個）與 Ex 200–550 每 2 nm（${EX.ex.length} 點）`);
      q2.file = got.spectra; q2.fileName = f.name;
      q2.picks.clear(); $("#q2-examples").querySelectorAll("button").forEach((b) => b.classList.remove("on"));
      const nS = new Set(got.spectra.map((s) => s.product)).size;
      $("#q2-file-name").textContent = `${f.name}：${got.spectra.length} 條光譜、${nS} 個樣品`;
    } catch (e) {
      q2.file = null; $("#q2-file-name").textContent = "";
      out.innerHTML = ""; out.append(el("p", { class: "msg err" }, `讀不了這個檔：${e.message}`));
    }
  }

  async function q2Run() {
    const out = $("#q2-out"), btn = $("#q2-go");
    let spectra;
    if (q2.file) spectra = q2.file;
    else {
      spectra = EX.spectra.filter((s) => q2.picks.has(Engine.parseName(s.name).product))
        .map((s) => Object.assign(Engine.parseName(s.name), { raw: s.raw }));
      if (!spectra.length) { out.innerHTML = '<p class="msg warn">先選一個範例，或上傳 xlsx。</p>'; return; }
    }
    btn.disabled = true;
    try {
      if (!q2.Q2) {
        btn.textContent = "載入模型中…";
        $("#q2-load-hint").textContent = "載入 15 個 AE 模型（約 20 MB）…";
        await loadScript("data/q2.js");
        q2.Q2 = Engine.unpack(window.Q2DATA, 32);
        $("#q2-load-hint").textContent = `已載入 ${q2.Q2.runs.length} 個模型（3 折 × 5 seeds），門檻百分位 ${q2.Q2.thr_pct}%。`;
      }
      btn.textContent = "判定中…";
      await new Promise((r) => setTimeout(r, 30));
      const rows = Engine.q2Predict(q2.Q2, spectra);
      const { prim, spec } = Engine.q2Tables(rows, q2.Q2.group_of);
      q2Show(prim, spec, spectra, !q2.file);
    } catch (e) {
      out.innerHTML = ""; out.append(el("p", { class: "msg err" }, `判定失敗：${e.message}`));
    } finally {
      btn.disabled = false; btn.textContent = "開始判定";
    }
  }

  function gauge(v) {
    const pos = Math.min(v, 2) / 2 * 100;
    return `<div class="gauge"><span class="one"></span><span class="dot" style="left:${pos}%"></span>${v > 2 ? '<span class="over">&gt; 2</span>' : ""}</div>`;
  }
  function voteBar(votes, total) {
    const ent = Object.entries(votes).sort((a, b) => b[1] - a[1]);
    const names = ent.map((e) => e[0]);
    return `<div class="vbar">${ent.map(([p, c]) => `<span style="width:${(c / total) * 100}%;background:${productColor(p, names)}" title="${p} ${c} 票"></span>`).join("")}</div>` +
      `<div class="vlegend">${ent.map(([p, c]) => `<span><i style="background:${productColor(p, names)}"></i>${p} ${pct(c / total)}</span>`).join("")}</div>`;
  }

  function q2Show(prim, spec, spectra, isExample) {
    const out = $("#q2-out");
    out.innerHTML = "";
    const seen = spectra.map((s) => s.spectrum).filter((s) => q2.Q2.train_spectra.includes(s));
    if (seen.length) out.append(el("p", { class: "msg warn" }, `注意：${seen.join("、")} 在部分 run 的訓練集裡，結果會偏樂觀，不能當成新樣品看。`));
    prim.forEach((p) => {
      const g = p["所屬組別"], far = p["距離/門檻 中位數"] > 1, bad = p["重建誤差/門檻 中位數"] > 1;
      let match = "";
      if (isExample) {
        const ref = R.u_assign.find((r) => r["產品"] === p["產品"]);
        const same = ref && ref["最終歸屬"] === p["最終歸屬"] && ref["投票一致率"].toFixed(4) === p["投票一致率"].toFixed(4) &&
          f2(ref["距離/門檻 中位數"]) === f2(p["距離/門檻 中位數"]) && f2(ref["重建誤差/門檻 中位數"]) === f2(p["重建誤差/門檻 中位數"]);
        match = ref ? `<span class="match${same ? "" : " no"}">${same ? "和 Q2 報告（u_assign.csv）相同" : "和 Q2 報告的數字不同"}</span>` : "";
      }
      const specRows = spec.filter((s) => s["產品"] === p["產品"]);
      const card = el("article", { class: "rcard" }, `
        <div class="rhead">
          <div><div class="rname">${p["產品"]} · ${p["票數"]} 票</div>
          <div class="rverdict">最像 ${p["最終歸屬"]}<span class="gtag" style="background:${gcol(g)}">${g} 組</span></div></div>
          ${match}
        </div>
        <div class="rgrid">
          <div><div class="rk">① ${term("votes", "得票率")}</div><div class="rv">${pct(p["投票一致率"])}<small>第二近：${p["第二近群"]}</small></div>${voteBar(p.votes, p["票數"])}</div>
          <div><div class="rk">② ${term("ratio", "距離 ÷ 門檻")}</div><div class="rv ${far ? "far" : ""}">${f2(p["距離/門檻 中位數"])}<small>${far ? "偏遠" : "在範圍內"}</small></div>${gauge(p["距離/門檻 中位數"])}
            <div class="rnote">${far ? "最像它，但比 95% 的已知新包還遠，結論要保留" : "和已知產品的新一包差不多近"}</div></div>
          <div><div class="rk">③ ${term("recon", "重建誤差")} ÷ 門檻</div><div class="rv ${bad ? "badrec" : ""}">${f2(p["重建誤差/門檻 中位數"])}<small>latent 可信度${bad ? "低" : "高"}</small></div>${gauge(p["重建誤差/門檻 中位數"])}
            <div class="rnote">${bad ? "程式不熟這條光譜，位置較不可信" : "程式還原得好"}</div></div>
        </div>
        <div class="rfoot"><span>各包判定 <b>${p["各包最終判定"]}</b></span><span>${term("conf", "相對信心")} <b>${pct(p["相對信心"])}</b></span><span>超出範圍比例 <b>${pct(p["超出範圍比例"])}</b></span></div>
        <details><summary>每一包的結果</summary>
          <table><tr><th>光譜</th><th>判給</th><th>得票率</th><th>距離÷門檻</th><th>重建誤差÷門檻</th></tr>
          ${specRows.map((s) => `<tr><td>${s["光譜"]}</td><td>${s["最終歸屬"]}</td><td>${pct(s["投票一致率"])}</td><td class="${s["距離/門檻 中位數"] > 1 ? "far" : ""}">${f2(s["距離/門檻 中位數"])}</td><td class="${s["重建誤差/門檻 中位數"] > 1 ? "badrec" : ""}">${f2(s["重建誤差/門檻 中位數"])}</td></tr>`).join("")}
          </table></details>`);
      out.append(card);
    });
    bindTerms(out);
  }

  // ================================================================ Q2 報告
  // U 一覽的開票動畫：捲到時，45 票照真實順序（第 1–15 次訓練 × 3 包，report.js 的 u_vote_seq）一票一票投進色條，開完才亮出結果
  function voteAnim(board) {
    if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rows = [...board.querySelectorAll(".urow")];
    const reset = (row) => {
      row.classList.add("counting");
      row.querySelectorAll(".vbar span").forEach((x) => { x.dataset.w = x.style.width; x.style.width = "0%"; });
      const cap = row.querySelector(".u-votes .cap");
      cap.dataset.t = cap.dataset.t || cap.textContent;
      cap.textContent = `開票 0 / ${row._vote.total}`;
    };
    const run = (row, delay) => {
      const { seq, total } = row._vote, cap = row.querySelector(".u-votes .cap"), cnt = {};
      const seg = Object.fromEntries([...row.querySelectorAll(".vbar span")].map((x) => [x.dataset.p, x]));
      const step = Math.max(18, 1400 / seq.length);
      seq.forEach(([fold, seed, , p], k) => setTimeout(() => {
        cnt[p] = (cnt[p] || 0) + 1;
        seg[p].style.width = `${(cnt[p] / total) * 100}%`;
        cap.textContent = `開票 ${k + 1} / ${total} · 第 ${(fold - 1) * 5 + seed + 1} 次訓練`;
        if (k === seq.length - 1) setTimeout(() => {
          Object.values(seg).forEach((x) => { x.style.width = x.dataset.w; });
          cap.textContent = cap.dataset.t;
          row.classList.remove("counting");
          row.classList.add("decided");
          setTimeout(() => row.classList.remove("decided"), 700);
        }, 250);
      }, delay + k * step));
    };
    rows.forEach(reset);
    $("#u-replay").onclick = () => {
      io.disconnect();
      rows.forEach((r) => { r.querySelectorAll(".vbar span").forEach((x) => { x.style.width = x.dataset.w; }); reset(r); });
      rows.forEach((r, k) => run(r, 200 + k * 160));
    };
    const io = new IntersectionObserver((ents) => ents.forEach((en) => {
      if (!en.isIntersecting) return;
      io.unobserve(en.target);
      const sib = [...en.target.parentElement.children];
      run(en.target, 250 + sib.indexOf(en.target) * 220);
    }), { threshold: 0.6 });
    rows.forEach((r) => io.observe(r));
  }

  function q2Report() {
    const oof = R.oof[0], ua = (u) => R.u_assign.find((r) => r["產品"] === u);
    const u8 = ua("U8"), u3 = ua("U3"), u6 = ua("U6"), u7 = ua("U7");
    $("#q2-cards").innerHTML = `
      <div class="tc"><div class="n">01 · 方法準不準</div><div class="big">${pct(oof["Accuracy"], 1)}<small>${term("acc", "猜對率")}</small></div>
        <h4>藏起已知產品的一包考它；正確答案在前兩名 ${pct(oof["Top-2 Accuracy"], 0)}</h4>
        <p>猜錯時多半猜成同組的兄弟產品（M1 ↔ M2、M8 → M6、V2 → V3、A2 → A1）。</p></div>
      <div class="tc"><div class="n">02 · 有把握</div><div class="big">U8 → ${u8["最終歸屬"]}<small>${pct(u8["投票一致率"])}</small></div>
        <h4>U3 → ${u3["最終歸屬"]}（${pct(u3["投票一致率"])}）、U6 → ${u6["最終歸屬"]}（${pct(u6["投票一致率"])}）</h4>
        <p>U8 的${term("ratio", "距離 ÷ 門檻")}只有 ${f2(u8["距離/門檻 中位數"])}，3 包一致，是所有 U 中最確定的一個。</p></div>
      <div class="tc"><div class="n">03 · 要保留</div><div class="big">U7 ≈ ${u7["最終歸屬"]}?<small>${term("far", "偏遠")} ${f2(u7["距離/門檻 中位數"])} 倍</small></div>
        <h4>可能是 C 組附近的新產品</h4>
        <p>U7 有 ${pct(u7["投票一致率"])} 判給 ${u7["最終歸屬"]}，但離得很遠，重建誤差也是門檻的 ${f2(u7["重建誤差/門檻 中位數"])} 倍。U1、U4、U5 票分散，無法確定。</p></div>`;

    // U 一覽
    const board = $("#u-board");
    board.innerHTML = `<div class="u-tools"><button type="button" class="replay" id="u-replay">↻ 重新開票</button></div><div class="u-board-head"><span></span><span>U → 判給</span><span>45 票的分布</span><span>${term("ratio", "距離 ÷ 門檻")}（1 以上＝偏遠）</span><span></span></div>`;
    C.q2tiers.forEach((t) => {
      const tier = el("div", { class: `tier ${t.key}` }, `<div class="tier-head"><span class="bar"></span><b>${t.label}</b><span>${t.desc}</span></div>`);
      const rows = el("div", { class: "urows" });
      t.us.forEach((u) => {
        const a = ua(u), votes = R.u_votes[u], total = Object.values(votes).reduce((s, v) => s + v, 0);
        const ent = Object.entries(votes).sort((x, y) => y[1] - x[1]), names = ent.map((e) => e[0]);
        const dr = a["距離/門檻 中位數"], far = dr > 1;
        const specs = R.u_spec.filter((s) => s["產品"] === u);
        const row = el("div", { class: "urow" });
        row.innerHTML = `<button aria-expanded="false">
            <span class="u-id">${u}</span>
            <span class="u-to">→ ${a["最終歸屬"]}<small>${a["所屬組別"]} 組 · 第二近 ${a["第二近群"]}</small></span>
            <span class="u-votes"><div class="vbar">${ent.map(([p, c]) => `<span data-p="${p}" style="width:${(c / total) * 100}%;background:${productColor(p, names)}">${c / total >= 0.1 ? `${p} ${pct(c / total)}` : ""}</span>`).join("")}</div>
              <div class="cap">${total} 票 · 3 包：${a["各包最終判定"]}</div></span>
            <span class="u-dist"><div class="track"><span class="one"></span><span class="dot" style="left:${(Math.min(dr, 2) / 2) * 100}%;background:${far ? "var(--warn)" : "var(--ok)"}"></span></div>
              <div class="lab"><span class="${far ? "far" : ""}">${f2(dr)} ${far ? "偏遠" : "在範圍內"}</span><span>重建 ${f2(a["重建誤差/門檻 中位數"])}</span></div></span>
            <span class="chev">›</span></button>
          <div class="u-detail"><div class="u-inner"><p class="adv-text">${C.q2advice[u]}</p>
            <div class="tw"><table class="data"><tr><th>光譜</th><th>判給</th><th class="num">得票率</th><th class="num">相對信心</th><th class="num">距離÷門檻</th><th class="num">重建誤差÷門檻</th></tr>
            ${specs.map((s) => `<tr class="${s["距離/門檻 中位數"] > 1 ? "hl" : ""}"><td>${s["光譜"]}</td><td>${s["最終歸屬"]}</td><td class="num">${pct(s["投票一致率"])}</td><td class="num">${f2(s["相對信心"])}</td><td class="num">${f2(s["距離/門檻 中位數"])}</td><td class="num">${f2(s["重建誤差/門檻 中位數"])}</td></tr>`).join("")}
            </table></div></div></div>`;
        const btn = row.querySelector("button");
        btn.onclick = (e) => { if (e.target.closest(".t")) return; const o = row.classList.toggle("open"); btn.setAttribute("aria-expanded", o); };
        row._vote = { seq: R.u_vote_seq[u], total };
        rows.append(row);
      });
      tier.append(rows);
      board.append(tier);
    });
    const r3 = ua("R");
    board.append(el("p", { class: "note" }, `對照組 ${term("r3", "R3")}：${pct(r3["投票一致率"])} 判回 ${r3["最終歸屬"]}，距離÷門檻 ${f2(r3["距離/門檻 中位數"])}（在範圍內），代表方法能把同產品的光譜歸對；它的重建誤差是門檻的 ${f2(r3["重建誤差/門檻 中位數"])} 倍，和 q1_anomaly_ae.py 判它為異常一致。`));

    voteAnim(board);
    renderFigs($("#q2-figs"), C.q2figs);

    // 方法
    const sd = (k, d, p = true) => `${p ? pct(oof[k], d) : oof[k].toFixed(3)} ± ${p ? pct(oof[k + " sd"], d) : oof[k + " sd"].toFixed(3)}`;
    const thrs = Object.values(R.thr_by_seed);
    $("#q2-method").innerHTML = `
      <h5>白話版流程</h5>
      <div class="flow">${C.q2flow.map(([t, d]) => `<div><b>${t}</b><p>${d}</p></div>`).join("")}</div>
      <p>${C.q2flowNote}</p>
      <h5>${term("thr", "正常範圍（門檻）")}怎麼算</h5>
      <div id="q2-mahal"></div>
      <p>${C.q2whyOof}</p>
      <p class="note">5 次重新訓練的門檻（由 per_sample_results.csv 讀出）：${thrs.map((v) => v.toFixed(2)).join("、")}。</p>
      <h5>範圍計算範例（報告 3.6 節：門檻 4.21 那一次訓練）</h5>
      <div class="table-wrap"><table class="data"><tr><th>光譜</th><th>是什麼</th><th>最近的產品</th><th class="num">距離</th><th class="num">距離 ÷ 門檻</th><th>判給（註記）</th></tr>
      ${C.q2example.map((r) => `<tr class="${r[6] ? "hl" : ""}"><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td class="num">${r[3]}</td><td class="num">${r[4]}</td><td>${r[5]}</td></tr>`).join("")}</table></div>
      <p class="note">W3 也是已知產品，程式猜對了，但 W 的 3 包彼此差很多，距離超過門檻被標偏遠：偏遠不等於判錯。</p>
      <h5>驗證：認得出已知產品嗎？（${term("cv", "三折交叉驗證")}，資料 validation_oof.csv）</h5>
      <div class="table-wrap"><table class="data"><tr><th>${term("acc", "猜對率")}</th><th>${term("f1", "Macro F1")}</th><th>${term("top2", "前兩名有猜中")}</th><th>被標為偏遠</th><th>在範圍內的猜對率</th><th>偏遠者的猜對率</th><th>平均信心 猜對 / 猜錯</th></tr>
      <tr><td>${sd("Accuracy", 1)}</td><td>${sd("Macro F1", 3, false)}</td><td>${pct(oof["Top-2 Accuracy"], 1)}</td><td>${pct(oof["超出範圍比例"], 1)}</td><td>${pct(oof["範圍內 Accuracy"], 1)}</td><td>${pct(oof["超出範圍 Accuracy"])} ± ${pct(oof["超出範圍 Accuracy sd"])}</td><td>${f2(oof["相對信心(答對)"])} / ${f2(oof["相對信心(答錯)"])}</td></tr></table></div>
      <p class="note">± 後面是 5 次重新訓練之間的差異。被標偏遠約 5% 是設計使然（門檻取第 95 百分位）；偏遠者每次只有約 4 條（主要是 W 和 M8），猜對率只略低且很不穩定。</p>
      <h5>有沒有作弊（${term("leak", "資料洩漏")}檢查）</h5>
      <div class="table-wrap"><table class="data"><tr><th>檢查項目</th><th>結果</th></tr>${C.q2leak.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join("")}</table></div>`;
    // 門檻怎麼算：5 步動畫取代條列文字；說明文字仍是 C.q2threshold，門檻與考題條數取自專案資料
    window.MahalAnim($("#q2-mahal"), {
      steps: C.q2threshold.map((t) => t.split("：")),
      thr: thrs,
      n: oof["OOF 條數/seed"],
    });

    $("#q2-scope").innerHTML = `
      <h5>可以說 / 不能說</h5>
      <div class="can"><div class="h y">可以說</div><div class="h n">不能說</div>${C.q2can.map((r) => `<div>${r[0]}</div><div>${r[1]}</div>`).join("")}</div>
      <h5>限制</h5><ul>${C.q2limits.map((s) => `<li>${s}</li>`).join("")}</ul>
      <h5>後續可以做的事</h5><ul>${C.q2next.map((s) => `<li>${s}</li>`).join("")}</ul>`;
  }

  // ================================================================ Q3 報告
  function q3Report() {
    const T = R.q3, row = (m, c) => T[m].find((r) => r["條件"] === c);
    const b = T.balanced.filter((r) => r["條件"] !== "W" && r["條件"] !== "C1–C8").map((r) => r["光譜MSE_生成"]);
    const wB = row("balanced", "W")["光譜MSE_生成"], wM = row("more_detailed", "W")["光譜MSE_生成"];
    const c56 = row("detailed", "C5/C6")["落在正確群比例"], c5 = row("more_detailed", "C5")["落在正確群比例"], c6 = row("more_detailed", "C6")["落在正確群比例"];
    const wStd = row("balanced", "W");
    $("#q3-cards").innerHTML = `
      <div class="tc"><div class="n">01 · 大多數條件很像</div><div class="big">${Math.min(...b).toFixed(4)}–${Math.max(...b).toFixed(4)}<small>${term("mse_gen", "光譜MSE_生成")}</small></div>
        <h4>balanced：除了 W 和 C1–C8，其餘 ${b.length} 個條件都在這個範圍</h4>
        <p>AE 本身的還原誤差約 0.0002–0.0005，是生成光譜 MSE 的下限。</p></div>
      <div class="tc"><div class="n">02 · W 最難</div><div class="big">${wB.toFixed(4)} → ${wM.toFixed(4)}<small>W</small></div>
        <h4>條件分得越細（7 → 14 欄），樣本少的條件越差</h4>
        <p>W 真實只有 3 條、在 latent 空間離其他條件很遠；生成的分散度約為真實的 2 倍（${term("std", "生成std")} ${f2(wStd["生成std"])}、真實std ${f2(wStd["真實std"])}）。</p></div>
      <div class="tc"><div class="n">03 · 分開 C 組</div><div class="big">${f2(c56)} → ${f2(c5)} / ${f2(c6)}<small>${term("hit", "落在正確群比例")}</small></div>
        <h4>C5、C6 分開後各自能被辨認</h4>
        <p>但 C1/C4、C2/C3、C7 的真實光譜本來就和鄰近組幾乎一樣，拆開後仍分不出來。</p></div>`;

    // dot plot：W、Y 在各模型的光譜MSE_生成
    const models = [["balanced", "balanced", "s0"], ["balanced_seed1", "balanced", "s1"], ["detailed", "detailed", ""], ["more_detailed", "more_detailed", ""],
      ["refined_v2", "refined_v2", "s0"], ["refined_v2_seed1", "refined_v2", "s1"]];
    const colOf = { balanced: "var(--accent)", refined_v2: "var(--ok)", detailed: "var(--ink-3)", more_detailed: "var(--ink-3)" };
    const conds = ["W", "Y"], W = 1000, rowH = 30, top = 50, left = 168, panelW = (W - left - 30) / 2, gap = 30;
    let svg = `<svg viewBox="0 0 ${W} ${top + models.length * rowH + 40}" role="img" aria-label="W 與 Y 在各模型的光譜MSE_生成">`;
    models.forEach(([k, lab, s], i) => {
      const y = top + i * rowH + rowH / 2;
      svg += `<text class="lab" x="0" y="${y + 4}">${lab}${s ? ` <tspan fill="var(--ink-3)" font-size="11">${s === "s0" ? "seed 0" : "seed 1"}</tspan>` : ""}</text>`;
    });
    conds.forEach((c, ci) => {
      const x0 = left + ci * (panelW + gap), vals = models.map(([k]) => row(k, c)["光譜MSE_生成"]);
      const base = row("balanced", c)["光譜MSE_真實"], vmax = Math.max(...vals) * 1.08;
      const step = [0.001, 0.002, 0.0025, 0.005, 0.01].find((st) => vmax / st <= 5), max = Math.ceil(vmax / step) * step;
      const sx = (v) => x0 + (v / max) * (panelW - 50);
      svg += `<text class="lab" x="${x0}" y="14" font-weight="700">${c}<tspan fill="var(--ink-3)" font-weight="400" font-size="11.5">　真實 ${row("balanced", c)["真實條數"]} 條</tspan></text>`;
      for (let t = 0; t <= max + 1e-9; t += step) {
        svg += `<line class="grid" x1="${sx(t)}" x2="${sx(t)}" y1="${top - 6}" y2="${top + models.length * rowH}"/>`;
        svg += `<text x="${sx(t)}" y="${top + models.length * rowH + 16}" text-anchor="middle" font-size="11">${+t.toFixed(4)}</text>`;
      }
      svg += `<line x1="${sx(base)}" x2="${sx(base)}" y1="${top - 6}" y2="${top + models.length * rowH}" stroke="var(--ink)" stroke-dasharray="3 3"/>`;
      svg += `<text x="${sx(base) + 4}" y="${top - 12}" font-size="10.5" fill="var(--ink-2)">┆ MSE_真實 ${mse(base)}</text>`;
      models.forEach(([k, lab], i) => {
        const v = vals[i], y = top + i * rowH + rowH / 2;
        svg += `<line x1="${sx(0)}" x2="${sx(v)}" y1="${y}" y2="${y}" stroke="${colOf[lab]}" stroke-opacity=".35" stroke-width="2"/>`;
        svg += `<circle cx="${sx(v)}" cy="${y}" r="6" fill="${colOf[lab]}"/><text x="${sx(v) + 10}" y="${y + 4}" font-size="11.5">${v.toFixed(4)}</text>`;
      });
    });
    svg += "</svg>";
    $("#q3-dot").innerHTML = svg;
    const wb1 = row("balanced_seed1", "W")["光譜MSE_生成"];
    $("#q3-dot-note").innerHTML = `越左越好；虛線＝同條件真實光譜本來的差異（${term("mse_real", "MSE_真實")}）。balanced 只換 seed，W 就從 ${wB.toFixed(4)} 變 ${wb1.toFixed(4)}：只訓練一次時，2 倍以內的差異不能當成條件造成的。`;

    // 整體表（報告 3.1）
    const order = [["balanced", "balanced"], ["detailed", "detailed"], ["more_detailed", "more_detailed"], ["balanced_seed1", "balanced（seed 1）"], ["refined_v2", "refined_v2"], ["refined_v2_seed1", "refined_v2（seed 1）"]];
    const med = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
    const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    $("#q3-overall").innerHTML = `<table class="data"><tr><th>模型</th><th class="num">條件組數</th><th class="num">整體${term("hit", "落在正確群比例")}</th><th class="num">${term("mse_gen", "光譜MSE_生成")} 中位數</th><th class="num">${term("neg", "負值比例")}</th></tr>` +
      order.map(([k, lab]) => {
        const t = T[k];
        return `<tr class="${k === "balanced" ? "best" : ""}"><td>${lab}</td><td class="num">${t.length}</td><td class="num">${avg(t.map((r) => r["落在正確群比例"])).toFixed(3)}</td><td class="num">${med(t.map((r) => r["光譜MSE_生成"])).toFixed(4)}</td><td class="num">${pct(avg(t.map((r) => r["負值比例"])), 2)}</td></tr>`;
      }).join("") + "</table>";

    renderFigs($("#q3-figs"), C.q3figs);

    // C 組拆分
    const cRows = [["balanced", ["C1–C8"]], ["detailed", ["C1–C4", "C5/C6", "C7", "C8"]], ["more_detailed", ["C1/C4", "C2/C3", "C5", "C6", "C7", "C8"]],
      ["refined_v2", ["C2/C3", "C1/C4", "C5", "C6", "C7", "C8"]], ["refined_v2_seed1", ["C2/C3", "C1/C4", "C5", "C6", "C7", "C8"]]];
    $("#q3-csplit").innerHTML = `<div class="table-wrap"><table class="data"><tr><th>模型</th><th>C 組分法</th><th class="num">真實條數</th><th class="num">落在正確群比例</th><th class="num">MSE_生成</th><th class="num">${term("mse_real", "MSE_真實")}</th><th class="num">${term("mse_near", "MSE_最近他群")}</th></tr>` +
      cRows.map(([m, cs]) => cs.map((c) => { const r = row(m, c); return `<tr><td>${m.replace("_seed1", "（seed 1）")}</td><td>${c}</td><td class="num">${r["真實條數"]}</td><td class="num">${f2(r["落在正確群比例"])}</td><td class="num">${mse(r["光譜MSE_生成"])}</td><td class="num">${mse(r["光譜MSE_真實"])}</td><td class="num">${mse(r["光譜MSE_最近他群"])}</td></tr>`; }).join("")).join("") +
      `</table></div><p class="note">MSE_最近他群 比 MSE_真實 還小，表示這組和最近的其他組比組內差異還要接近。資料：各模型 analysis_table.csv。</p>
      <ul>${C.q3csplitNotes.map((s) => `<li>${s}</li>`).join("")}</ul>`;

    $("#q3-limits").innerHTML = `<h5>限制</h5><ul>${C.q3limits.map((s) => `<li>${s}</li>`).join("")}</ul><h5>建議</h5><ol>${C.q3advice.map((s) => `<li>${s}</li>`).join("")}</ol>`;
  }

  function renderFigs(box, figs) {
    box.innerHTML = "";
    figs.forEach((f) => {
      box.append(el("figure", { class: "fig" }, `<img src="${f.src}" alt="${f.title}">
        <figcaption><b>${f.title}</b><ul class="how">${f.how.map((h) => `<li>${h}</li>`).join("")}</ul></figcaption>`));
    });
  }

  // ================================================================ 名詞、圖片放大、分頁
  function glossary() {
    $("#gloss").innerHTML = C.glossary.map((g) => `<div><h4>${g.group}</h4><dl>${g.items.map((it) => `<dt id="g-${it.k}">${it.t}</dt><dd>${it.d}</dd>`).join("")}</dl></div>`).join("");
  }
  const pop = $("#pop");
  function showPop(t) {
    const it = glossMap[t.dataset.g];
    if (!it) return;
    pop.innerHTML = `<b>${it.t}</b>${it.d}`;
    pop.hidden = false;
    const r = t.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    let x = Math.min(window.innerWidth - pw - 10, Math.max(10, r.left + r.width / 2 - pw / 2));
    let y = r.top - ph - 10;
    if (y < 60) y = r.bottom + 10;
    pop.style.left = `${x}px`; pop.style.top = `${y}px`;
  }
  function bindTerms(root) {
    root.querySelectorAll(".t[data-g]").forEach((t) => {
      if (t._b) return;
      t._b = true;
      t.addEventListener("mouseenter", () => showPop(t));
      t.addEventListener("mouseleave", () => (pop.hidden = true));
      t.addEventListener("focus", () => showPop(t));
      t.addEventListener("blur", () => (pop.hidden = true));
      t.addEventListener("click", (e) => { e.stopPropagation(); showPop(t); });
      if (!t.hasAttribute("tabindex")) t.setAttribute("tabindex", "0");
    });
  }
  window.addEventListener("scroll", () => (pop.hidden = true), { passive: true });

  function lightbox() {
    const dlg = $("#lightbox");
    document.addEventListener("click", (e) => {
      const img = e.target.closest(".fig img");
      if (!img) return;
      dlg.querySelector("img").src = img.src;
      dlg.querySelector("p").textContent = img.alt;
      dlg.showModal();
    });
    dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest(".lb-close")) dlg.close(); });
  }

  function tabs() {
    const ts = [$("#tab-q3"), $("#tab-q2")];
    ts.forEach((t) => t.addEventListener("click", () => {
      ts.forEach((x) => { const on = x === t; x.setAttribute("aria-selected", on); $("#" + x.getAttribute("aria-controls")).hidden = !on; });
    }));
  }

  // 展開／收合動畫：攔下 summary 的點擊，自己量高度做 height 動畫，結束後再真的切換 open
  function animatedDetails() {
    const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.addEventListener("click", (e) => {
      const sum = e.target.closest("summary");
      if (!sum || e.target.closest(".t")) return;
      const d = sum.parentElement;
      if (!d || d.tagName !== "DETAILS" || reduce()) return;
      e.preventDefault();
      if (d._anim) { d._anim.cancel(); d._anim = null; }
      const cs = getComputedStyle(d);
      const closedH = sum.offsetHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
      const body = [...d.children].filter((c) => c !== sum);
      d.style.overflow = "hidden";
      if (!d.open) {
        d.open = true;
        const openH = d.offsetHeight;
        body.forEach((c) => c.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 380, easing: "cubic-bezier(.2,.7,.2,1)" }));
        d._anim = d.animate([{ height: `${closedH}px` }, { height: `${openH}px` }], { duration: 420, easing: "cubic-bezier(.2,.7,.2,1)" });
        d._anim.onfinish = () => { d.style.overflow = ""; d._anim = null; };
      } else {
        const openH = d.offsetHeight;
        body.forEach((c) => c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: "forwards", easing: "ease-in" }));
        d._anim = d.animate([{ height: `${openH}px` }, { height: `${closedH}px` }], { duration: 320, easing: "cubic-bezier(.4,0,.2,1)" });
        d._anim.onfinish = () => { d.open = false; d.style.overflow = ""; d._anim = null; body.forEach((c) => c.getAnimations().forEach((a) => a.cancel())); };
      }
    });
  }

  // 工具區（深色）→ Q2 報告（紙白）：依捲動進度把背景、導覽列由黑轉白，往回捲再轉回黑
  function duskTransition() {
    const dusk = $("#dusk"), back = $("#backdrop"), bar = $(".topbar"), root = document.documentElement;
    const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const DK = hex("#16100b"), PA = hex("#f4eee4"), DI = hex("#f3e9dc"), IN = hex("#22180f"), DI2 = hex("#bba996"), IN2 = hex("#5b4d41");
    const DL = hex("#3b2d21"), LL = hex("#e0d4c3"), CA = hex("#e2a35b"), AC = hex("#9a4a12"), DH = hex("#2a1f15"), LH = hex("#ede5d8");
    const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const rgb = (c, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
    let ticking = false;
    function update() {
      ticking = false;
      const vh = innerHeight, r = dusk.getBoundingClientRect();
      // 過渡區上緣到達畫面 85% 處開始，Q2 標題進到畫面上半時完成
      let p = (vh * 0.85 - r.top) / (r.height + vh * 0.3);
      p = Math.min(1, Math.max(0, p));
      const e = p * p * (3 - 2 * p);                                   // smoothstep，頭尾放慢
      back.style.background = rgb(mix(DK, PA, e));
      root.style.setProperty("--panel-shadow", (e * 0.55).toFixed(3));   // 背景變亮後，深色面板加陰影像浮在紙上
      dusk.style.setProperty("--cue", Math.max(0, 1 - p * 3).toFixed(3));
      const t = Math.min(1, Math.max(0, (e - 0.35) / 0.4));          // 導覽列晚一點轉，避免中途文字看不清
      bar.style.setProperty("--tb-bg", rgb(mix(DK, PA, t), 0.86));
      bar.style.setProperty("--tb-ink", rgb(mix(DI, IN, t)));
      bar.style.setProperty("--tb-ink2", rgb(mix(DI2, IN2, t)));
      bar.style.setProperty("--tb-line", rgb(mix(DL, LL, t)));
      bar.style.setProperty("--tb-accent", rgb(mix(CA, AC, t)));
      bar.style.setProperty("--tb-hover", rgb(mix(DH, LH, t)));
      root.style.colorScheme = t > 0.5 ? "light" : "dark";
    }
    const req = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
    addEventListener("scroll", req, { passive: true });
    addEventListener("resize", req);
    update();
  }

  // 報告區塊捲到時浮現（同一排的卡片依序延遲）；浮現完就拿掉 class，恢復原本的滑過效果
  function reveals() {
    const sel = ".report .sec-head, .report .three-cards .tc, .report .block-title, .report .u-board .tier, .report .figs .fig, .report details.more, .report .dotplot, .report > .wrap > .table-wrap, .report .split, .gloss-cols > div";
    const els = [...document.querySelectorAll(sel)].filter((x) => !x.closest("details:not(.more)"));
    if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    els.forEach((x) => {
      x.classList.add("reveal");
      const sib = x.parentElement ? [...x.parentElement.children].filter((c) => c.classList.contains("reveal")) : [];
      const i = Math.max(0, sib.indexOf(x));
      if (x.matches(".tc, .fig, .tier, .gloss-cols > div")) x.style.transitionDelay = `${(i % 3) * 110}ms`;
    });
    const io = new IntersectionObserver((ents) => ents.forEach((en) => {
      if (!en.isIntersecting) return;
      const x = en.target;
      io.unobserve(x);
      x.classList.add("in");
      setTimeout(() => { x.classList.remove("reveal", "in"); x.style.transitionDelay = ""; }, 1300);
    }), { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    els.forEach((x) => io.observe(x));
  }

  // ================================================================ 啟動
  glossary();
  q3Init();
  q2Init();
  q2Report();
  q3Report();
  tabs();
  lightbox();
  animatedDetails();
  duskTransition();
  reveals();
  bindTerms(document);
})();
