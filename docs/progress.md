# ORBIT DRIFT — 進度紀錄（orbit/）

> 更新時間：2026-12-02。階段：**計畫完成，尚未開始 WP1**。
> 交付物將是單一自含的 `orbit/index.html`（WebGPU、全程序化、無引擎）。
> 本專案與根目錄的 Kelp Cathedral 海底場景完全分離；根目錄唯一的改動是
> `package.json` 的 `test` 指向 `orbit/tests/verify.js`（舊場景測試保留為 `npm run test:kelp`）。

## 1. 已完成

- **計畫文件**：`docs/plans/01-nbody-orbit.md`（環境事實、技術架構、WP1–WP9、驗收標準 A/B/C/D/E、
  風險、假設 A1–A5、自審紀錄）。
- **計畫期數值實測**（`probes/phys.js`、`probes/pred.js`，可重跑）：
  - RK4 @ h=1/240、20 個週期：max|ΔE|/E = **6.14e-12**（Verlet 3.75e-6、Euler 3.58e-1）
    → 選 RK4 為正式積分器，Euler 只留作測試基線。
  - 發射前預測（150 幀 = 600 次 RK4，3 星 + 斥力場）：**0.037–0.057 ms**（hot）。
  - 逆流單步還原：**37–50 ns**；環形緩衝 4096 步 = 17.1 s @240 Hz。
- **驗收骨架**：`tests/verify.js`（TAP，靜態階段：計畫 WP 表、驗收表齊全、
  index.html 自含／體積／內嵌 JS 語法——index.html 出現後自動啟用）。

## 2. 驗證指令

```
cd C:\project_02
npm.cmd test                      # 目前 3 passed（靜態階段）
npm.cmd run test:kelp             # 舊海底場景的 17 項測試（不受本專案影響）
node tools\mdcheck.js orbit\docs\plans\01-nbody-orbit.md   # 文件表格欄數檢查
node orbit\probes\phys.js         # 能量守恆實測
node orbit\probes\pred.js         # 預測與逆流成本實測
```

環境 auto-verify 已改盯本專案（`npm test` → `orbit/tests/verify.js`）。

## 3. 下一步（依優先序）

1. **WP1 骨架上線**：複製 `tools/cdp.js`、`tools/check.js`、`tools/shoot.js` 到 `orbit/tools/`；
   建 `orbit/index.html`（WebGPU init、resize/dpr、正交 2D 相機、背景星野、探測器、
   拖曳發射 + 單星 RK4、HUD DOM、`__game` API、幀計時）；`tests/browser.js` 接上 B1–B7。
2. **WP2 物理核心**：把物理區塊用 `/*__PHYSICS_BEGIN*/ … /*__PHYSICS_END*/` 標記，
   `tests/physics.js` 抽出後在 Node 跑 A1–A3、A7、A8。
3. WP3 CCD 與蟲洞（A4、A5）→ WP4 環形緩衝與逆流（A6、A7、B8、B9）→ WP5 三關內容（B10、B11）。

## 4. 接手必讀

- 規格優先序：**視覺品質 → 穩定幀節奏 → 小 bundle**；minified 目標 ≤ 120 KiB（硬上限 200 KiB）。
- AMD WGSL 兩個坑（沿自舊專案）：`pow()` 負底數回 NaN；**巢狀三元運算子**會讓整個 shader 解析失敗。
- 驗證瀏覽器只有 Edge 157（Chromium 157 內核），無頭模式用 `--headless=new` 且不給 `--disable-gpu`。
- 看圖額度：只讀寬度 ≤ 960 的 JPEG，同一張不重讀（`.clinerules/workflow.md` §1）。
- 尚未決定／可調整的假設：2D 頂視、能量條＝時間能量、拉弓式瞄準、撞星＝失敗（計畫 §7）。
