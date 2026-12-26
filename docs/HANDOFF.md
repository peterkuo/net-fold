# 展開圖折紙工坊（net-fold）接手紀錄

## 目標與使用情境
- **目標族群**：台灣國小中高年級學生（並支援 18 語系）、陪讀家長與數學老師。
- **核心亮點**：內建正方體全部 11 種合法展開圖（經旋轉／翻轉 D4 等價驗證兩兩唯一）＋ 4 種常見干擾錯誤展開圖（田字塊、雙翼同側、一字長條、3×2 長方形）＋長方體／正三角柱範例；單一滑桿即時 2D↔3D 動畫摺疊與重疊碰撞偵測、四色低彩度對面顏色標記與配對檢查、純 JS 一鍵輸出含實線裁切／虛線折痕／斜紋黏貼邊的 A4 紙模列印 PDF。
- **主要裝置**：全裝置工具（行動裝置與桌機／平板並重）。

## 施工前查核與適用條件
- 查核日期：2026-12-25。
- 已讀取共用規範：`webapp-kit/AGENTS.md`、`START.md`、`docs/TASTE.md`、`design.md`、`languages.md`、`legal.md`、`publishing.md`。
- 專案為使用者在總控對話全自動授權新建：`v001 · Beta`。
- **R053 分享按鈕歸類**：屬互動／帶參數設定型工具（可分享目前展開圖、摺疊角度與塗色狀態），分享按鈕放**主頁頂列**。
- **R042 署名與回饋**：頁首純文字 `v001 · Beta by TaiOne`（`dir="ltr"`，可複製不可點擊）；「？」說明底部保留 `feedback` 連結與 MIT 授權連結（`offline.html` 保留並符合白名單）。
- **Siri 捷徑／多份安裝**：不適用（非高頻個人紀錄型工具）。
- **螢幕鍵盤**：無文字輸入表單（僅核取方塊、滑桿與按鈕）。
- **無聲音訊防休眠（R020）**：嚴格不採用；WebAudio 僅在使用者互動與摺疊達標時播放短促回饋音，並於 `visibilitychange` hidden 時自動 `suspend()`。

## 檔案分工、資料保存、版本與快取機制
- `nets.js`：純數學展開圖庫（17 組）＋3D 剛體摺疊樹＋重疊偵測＋對面判定＋自由邊黏貼邊配對引擎。
- `pdf.js`：純 JS 向量 PDF 1.4 產生器（支援自動 A4 直／橫向、實線裁切、虛線山折、斜紋梯形黏貼邊、淡化面填色、實體 mm 比例尺與多語 Canvas 標題條）。
- `app.js`：高解析度 Canvas 2D 畫布（painter's sort＋雙面紙感照明＋點按上色／拖曳旋轉防誤觸＋滾輪縮放）、WebAudio 短音、URL Hash 分享還原、偏好與塗色保存（`net-fold.state.v1`、`net-fold.language`，含 `schemaVersion: 1` 與 `try/catch`）。
- `sw.js`：瀏覽器／主畫面獨立安裝雙快取隔離，支援問號內手動更新。
- `version.js`：維持 `const RELEASE = 'v002';`，介面顯示 `v002 · Beta`。
- `history/index.json`：首版為空陣列 `[]`。

## 單檔離線版與授權
- `offline.html` 由 `node tools/offline.mjs` 產生，內嵌 CSS、JS 與完整 MIT LICENSE，保留 `feedback` 連結，零外部資源。
- 素材全為原創（`tools/icons.mjs` 繪製之十字展開圖圖示、內嵌線條 SVG 圖示、系統字型、WebAudio 合成短音），詳見 `docs/RIGHTS.md`。

## GitHub 儲存庫與清單狀態
- 儲存庫：`https://github.com/peterkuo/net-fold`（公開，`main` 分支，GitHub Pages 根目錄）
- 首版發布提交：`33525dd2e99b9549e9bfbe150d4abef2aece0928`（`v001 · Beta`）
- GitHub Pages 官方狀態：`built`（`https_enforced: true`，`error: null`）
- 正式網址：`https://peterkuo.github.io/net-fold/`
- 公開目錄投遞箱：`publish-app.mjs net-fold --publish --queue` 成功入隊（`queue id: 34`，`status: pending`），待 `webApps` 專屬窗口批次合併上架。
- Local 本機清單：已執行 `catalog.mjs --add net-fold "展開圖折紙工坊"`（`catalog.mjs --refresh` 因本機環境連 `peterkuo.github.io:443` 逾時未等待完畢，待網路環境恢復後補刷）。
- 統計：沿用 `taione` GoatCounter 固定路徑 `/net-fold/`，僅正式站線上頂層開啟時送出一次。

## 本機預覽、測試與發布指令
- `node tools/prepare-preview.mjs`
- `node --test tools/verify.mjs`（20/20 PASS）
- `node tools/preview.mjs`
- `node ../webapp-kit/tools/stability-lint.mjs net-fold --strict`（0 error / 0 warn）
- `node ../webapp-kit/tools/stability-smoke.mjs net-fold`（5/5 gates PASS）

## 本次修繕紀錄（v002 · Beta｜2026-12-26）
- 依 [docs/REVIEW.md](./REVIEW.md) 完成關鍵 Bug 與 Top 3 高槓桿修繕：
  1. **平攤拖曳旋轉 & 動態重設視角**：`app.js` `pointermove` 在 `fold === 0` 拖曳達 `6px` 時自動抬升至 `fold = 12` 進入 3D 預覽；`#resetViewBtn` 僅在視角偏離預設或縮放時顯現。
  2. **Canvas 實線／虛線分離 & 相鄰撞色標記**：`drawCanvas()` 於未完全閉合（`foldT < 0.95`）時僅對 `freeEdges` 畫實線、對 `foldEdges` 畫綠色虛線，避免實線壓掉折痕；相鄰面誤塗同色時於畫布面上同步繪製紅色警示標記。
  3. **PDF 黏貼邊開關 & 頁尾防超界**：`exportPdfBtn` 傳入 `showTabs: state.showTabs`；`pdf.js` 依 `showTabs` 決定是否繪製黏貼邊與圖例，並修正頁尾比例尺文字右對齊與 `legendBanner` 寬度上限，避免在直式 A4 或寬展開圖上重疊或超出右邊界。
  4. **單一主色焦點、R098/R099/R100 行動體驗**：`#playBtn` 改為沉穩墨色由 `#exportPdfBtn` 獨占主色；`#toast` 改為 Top Layer `popover="manual"` 並為 `#clearColorBtn` 補上 4 秒「復原（Undo）」與 18 語系翻譯；干擾圖自動停用 `#revealOppBtn`；手機版壓縮畫布與面板間距、單行緊湊頂列，並於 `≤ 480px` 保留 `2D`/`3D` 端點快切鍵（44×44px 熱區）。
- **自動化驗收**：`node tools/prepare-preview.mjs`（產出 `v002` 與 `offline.html`）、`node --test tools/verify.mjs`（20/20 PASS，新增 PDF `showTabs` 與頁尾邊界測試）、`stability-lint --strict`（0 error / 0 warn）、`stability-smoke`（5/5 gates PASS）。

## 已知限制與下一步
- 本版為 `v002 · Beta`（已具完整 18 語系、17 組展開圖、純 JS A4 PDF、離線單檔）。
- 目前 `gh` CLI 憑證不含 `workflow` scope，故首版未推送 `.github/workflows/verify.yml`（本機已完整通過 `node --test tools/verify.mjs`、`stability-lint --strict`、`stability-smoke` 與無頭 Edge E2E 實測）。後續取得 `workflow` scope 時可再補回 GitHub Actions 自動化工作流程。
- 本機直連 `peterkuo.github.io:443` 逾時（curl 28），故正式站 HTTP 200 與線上 GoatCounter 請求尚未在本機實測，待手機或外網環境開啟確認。
- **待實機測試項目**：iPhone Safari 與主畫面頂端安全區清晰度、觸控單指拖曳旋轉與點面上色體感、Android Chrome 安裝圖示與列印 PDF 預覽、實體印表機 100% 比例尺校正（40–46 mm）。
- **轉正（移除 Beta）前必做**：依 `webapp-kit/docs/PERSONA-QA.md` 進行 5 角色黑盒假人驗貨。
