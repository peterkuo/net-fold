# net-fold 專案規則

此為獨立的 GitHub Pages Web App「展開圖折紙工坊（`net-fold`）」。先讀相鄰的 `../webapp-kit/AGENTS.md` 及其共用章節；無法存取時讀 [完整規則快照](docs/WEBAPP-RULES.md)。本專案具體例外優先。使用繁體中文（台灣）溝通。

- 每次施工前依共用開工流程檢查規範更新（`node tools/audit.mjs changes net-fold`、`docs/HANDOFF.md`、`docs/KNOWLEDGE.md`、`docs/RIGHTS.md`），預設嚴格隔離不讀其他專案。
- 版號採用小寫 `v` 加三位整數（`version.js` 嚴格保持 `const RELEASE = 'v001';`）；首版試作標記於畫面頁首顯示為低調的 **`v001 · Beta by TaiOne`**（純文字可選取、不可點擊）。
- 本工具為互動／帶參數設定型 App，依 R053 將「分享連結」置於**主頁頂列**（`#net=...&fold=...&c=...`）。
- 嚴格遵守 `TASTE.md`：零外部 CDN、零廉價 emoji 與卡通插畫、無印原紙幾何教具質感、按鈕 ≥ 44×44px、數字等寬不抖動。
- 開發／預覽與測試指令：
  - `node tools/prepare-preview.mjs`：確認版號並重建 `offline.html`
  - `node --test tools/verify.mjs`：靜態、18 語系、11+4+2 展開圖幾何唯一性、重疊偵測、PDF 結構與離線單檔完整測試
  - `node tools/preview.mjs`：啟動本機預覽
  - `node tools/publish.mjs`：獲授權後核對並發布（搭配 `../webapp-kit/tools/publish-app.mjs net-fold --publish --queue`）
- 本專案特有技術約束：
  - `nets.js` 與 `pdf.js` 必須維持零依賴純 JS，可在瀏覽器與 Node 雙環境運作。
  - `app.js` 會打包進 `offline.html` 與 `history/`，所有 `localStorage.getItem/setItem/removeItem` 呼叫必須維持單行寫法，禁止使用 `localStorage.clear()`、`sessionStorage`、`indexedDB` 或 `fetch(`，以通過 `history.mjs` 的嚴格隔離檢查。
  - `style.css` 禁止使用 `@import` 或 `url()`。
