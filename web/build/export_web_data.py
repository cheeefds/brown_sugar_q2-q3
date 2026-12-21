#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 Q2、Q3 的模型與結果原樣匯出給網頁（web/index.html）使用。網頁上的數字、圖、生成與判定全部來自這裡匯出的檔案，
不另外手打任何數值。

  python web/build/export_web_data.py          # 從專案最外層執行

輸出
  web/data/q3.js           Q3：4 個 diffusion 模型（EMA 權重）、AE decoder、noise schedule、條件表、真實光譜（前處理後）各產品平均
  web/data/q2.js           Q2：predictor.pt 的 15 個 run（AE 權重 + 只用訓練集 fit 的參數 + 門檻），點「開始判定」時才載入
  web/data/q2_examples.js  Q2 範例：data/光譜檔.xlsx 裡 U1–U8 共 24 條原始光譜
  web/data/report.js       報告用的表：u_assign.csv、u_assign_per_spectrum.csv、validation_oof.csv、各模型 analysis_table.csv、U 的票數分布
  web/img/                 報告裡的圖（直接複製程式輸出的 png）
  web/examples/Q2_範例_U1-U8.xlsx  可下載的範例輸入檔（從原始 xlsx 原樣抽出 U1–U8 的欄）
  web/build/ref_q3.json、ref_q2.json  驗證用：Python 原程式用固定雜訊算出的結果，給 verify_engine.mjs 比對
"""
import base64
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
sys.path.insert(0, str(ROOT / "q3_diffusion"))
sys.path.insert(0, str(ROOT / "q2_u_assign"))

import train_diffusion as td                                    # noqa: E402  也會把 q1_anomaly 加進路徑
import diffusion                                                # noqa: E402
from q1_anomaly_ae import load_raw, make_transform              # noqa: E402
from predict_u import read_spectra, parse_names, predict        # noqa: E402
from q2_u_assign import u_tables                                # noqa: E402

XLSX = ROOT / "data" / "光譜檔.xlsx"
Q3_MODELS = ["balanced", "refined_v2", "detailed", "more_detailed"]


class Blob:
    """把所有陣列接成一個 little-endian float32/float64 二進位，再 base64；JSON 裡只記 offset。"""
    def __init__(self, dtype):
        self.dtype, self.parts, self.n = np.dtype(dtype).newbyteorder("<"), [], 0

    def add(self, a):
        a = np.ascontiguousarray(np.asarray(a, dtype=self.dtype))
        ref = dict(o=self.n, n=int(a.size), s=list(a.shape))
        self.parts.append(a.tobytes())
        self.n += a.size
        return ref

    def b64(self):
        return base64.b64encode(b"".join(self.parts)).decode("ascii")


def write_js(path, var, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"window.{var} = " + json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + ";\n",
                    encoding="utf-8")
    print(f"[輸出] {path.relative_to(ROOT)}  {path.stat().st_size / 1e6:.2f} MB")


def tensors(sd, blob):
    return {k: blob.add(v.detach().cpu().numpy()) for k, v in sd.items()}


# ----------------------------------------------------------------------------
# Q3
# ----------------------------------------------------------------------------
def export_q3():
    raw, meta, dls, ex = load_raw(XLSX)
    tf = make_transform(raw)
    X = tf(raw)                                                # (99, 21, 176)，與 gen_spectrum 的真實平均同一個尺度
    blob = Blob(np.float32)

    ae_paths = set()
    models = []
    products_seen = {}
    for name in Q3_MODELS:
        ck, _ = td.load_model(ROOT / "q3_diffusion" / "models" / name)
        ae_paths.add(ck["ae_path"])
        C, cols, use, excluded = td.saved_training(ck, raw, meta, dls)
        df = pd.read_csv(td.project_path(ck["args"]["cond"]), encoding="utf-8-sig")
        key = df.columns[0]
        assert key == "product", key
        prods = []
        for _, r in df.iterrows():
            p = str(r[key]).strip()
            m = (meta["product"] == p).to_numpy() & use
            prods.append(dict(name=p, cond=[float(v) for v in r.iloc[1:].to_numpy(float)], n=int(m.sum())))
            products_seen[p] = True
        models.append(dict(name=name, cond_file=ck["args"]["cond"], cond_cols=list(ck["cond_cols"]),
                           cond_dim=int(ck["cond_dim"]), d_model=int(ck["d_model"]), latent_dim=int(ck["latent_dim"]),
                           clip=float(ck["latent_clip"]), mu=blob.add(ck["latent_mu"]), sd=blob.add(ck["latent_sd"]),
                           excluded=list(excluded),
                           w=tensors(ck["ema"], blob), products=prods))
    assert len(ae_paths) == 1, ae_paths
    ae = td.load_ae(td.project_path(ae_paths.pop()), raw.shape[1], raw.shape[2])

    # 真實光譜：每個產品「拿來訓練的光譜」（排除 R3）的前處理後總和與條數；所有模型排除的都一樣（已檢查）
    flag_sets = {tuple(m["excluded"]) for m in models}
    assert len(flag_sets) == 1, flag_sets
    excl = set(models[0]["excluded"])
    real = {}
    for p in sorted(products_seen):
        m = (meta["product"] == p).to_numpy() & ~meta["spectrum"].isin(excl).to_numpy()
        real[p] = dict(n=int(m.sum()), sum=blob.add(X[m].astype(np.float64).sum(0)),
                       spectra=list(meta.loc[m, "spectrum"]))

    import matplotlib
    vir = (matplotlib.colormaps["viridis"](np.linspace(0, 1, 256))[:, :3] * 255).round().astype(int).tolist()
    rdbu = (matplotlib.colormaps["RdBu_r"](np.linspace(0, 1, 256))[:, :3] * 255).round().astype(int).tolist()   # 差異圖用

    obj = dict(dls=list(map(int, dls)), ex=list(map(float, ex)), gmax=float(np.log1p(np.clip(raw, 0, None)).max()),
               steps=diffusion.diffusion_steps,
               betas=blob.add(diffusion.betas.cpu().numpy()), alphas=blob.add(diffusion.alphas.cpu().numpy()),
               alphas_cumprod=blob.add(diffusion.alphas_cumprod.cpu().numpy()),
               ae_path=ck["ae_path"], ae=tensors({k: v for k, v in ae.state_dict().items() if k.startswith("dec")}, blob),
               models=models, real=real, viridis=vir, rdbu=rdbu, b64=blob.b64())
    write_js(WEB / "data" / "q3.js", "Q3DATA", obj)
    return raw, meta, dls, ex, ae


def ref_q3(ae, raw, meta, dls):
    """用原程式（sample_latents + decode）配上固定雜訊算出參考答案：把 torch.randn / randn_like 換成依序吐出預先產生的雜訊。"""
    rng = np.random.default_rng(123)
    out = []
    for name, cond in [("balanced", [0, 0, 1, 1, 0, 0, 0]), ("refined_v2", None)]:
        ck, model = td.load_model(ROOT / "q3_diffusion" / "models" / name)
        if cond is None:
            df = pd.read_csv(td.project_path(ck["args"]["cond"]), encoding="utf-8-sig", index_col=0)
            cond = df.loc["C6"].to_numpy(float).tolist()
        steps = diffusion.diffusion_steps
        noise = rng.standard_normal((steps + 1, 32)).astype(np.float32)   # 第 0 個給 x_T，其餘依序給每一步
        queue = [torch.from_numpy(n.reshape(1, 32).copy()) for n in noise]
        orig_randn, orig_like = torch.randn, torch.randn_like
        torch.randn = lambda *a, **k: queue.pop(0).to(k.get("device") or "cpu")
        torch.randn_like = lambda x, **k: queue.pop(0).to(x.device)
        try:
            z = td.sample_latents(model, cond, 1, ck["latent_mu"], ck["latent_sd"], clip=ck["latent_clip"])
        finally:
            torch.randn, torch.randn_like = orig_randn, orig_like
        S = td.decode(ae, z)[0]
        # 誤差比對的參考答案：照 analyze.py，同條件真實平均 = 訓練用光譜（排除 R3）中條件完全相同者的平均
        C, _, use, _ = td.saved_training(ck, raw, meta, dls)
        Xr, Cr = make_transform(raw)(raw[use]), C[use]
        cmean = Xr[np.all(Cr == np.asarray(cond, np.float32), 1)].mean(0)
        out.append(dict(model=name, cond=cond, noise=noise.ravel().tolist(), z=np.asarray(z).ravel().tolist(),
                        S=S.ravel().tolist(), mse_cond=float(((S - cmean) ** 2).mean()),
                        n_cond=int(np.all(Cr == np.asarray(cond, np.float32), 1).sum())))
        print(f"[參考] Q3 {name} 條件 {cond}：剩餘雜訊 {len(queue)}（應為 1：最後一步 step=0 不加雜訊）")
    (WEB / "build" / "ref_q3.json").write_text(json.dumps(out), encoding="utf-8")


# ----------------------------------------------------------------------------
# Q2
# ----------------------------------------------------------------------------
def export_q2():
    bundle = torch.load(ROOT / "q2_u_assign" / "output" / "predictor.pt", map_location="cpu", weights_only=False)
    blob = Blob(np.float32)
    runs = []
    for it in bundle["runs"]:
        runs.append(dict(fold=it["fold"], seed=it["seed"], gmax=float(it["gmax"]),
                         thr=float(it["thr"]), err_thr=float(it["err_thr"]), classes=[str(c) for c in it["classes"]],
                         w=tensors(it["state"], blob), mu=blob.add(it["mu"]), sd=blob.add(it["sd"]),
                         pca_mean=blob.add(it["pca_mean"]), pca_components=blob.add(it["pca_components"]),
                         centers=blob.add(it["centers"]),
                         precision=[[float(v) for v in row] for row in np.asarray(it["precision"], float)]))
    obj = dict(level=bundle["level"], metric=bundle["metric"], thr_pct=float(bundle["thr_pct"]), dls=bundle["dls"],
               ex=[float(v) for v in bundle["ex"]], group_of=bundle["group_of"], train_spectra=bundle["train_spectra"],
               runs=runs, b64=blob.b64())
    write_js(WEB / "data" / "q2.js", "Q2DATA", obj)

    # 範例：原始 xlsx 中 U1–U8 的 24 欄（原始強度，float64 原樣）
    raw, names, dls, ex = read_spectra(XLSX)
    keep = [i for i, n in enumerate(names) if n.startswith("U")]
    ub = Blob(np.float64)
    ex_obj = dict(dls=dls, ex=[float(v) for v in ex], spectra=[dict(name=names[i], raw=ub.add(raw[i])) for i in keep],
                  b64=ub.b64())
    write_js(WEB / "data" / "q2_examples.js", "Q2EXAMPLES", ex_obj)

    # 可下載的範例 xlsx：每個 Δλ 工作表原樣保留 Ex 欄 + U 的欄
    xl = pd.ExcelFile(XLSX)
    path = WEB / "examples" / "Q2_範例_U1-U8.xlsx"
    path.parent.mkdir(parents=True, exist_ok=True)
    with pd.ExcelWriter(path, engine="openpyxl") as w:
        for sheet in xl.sheet_names:
            if "λ" not in sheet:
                continue
            df = xl.parse(sheet)
            cols = [df.columns[0]] + [c for c in df.columns[1:] if str(c).startswith("U")]
            df[cols].to_excel(w, sheet_name=sheet, index=False)
    print(f"[輸出] {path.relative_to(ROOT)}")

    # 參考答案：用原程式 predict_u.predict 判 U（與 q2_u_assign 主程式結果相同，已有單元測試保證）
    meta = parse_names([names[i] for i in keep])
    df = predict(bundle, raw[keep], meta)
    prim, st = u_tables(df, bundle["level"], bundle["metric"], group_of=bundle["group_of"])
    ref = dict(rows=df[["fold", "seed", "spectrum", "pred", "second", "d1", "conf", "err"]].to_dict("records"),
               prim=json.loads(prim.to_json(orient="records", force_ascii=False)),
               spec=json.loads(st.to_json(orient="records", force_ascii=False)))
    (WEB / "build" / "ref_q2.json").write_text(json.dumps(ref, ensure_ascii=False), encoding="utf-8")
    print("[參考] Q2 predict_u 對 U1–U8 的結果已存")


# ----------------------------------------------------------------------------
# 報告的表與圖
# ----------------------------------------------------------------------------
def csv_records(path):
    return json.loads(pd.read_csv(path, encoding="utf-8-sig").to_json(orient="records", force_ascii=False))


def export_report():
    out = ROOT / "q2_u_assign" / "output"
    ps = pd.read_csv(out / "per_sample_results.csv", encoding="utf-8-sig")
    sub = ps[(ps.kind == "main") & (ps.level == "product") & (ps.metric == "mahal") & (ps.role == "U")]
    votes = {p: g.decision.value_counts().to_dict() for p, g in sub.groupby("product")}
    thr = ps[(ps.kind == "main") & (ps.level == "product") & (ps.metric == "mahal")].groupby("seed").thr.first()
    obj = dict(
        u_assign=csv_records(out / "u_assign.csv"),
        u_spec=csv_records(out / "u_assign_per_spectrum.csv"),
        oof=csv_records(out / "validation_oof.csv"),
        u_votes={p: {k: int(v) for k, v in d.items()} for p, d in votes.items()},
        # 每個 U 的 45 票，依訓練次序（fold、seed）與光譜排好：[fold, seed, 光譜, 判給]，網頁開票動畫照這個順序
        u_vote_seq={p: [[int(r.fold), int(r.seed), r.spectrum, r.decision] for r in g.sort_values(["fold", "seed", "spectrum"]).itertuples()]
                    for p, g in sub.groupby("product")},
        thr_by_seed={int(k): float(v) for k, v in thr.items()},
        q3={m: csv_records(ROOT / "q3_diffusion" / "models" / m / "analysis_table.csv")
            for m in ["balanced", "balanced_seed1", "detailed", "more_detailed", "refined_v2", "refined_v2_seed1"]},
    )
    write_js(WEB / "data" / "report.js", "REPORT", obj)

    img = WEB / "img"
    img.mkdir(parents=True, exist_ok=True)
    copies = {
        out / "confusion_product.png": "q2_confusion.png",
        out / "u_votes.png": "q2_u_votes.png",
        out / "u_pca2d.png": "q2_pca2d.png",
        out / "u_pca3d_view1.png": "q2_pca3d_view1.png",
        out / "u_pca3d_view2.png": "q2_pca3d_view2.png",
        out / "u_pca3d.html": "q2_pca3d.html",
        ROOT / "q3_diffusion/models/balanced/heatmap_0_0_1_1_0_0_0.png": "q3_heatmap_balanced_M3-M7.png",
        ROOT / "q3_diffusion/models/balanced/analysis_spectra.png": "q3_spectra_balanced.png",
        ROOT / "q3_diffusion/models/balanced/analysis_latent_pca.png": "q3_latent_pca_balanced.png",
        ROOT / "q3_diffusion/models/refined_v2/heatmap_C5.png": "q3_heatmap_refined_v2_C5.png",
        ROOT / "q3_diffusion/models/refined_v2/heatmap_C6.png": "q3_heatmap_refined_v2_C6.png",
    }
    for src, dst in copies.items():
        shutil.copyfile(src, img / dst)
    # Q3 報告圖「模型架構」只存在 docx 裡，原樣取出
    import zipfile
    with zipfile.ZipFile(ROOT / "reports" / "Q3_diffusion_analysis_report.docx") as z:
        (img / "q3_architecture.png").write_bytes(z.read("word/media/image1.png"))
    print(f"[輸出] web/img/ 共 {len(copies) + 1} 個檔")


if __name__ == "__main__":
    raw, meta, dls, ex, ae = export_q3()
    ref_q3(ae, raw, meta, dls)
    export_q2()
    export_report()
