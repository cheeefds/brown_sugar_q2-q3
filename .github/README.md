# 黑糖同步螢光光譜：Q2、Q3 報告網頁

**線上網頁：<https://cheeefds.github.io/brown_sugar_q2-q3/>**

一頁看完兩題的成果，最上面可以直接動手試：

| 區塊 | 做什麼 |
|---|---|
| **Q3 生成** | 選產品或輸入成分條件，用條件式 latent diffusion 生成光譜熱力圖，並和真實光譜比對誤差 |
| **Q2 判定** | 判斷未知黑糖最像哪個已知產品、可信度多少。附 U1–U8 範例，也可以上傳自己的 xlsx |
| **報告 + 名詞解釋** | Q2、Q3 的方法與結果，以及看不懂的名詞 |

模型都在瀏覽器裡計算，不需要伺服器。網頁上的圖和數字全部來自專案的實際輸出。

## 本機打開

直接用瀏覽器打開 [`web/index.html`](../web/index.html) 就能用。Q2 的模型權重約 20 MB，按下判定時才會載入。

## 檔案

```
web/
├─ index.html          頁面
├─ css/  js/           樣式與程式（engine.js 是瀏覽器端的模型計算）
├─ data/               匯出的模型權重、報告數據、U1–U8 範例光譜
├─ img/                報告圖
├─ examples/           Q2 上傳用的範例 xlsx
├─ vendor/             讀取 xlsx 的函式庫（SheetJS）
└─ build/              匯出與驗證腳本（不會發布到網頁）
```

`web/build/` 的兩支腳本需要完整的專案資料夾，這個 repo 只放了網頁部分：

- `export_web_data.py`：從專案的模型與輸出重新匯出 `web/data/`
- `verify_engine.mjs`：確認網頁的計算結果和 Python 原程式一致

## 發布

push 到 `main` 且 `web/` 有變動時，[`workflows/pages.yml`](workflows/pages.yml) 會自動把 `web/`（不含 `build/`）發布到 GitHub Pages。

## 注意

這個網頁公開了 `web/data/` 裡的模型權重與真實光譜（Q3 訓練光譜、Q2 的 U1–U8 原始光譜），以及 `web/examples/` 的範例 xlsx。
