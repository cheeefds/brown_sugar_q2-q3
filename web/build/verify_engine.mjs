// 驗證 web/js/engine.js 和 Python 原程式算出來的一樣。
//   node web/build/verify_engine.mjs        （先跑 python web/build/export_web_data.py）
// Q3：同一組固定雜訊 → latent、光譜逐點比對（Python 在 GPU/CPU 用 float32，JS 用 float64，只允許浮點誤差）
// Q2：U1–U8 每個 run 的 pred/second 必須完全相同，d1/conf/err 允許浮點誤差；最終表與 output/u_assign.csv 比對
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "..");
const ctx = { console, Buffer, Math, Float32Array, Float64Array, Uint8Array, Map, Set, Array, Object };
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ["js/engine.js", "data/q3.js", "data/q2.js", "data/q2_examples.js", "data/report.js"])
  vm.runInContext(fs.readFileSync(path.join(web, f), "utf8"), ctx, { filename: f });
const E = ctx.Engine;
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? "通過" : "失敗"}  ${msg}`); if (!ok) fails++; };
const maxAbs = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

// ---------------------------------------------------------------- Q3
const Q3 = E.unpack(ctx.Q3DATA, 32);
for (const ref of JSON.parse(fs.readFileSync(path.join(here, "ref_q3.json"), "utf8"))) {
  const m = Q3.models.find((x) => x.name === ref.model);
  let k = 0;
  const z = E.sampleLatent(Q3, m, ref.cond, () => ref.noise[k++]);
  const S = E.decodeSpectrum(Q3, z);
  check(k === ref.noise.length - 32, `Q3 ${ref.model}：雜訊用量與 Python 相同（${k / 32} 批）`);
  const dz = maxAbs(z, ref.z), dS = maxAbs(S, ref.S);
  check(dz < 1e-3, `Q3 ${ref.model} latent 最大差 ${dz.toExponential(2)}（latent 範圍約 ±${Math.max(...ref.z.map(Math.abs)).toFixed(2)}）`);
  check(dS < 1e-3, `Q3 ${ref.model} 光譜最大差 ${dS.toExponential(2)}（光譜 0–1）`);
  const g = E.conditionMeans(Q3, m).find((x) => x.cond.join(" ") === ref.cond.map(Number).join(" "));
  const mJs = E.mse(S, g.mean);
  check(g.n === ref.n_cond && Math.abs(mJs - ref.mse_cond) / ref.mse_cond < 1e-4,
    `Q3 ${ref.model} 誤差比對：同條件真實 ${g.n} 條（${g.products.join("、")}），MSE ${mJs.toFixed(6)} vs analyze.py 算法 ${ref.mse_cond.toFixed(6)}`);
}

// ---------------------------------------------------------------- Q2
const Q2 = E.unpack(ctx.Q2DATA, 32);
const EX = E.unpack(ctx.Q2EXAMPLES, 64);
const spectra = EX.spectra.map((s) => Object.assign(E.parseName(s.name), { raw: s.raw }));
const rows = E.q2Predict(Q2, spectra);
const ref = JSON.parse(fs.readFileSync(path.join(here, "ref_q2.json"), "utf8"));
check(rows.length === ref.rows.length, `Q2 逐 run 結果條數 ${rows.length} = ${ref.rows.length}`);
const key = (r) => `${r.fold}|${r.seed}|${r.spectrum}`;
const rmap = new Map(ref.rows.map((r) => [key(r), r]));
let predSame = 0, secSame = 0, dd = 0, dc = 0, de = 0;
rows.forEach((r) => {
  const p = rmap.get(key(r));
  if (p.pred === r.pred) predSame++;
  if (p.second === r.second) secSame++;
  dd = Math.max(dd, Math.abs(p.d1 - r.d1) / p.d1);
  dc = Math.max(dc, Math.abs(p.conf - r.conf));
  de = Math.max(de, Math.abs(p.err - r.err) / p.err);
});
check(predSame === rows.length, `Q2 每個 run 的判給產品完全相同：${predSame}/${rows.length}`);
check(secSame === rows.length, `Q2 每個 run 的第二近產品完全相同：${secSame}/${rows.length}`);
check(dd < 1e-4, `Q2 距離 d1 最大相對差 ${dd.toExponential(2)}`);
check(dc < 1e-4, `Q2 相對信心最大差 ${dc.toExponential(2)}`);
check(de < 1e-3, `Q2 重建誤差最大相對差 ${de.toExponential(2)}`);

const { prim, spec } = E.q2Tables(rows, Q2.group_of);
const csv = ctx.REPORT.u_assign.filter((r) => r["角色"] === "U");
const close = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
csv.forEach((c) => {
  const p = prim.find((x) => x["產品"] === c["產品"]);
  const same = ["最終歸屬", "所屬組別", "第二近群", "距離註記", "各包最終判定", "各包一致", "latent 可信度", "票數"]
    .every((k) => p[k] === c[k]);
  const num = ["投票一致率", "相對信心", "距離/門檻 中位數", "超出範圍比例", "重建誤差/門檻 中位數"].every((k) => close(p[k], c[k]));
  check(same && num, `Q2 ${c["產品"]}：${p["最終歸屬"]} ${(p["投票一致率"] * 100).toFixed(0)}%、距離/門檻 ${p["距離/門檻 中位數"].toFixed(2)} 與 u_assign.csv 一致`);
});
const specCsv = ctx.REPORT.u_spec.filter((r) => r["光譜"].startsWith("U"));
const specOk = specCsv.every((c) => {
  const p = spec.find((x) => x["光譜"] === c["光譜"]);
  return p["最終歸屬"] === c["最終歸屬"] && close(p["投票一致率"], c["投票一致率"]) &&
    close(p["距離/門檻 中位數"], c["距離/門檻 中位數"]) && close(p["重建誤差/門檻 中位數"], c["重建誤差/門檻 中位數"]);
});
check(specOk, `Q2 逐光譜 ${specCsv.length} 條與 u_assign_per_spectrum.csv 一致`);

// ---------------------------------------------------------------- 上傳 xlsx 的讀檔（網頁同一套 SheetJS + readSheets）
vm.runInContext(fs.readFileSync(path.join(web, "vendor/xlsx.full.min.js"), "utf8"), ctx, { filename: "xlsx" });
const wb = ctx.XLSX.read(fs.readFileSync(path.join(web, "examples/Q2_範例_U1-U8.xlsx")), { type: "buffer" });
const sheets = wb.SheetNames.map((n) => ({ name: n, rows: ctx.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) }));
const got = E.readSheets(sheets);
const sameNames = got.spectra.map((s) => s.spectrum).join() === EX.spectra.map((s) => s.name).join();
const maxDiff = got.spectra.reduce((m, s, i) => Math.max(m, maxAbs(s.raw, EX.spectra[i].raw)), 0);
check(sameNames && got.dls.join() === EX.dls.join() && got.ex.join() === EX.ex.join(),
  `範例 xlsx：讀到 ${got.spectra.length} 條光譜、${got.dls.length} 個 Δλ、${got.ex.length} 個 Ex，與原始資料相同`);
check(maxDiff === 0, `範例 xlsx 讀出的強度與 data/光譜檔.xlsx 逐點相同（最大差 ${maxDiff}）`);

console.log(fails ? `\n${fails} 項失敗` : "\n全部通過");
process.exit(fails ? 1 : 0);
