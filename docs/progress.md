# ORBIT DRIFT — 進度紀錄（orbit/）

> 更新時間：2026-12-02（第 2 輪自審完成）。階段：**計畫定案（3D 透視），尚未開始 WP1**。
> 交付物將是單一自含的 `orbit/index.html`（WebGPU、全程序化、無引擎）。
> 本專案與根目錄的 Kelp Cathedral 海底場景完全分離；根目錄唯一的改動是
> `package.json` 的 `test` 指向 `orbit/tests/verify.js`（舊場景測試保留為 `npm run test:kelp`）。

## 1. 已完成

- **視角定案**：**3D 透視**（使用者選擇），XZ 為名義軌道平面、+Y 為上，軌道相機可右鍵旋轉／
  滾輪縮放；計畫已全面改寫為 3D（含 §5.1 的 3D 風險表與 B12「物理與相機分離」驗收）。
- **計畫文件**：`docs/plans/01-nbody-orbit.md`（環境事實、技術架構、WP1–WP9、驗收標準 A1–A9 /
  B1–B12 / C1–C3 / 體積 / critic、風險與 §5.1、假設 A1–A5、自審紀錄 2 輪）。
- **計畫期數值實測**（`probes/phys.js`、`pred.js`、`phys3d.js`，可重跑）：
  - **3D 傾斜軌道（i=30°、e=0.35）跑 20 週期、h=1/240**：RK4 max|ΔE|/E = **6.15e-12**、
    max|ΔL|/L = **7.19e-13**（Verlet 3.75e-6／2.39e-14；Euler 3.58e-1／1.88e-1，遠心點 2.078→3.484）
    → 選 RK4 為正式積分器，Euler 只留作測試基線；角動量守恆成為驗收項目 **A9**。
  - 發射前預測（150 幀 = 600 次 RK4，3 星＋斥力球）：**0.049–0.098 ms**（hot 三次；≤0.6% 幀預算，
    門檻 0.2 ms）。
  - 逆流單步還原：**37–50 ns**；環形緩衝 4096 步 = 17.1 s @240 Hz（8 doubles/筆 = 256 KiB）。
  - **蟲洞 3D 框架變換**（4 組任意朝向）：速率差 **0.00**、A→B→A 往返 **2.54e-16**、
    `dot(v_out,n_B) = −dot(v_in,n_A)` 誤差 **1.11e-16** → 變換式定案 `M = R_B·diag(−1,+1,−1)·R_Aᵀ`。
- **驗收骨架**：`tests/verify.js`（TAP，靜態階段：計畫 WP 表、驗收表齊全、
  index.html 自含／體積／內嵌 JS 語法——index.html 出現後自動啟用）。

## 2. 驗證指令

```
cd C:\project_02
npm.cmd test                      # 目前 3 passed（靜態階段）
npm.cmd run test:kelp             # 舊海底場景的 17 項測試（不受本專案影響）
node tools\mdcheck.js orbit\docs\plans\01-nbody-orbit.md   # 文件表格欄數檢查
node orbit\probes\phys.js         # 2D 能量守恆實測
node orbit\probes\pred.js         # 2D 預測與逆流成本實測
node orbit\probes\phys3d.js       # 3D 能量／角動量守恆、3D 預測成本、蟲洞框架變換
```

環境 auto-verify 已改盯本專案（`npm test` → `orbit/tests/verify.js`）。

## 3. 下一步（依優先序）

1. **WP1 骨架上線**：複製 `tools/cdp.js`、`tools/check.js`、`tools/shoot.js` 到 `orbit/tools/`；
   建 `orbit/index.html`（WebGPU init、resize/dpr、**3D 透視軌道相機＋手寫 4×4 矩陣**、
   背景星野、扭曲引力網格、球體探測器、左鍵拖曳發射＋右鍵轉視角、單星 RK4、HUD DOM、
   `__game` API、幀計時）；`tests/browser.js` 接上 B1–B7、B12。
2. **WP2 物理核心**：把物理區塊用 `/*__PHYSICS_BEGIN*/ … /*__PHYSICS_END*/` 標記，
   `tests/physics.js` 抽出後在 Node 跑 A1–A3、A7、A8、A9。
3. WP3 CCD 與蟲洞（A4、A5）→ WP4 環形緩衝與逆流（A6、A7、B8、B9）→ WP5 三關內容（B10、B11）。

## 4. 接手必讀

- 規格優先序：**視覺品質 → 穩定幀節奏 → 小 bundle**；minified 目標 ≤ 120 KiB（硬上限 200 KiB）。
- AMD WGSL 兩個坑（沿自舊專案）：`pow()` 負底數回 NaN；**巢狀三元運算子**會讓整個 shader 解析失敗。
- 驗證瀏覽器只有 Edge 157（Chromium 157 內核），無頭模式用 `--headless=new` 且不給 `--disable-gpu`。
- 看圖額度：只讀寬度 ≤ 960 的 JPEG，同一張不重讀（`.clinerules/workflow.md` §1）。
- 已定案：視角＝**3D 透視**（計畫 §7 A1）。仍可調整的假設：能量條＝時間能量、左鍵拉弓式瞄準
  （方向鎖相機影像平面）、撞星＝失敗（計畫 §7 A2–A4）。
- 3D 的最大風險不是物理（已實測到 1e-12 級）而是**深度可讀性**與**overdraw**：
  見計畫 §5.1 的七項風險表與降載階梯（§2.7 末）；降載一律不降輸出解析度。
