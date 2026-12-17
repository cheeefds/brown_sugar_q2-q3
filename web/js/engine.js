/* 黑糖光譜網頁的運算核心：照 Python 原程式逐步移植，網頁與 build/verify_engine.mjs 共用這一份。
 *
 *  Q3  q3_diffusion/modules.py Simple_Net、train.py ddpm_ddim_sampler（DDPM、x0 截斷）、
 *      train_diffusion.py sample_latents / decode（AE decoder + 線性放大 ×4 + 負值截成 0）
 *  Q2  q2_u_assign/predict_u.py predict、q2_u_assign.py distances_to / softmax_conf / decide / u_tables
 *
 *  權重都由 build/export_web_data.py 從 .pt 原樣匯出（float32）。
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- 共用
  function b64ToBytes(b64) {
    if (typeof atob === "function") {
      const s = atob(b64), u = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      return u;
    }
    return new Uint8Array(Buffer.from(b64, "base64"));
  }

  /** 把 export_web_data.py 的 {o, n, s} 參照換成 Float32Array / Float64Array（view，不複製） */
  function unpack(obj, kind) {
    const bytes = b64ToBytes(obj.b64);
    const all = kind === 64 ? new Float64Array(bytes.buffer) : new Float32Array(bytes.buffer);
    const walk = (v) => {
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === "object") {
        if ("o" in v && "n" in v && "s" in v && Object.keys(v).length === 3) {
          const a = all.subarray(v.o, v.o + v.n);
          a.shape = v.s;
          return a;
        }
        const out = {};
        for (const k in v) if (k !== "b64") out[k] = walk(v[k]);
        return out;
      }
      return v;
    };
    return walk(obj);
  }

  /** y = W x + b，W 為 PyTorch Linear 的 (out, in) row-major */
  function linear(W, b, x, out) {
    const nOut = W.shape[0], nIn = W.shape[1];
    const y = out || new Float64Array(nOut);
    for (let i = 0; i < nOut; i++) {
      let s = b[i];
      const off = i * nIn;
      for (let j = 0; j < nIn; j++) s += W[off + j] * x[j];
      y[i] = s;
    }
    return y;
  }
  const silu = (v) => v / (1 + Math.exp(-v));

  // 可重現的亂數（網頁用；和 torch 的亂數序列不同）
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gaussian(rand) {
    let spare = null;
    return function () {
      if (spare !== null) { const s = spare; spare = null; return s; }
      let u = 0, v = 0;
      while (u === 0) u = rand();
      v = rand();
      const r = Math.sqrt(-2 * Math.log(u));
      spare = r * Math.sin(2 * Math.PI * v);
      return r * Math.cos(2 * Math.PI * v);
    };
  }

  // ---------------------------------------------------------------- AE（q1_anomaly_ae.MaxPoolAE）
  /** nn.Upsample(scale_factor=4, mode="linear", align_corners=False)：(C, L) -> (C, 4L) */
  function upsample4(x, C, L) {
    const L2 = L * 4, out = new Float64Array(C * L2);
    for (let i = 0; i < L2; i++) {
      let src = (i + 0.5) / 4 - 0.5;
      if (src < 0) src = 0;
      const i0 = Math.floor(src), i1 = Math.min(i0 + 1, L - 1), lam = src - i0;
      for (let c = 0; c < C; c++) out[c * L2 + i] = (1 - lam) * x[c * L + i0] + lam * x[c * L + i1];
    }
    return out;
  }

  /** ae.up(ae.dec(z))：latent (32) -> 光譜 (21*176)，不截負值 */
  function aeDecode(w, z, C) {
    const h = linear(w["dec.0.weight"], w["dec.0.bias"], z);
    for (let i = 0; i < h.length; i++) h[i] = h[i] > 0 ? h[i] : 0;
    const o = linear(w["dec.2.weight"], w["dec.2.bias"], h);
    return upsample4(o, C, o.length / C);
  }

  /** ae.enc：MaxPool1d(2) 兩次（沿 Ex）-> Flatten -> Linear -> ReLU -> Linear */
  function aeEncode(w, x, C, L) {
    const L4 = Math.floor(L / 4), flat = new Float64Array(C * L4);
    for (let c = 0; c < C; c++)
      for (let j = 0; j < L4; j++) {
        const o = c * L + 4 * j;
        flat[c * L4 + j] = Math.max(Math.max(x[o], x[o + 1]), Math.max(x[o + 2], x[o + 3]));
      }
    const h = linear(w["enc.3.weight"], w["enc.3.bias"], flat);
    for (let i = 0; i < h.length; i++) h[i] = h[i] > 0 ? h[i] : 0;
    return linear(w["enc.5.weight"], w["enc.5.bias"], h);
  }

  // ---------------------------------------------------------------- Q3：Simple_Net + DDPM
  function makeNet(m) {
    const w = m.w, D = m.d_model, half = D / 2;
    const invFreq = new Float64Array(half);
    for (let i = 0; i < half; i++) invFreq[i] = 1 / Math.pow(10000, (2 * i) / D);
    const tCache = new Map();
    function timeEmb(t) {
      if (tCache.has(t)) return tCache.get(t);
      const pe = new Float64Array(D);
      for (let i = 0; i < half; i++) { pe[i] = Math.sin(t * invFreq[i]); pe[half + i] = Math.cos(t * invFreq[i]); }
      const a = linear(w["time_mlp.0.weight"], w["time_mlp.0.bias"], pe);
      for (let i = 0; i < D; i++) a[i] = silu(a[i]);
      const e = linear(w["time_mlp.2.weight"], w["time_mlp.2.bias"], a);
      tCache.set(t, e);
      return e;
    }
    function condEmb(y) {
      const a = linear(w["condition_proj.0.weight"], w["condition_proj.0.bias"], y);
      for (let i = 0; i < D; i++) a[i] = silu(a[i]);
      return linear(w["condition_proj.2.weight"], w["condition_proj.2.bias"], a);
    }
    const emb = new Float64Array(D), h1 = new Float64Array(D), h2 = new Float64Array(D);
    function forward(x, t, ce) {
      const te = timeEmb(t);
      for (let i = 0; i < D; i++) emb[i] = te[i] + ce[i];
      linear(w["fc1.weight"], w["fc1.bias"], x, h1);
      for (let i = 0; i < D; i++) h1[i] = silu(h1[i] + emb[i]);
      linear(w["fc2.weight"], w["fc2.bias"], h1, h2);
      for (let i = 0; i < D; i++) h2[i] = silu(h2[i] + emb[i]);
      return linear(w["fc_out.weight"], w["fc_out.bias"], h2);
    }
    return { forward, condEmb };
  }

  /**
   * train.ddpm_ddim_sampler（完整 DDPM、clip_x0）+ sample_latents 的反標準化。
   * noise()：每次呼叫回傳一個標準常態亂數；第一批 32 個給 x_T，之後每一步 32 個（step=0 不加）。
   * onStep(step, x0)：每一步估計的 x0（標準化尺度），給動畫用；可省略。
   */
  function sampleLatent(Q3, m, cond, noise, onStep) {
    const net = m._net || (m._net = makeNet(m));
    const K = m.latent_dim, ac = Q3.alphas_cumprod, al = Q3.alphas, be = Q3.betas, clip = m.clip;
    const ce = net.condEmb(Float64Array.from(cond));
    let x = new Float64Array(K);
    for (let i = 0; i < K; i++) x[i] = noise();
    const x0 = new Float64Array(K);
    for (let step = Q3.steps - 1; step >= 0; step--) {
      const aT = ac[step], bT = be[step], aPrev = step > 0 ? ac[step - 1] : 1;
      const eps = net.forward(x, step, ce);
      const sa = Math.sqrt(aT), s1 = Math.sqrt(1 - aT);
      for (let i = 0; i < K; i++) {
        let v = (x[i] - s1 * eps[i]) / sa;
        if (clip != null) v = Math.min(clip, Math.max(-clip, v));
        x0[i] = v;
      }
      if (onStep) onStep(step, x0);
      const c0 = (Math.sqrt(aPrev) * bT) / (1 - aT), c1 = (Math.sqrt(al[step]) * (1 - aPrev)) / (1 - aT);
      const sb = Math.sqrt(bT), nx = new Float64Array(K);
      for (let i = 0; i < K; i++) nx[i] = c0 * x0[i] + c1 * x[i] + (step > 0 ? sb * noise() : 0);
      x = nx;
    }
    return toLatent(m, x);
  }
  function toLatent(m, x) {
    const z = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) z[i] = x[i] * m.sd[i] + m.mu[i];
    return z;
  }
  /** train_diffusion.decode：負值截成 0 */
  function decodeSpectrum(Q3, z) {
    const S = aeDecode(Q3.ae, z, Q3.dls.length);
    for (let i = 0; i < S.length; i++) if (S[i] < 0) S[i] = 0;
    return S;
  }

  /** analyze.py 的「同條件真實平均」：模型條件表中條件完全相同、且有訓練光譜的產品，依光譜條數加權平均 */
  function conditionMeans(Q3, m) {
    const groups = new Map();
    m.products.forEach((p) => {
      if (!p.n) return;
      const key = p.cond.join(" ");
      if (!groups.has(key)) groups.set(key, { cond: p.cond.slice(), products: [], n: 0, mean: null });
      groups.get(key).products.push(p.name);
    });
    groups.forEach((g) => {
      const L = Q3.dls.length * Q3.ex.length, sum = new Float64Array(L);
      g.products.forEach((name) => {
        const r = Q3.real[name];
        for (let k = 0; k < L; k++) sum[k] += r.sum[k];
        g.n += r.n;
      });
      g.mean = sum.map((v) => v / g.n);
    });
    return [...groups.values()];
  }
  /** 光譜MSE：逐點差的平方取平均 */
  function mse(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
    return s / a.length;
  }

  // ---------------------------------------------------------------- Q2：predict_u
  /** 一條原始光譜 (21*176) 在每個 run 的結果；欄位同 per_sample_results */
  function q2Predict(Q2, spectra) {
    const C = Q2.dls.length, L = Q2.ex.length, rows = [];
    Q2.runs.forEach((it) => {
      const k = it.classes.length;
      spectra.forEach((sp, idx) => {
        const x = new Float64Array(C * L);
        for (let i = 0; i < x.length; i++) x[i] = Math.fround(Math.log1p(Math.max(sp.raw[i], 0)) / it.gmax);
        const z = aeEncode(it.w, x, C, L);
        const rec = aeDecode(it.w, z, C);
        let err = 0;
        for (let i = 0; i < x.length; i++) err += (rec[i] - x[i]) ** 2;
        err /= x.length;
        const nz = z.length, P = [0, 0, 0];
        const nPc = it.pca_components.shape[0];
        for (let c = 0; c < nPc; c++) {
          let s = 0;
          for (let j = 0; j < nz; j++) s += ((z[j] - it.mu[j]) / it.sd[j] - it.pca_mean[j]) * it.pca_components[c * nz + j];
          P[c] = s;
        }
        const D = new Float64Array(k);
        for (let a = 0; a < k; a++) {
          const d = [];
          for (let c = 0; c < nPc; c++) d.push(P[c] - it.centers[a * nPc + c]);
          let d2 = 0;
          for (let r = 0; r < nPc; r++) for (let c = 0; c < nPc; c++) d2 += d[r] * it.precision[r][c] * d[c];
          D[a] = Math.sqrt(Math.max(d2, 0));
        }
        // softmax(-d²/2)
        let mx = -Infinity;
        for (let a = 0; a < k; a++) mx = Math.max(mx, -0.5 * D[a] * D[a]);
        let sum = 0;
        const p = new Float64Array(k);
        for (let a = 0; a < k; a++) { p[a] = Math.exp(-0.5 * D[a] * D[a] - mx); sum += p[a]; }
        const order = Array.from(D.keys()).sort((u, v) => D[u] - D[v]);
        const a0 = order[0], a1 = order[1];
        rows.push({
          fold: it.fold, seed: it.seed, idx, spectrum: sp.spectrum, product: sp.product,
          pred: it.classes[a0], second: it.classes[a1], d1: D[a0], d2: D[a1], conf: p[a0] / sum,
          err, thr: it.thr, err_thr: it.err_thr, decision: it.classes[a0],
          d_ratio: D[a0] / it.thr, far: D[a0] / it.thr > 1, err_ratio: err / it.err_thr,
          P: P.slice(),
        });
      });
    });
    return rows;
  }

  // Counter.most_common(1)：票數相同時取最早出現的
  function vote(list) {
    const cnt = new Map();
    list.forEach((v) => cnt.set(v, (cnt.get(v) || 0) + 1));
    let best = null, bc = -1;
    cnt.forEach((c, v) => { if (c > bc) { best = v; bc = c; } });
    return [best, bc / list.length, cnt];
  }
  // pandas median（偶數個取中間兩個平均）
  function median(a) {
    const s = Array.from(a).sort((x, y) => x - y), n = s.length;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const distanceNote = (r) => (r <= 1 ? "在範圍內" : "偏遠（超出正常範圍）");

  /** q2_u_assign.u_tables（只取需要的欄位，鍵名與 CSV 相同） */
  function q2Tables(rows, groupOf) {
    const byKey = (arr, f) => {
      const m = new Map();
      arr.forEach((r) => { const k = f(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
      return new Map([...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));  // groupby 會排序
    };
    const prim = [], spec = [];
    byKey(rows, (r) => r.product).forEach((g, prod) => {
      const [dec, share, counts] = vote(g.map((r) => r.decision));
      const packs = byKey(g, (r) => r.spectrum);
      const packVotes = [...packs.values()].map((h) => vote(h.map((r) => r.decision))[0]);
      const gd = g.filter((r) => r.decision === dec);
      const errMed = median(g.map((r) => r.err_ratio));
      const dMed = median(g.map((r) => r.d_ratio));
      prim.push({
        "產品": prod, "最終歸屬": dec, "所屬組別": (groupOf && groupOf[dec]) || "", "投票一致率": share,
        "相對信心": mean(gd.map((r) => r.conf)), "第二近群": vote(gd.map((r) => r.second))[0],
        "距離/門檻 中位數": dMed, "超出範圍比例": mean(g.map((r) => (r.far ? 1 : 0))),
        "距離註記": distanceNote(dMed), "各包最終判定": packVotes.join(" / "),
        "各包一致": new Set(packVotes).size === 1, "重建誤差/門檻 中位數": errMed,
        "latent 可信度": errMed <= 1 ? "高" : "低（重建誤差超過門檻）", "票數": g.length,
        votes: Object.fromEntries(counts),
      });
      packs.forEach((h, s) => {
        const [d, ds] = vote(h.map((r) => r.decision));
        spec.push({
          "光譜": s, "產品": prod, "最終歸屬": d, "投票一致率": ds,
          "相對信心": mean(h.filter((r) => r.decision === d).map((r) => r.conf)),
          "距離/門檻 中位數": median(h.map((r) => r.d_ratio)), "距離註記": distanceNote(median(h.map((r) => r.d_ratio))),
          "重建誤差/門檻 中位數": median(h.map((r) => r.err_ratio)), "票數": h.length,
        });
      });
    });
    return { prim, spec };
  }

  /** predict_u.parse_names：「名稱-包號」合併成一個樣品 */
  function parseName(n) {
    const m = /^(.+)-(\d+)$/.exec(n);
    return { spectrum: n, product: m ? m[1] : n, pack: m ? +m[2] : 1 };
  }

  /**
   * predict_u.read_spectra：sheets = [{name, rows}]，rows 為二維陣列（第一列是表頭）。
   * 只讀名稱含「Δλ = 數字」的工作表；第一欄是 Ex；整欄空白的欄丟掉；缺值沿用前一個、再用後一個 Ex 的值。
   */
  function readSheets(sheets) {
    const blocks = [];
    let names = null, ex = null;
    for (const sh of sheets) {
      const m = /[∆Δ]λ\s*=\s*(\d+)/.exec(sh.name);
      if (!m) continue;
      const rows = sh.rows.filter((r) => r && r.some((v) => v !== null && v !== undefined && v !== ""));
      const head = rows[0].map((v) => (v === null || v === undefined ? "" : String(v)));
      const body = rows.slice(1);
      const num = (v) => (v === null || v === undefined || v === "" || isNaN(+v) ? NaN : +v);
      const sheetEx = body.map((r) => num(r[0]));
      let cols = [];
      for (let j = 1; j < head.length; j++) {
        const col = body.map((r) => num(r[j]));
        if (col.every((v) => isNaN(v))) continue;
        for (let i = 1; i < col.length; i++) if (isNaN(col[i])) col[i] = col[i - 1];
        for (let i = col.length - 2; i >= 0; i--) if (isNaN(col[i])) col[i] = col[i + 1];
        cols.push({ name: head[j] || `Unnamed: ${j}`, v: col });
      }
      const cn = cols.map((c) => c.name);
      if (names === null) { names = cn; ex = sheetEx; }
      else if (cn.join("\u0000") !== names.join("\u0000"))
        throw new Error(`工作表「${sh.name}」的樣品欄和第一個 Δλ 工作表不同`);
      else if (sheetEx.length !== ex.length || sheetEx.some((v, i) => v !== ex[i]))
        throw new Error(`工作表「${sh.name}」的 Ex 和第一個 Δλ 工作表不同`);
      blocks.push({ dl: +m[1], cols });
    }
    if (!blocks.length) throw new Error("檔案裡沒有名稱含「Δλ = 數字」的工作表");
    blocks.sort((a, b) => a.dl - b.dl);
    const C = blocks.length, L = ex.length;
    const spectra = names.map((n, s) => {
      const raw = new Float64Array(C * L);
      blocks.forEach((b, c) => { for (let i = 0; i < L; i++) raw[c * L + i] = b.cols[s].v[i]; });
      return Object.assign(parseName(n), { raw });
    });
    return { spectra, dls: blocks.map((b) => b.dl), ex };
  }

  root.Engine = {
    unpack, mulberry32, gaussian, sampleLatent, toLatent, decodeSpectrum, aeDecode, conditionMeans, mse,
    q2Predict, q2Tables, parseName, readSheets, median,
  };
})(typeof window !== "undefined" ? window : globalThis);
