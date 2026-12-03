# ORBIT DRIFT

![六個 critic 視點總覽（1280×800 擷取）](docs/preview.jpg)

一個單檔、全程序化的深空賽博龐克軌道遊戲：用萬有引力把一艘探測器彈射進目標環，
搞砸了就**按住空白鍵把時間倒帶**。

* 交付物：`index.html` 一個檔案（**113.3 KiB** raw／**78.8 KiB** minified／**27.4 KiB** gzip），
  **無引擎、無貼圖、無模型檔、無外部請求**。
* 渲染：**WebGPU**（WGSL），物理：**RK4**（可切換 Verlet／Euler）。
* 以檔案總管雙擊 `index.html` 就能玩；需要支援 WebGPU 的瀏覽器
  （Chrome／Edge 113+，本專案在 Chrome 157 + AMD Radeon 8060S 上開發）。

## 操作

| 按鍵 | 作用 |
|---|---|
| **左鍵拖曳 → 放開** | 瞄準並發射。**彈弓式**：往後拉，探測器朝反方向飛出（兩個軸都一樣）；拖越遠越快，力道以「視窗高度的比例」計算，所以換解析度或縮放視窗都不會改變手感。發射前即時畫出 150 幀的 RK4 預測虛線 |
| **SPACE（按住）** | 時間逆流，沿環形緩衝的精確歷史倒退，時間能量同步回收 |
| **Shift + SPACE** | 3× 逆流速度 |
| **右鍵拖曳** | 繞著焦點轉視角；**滾輪**縮放；**F** 解除／恢復跟隨；**C** 重置相機 |
| **Q / E** | 降低／抬高發射仰角（把軌道拉出 XZ 平面） |
| **R** | 重試（保留發射計數，會扣星） |
| **1 / 2 / 3**、**← / →** | 切換關卡 |
| **P** / **H** / **M** / **Enter** | 暫停 ／ 隱藏 HUD ／ 開關右下角頂視雷達 ／（過關時）下一關 |

## 規則

* **時間能量**是唯一的資源：飛行時持續消耗（每關 `time` 秒的額度），逆流時回收一部分。
  燒光、撞進恆星、或飛出扇區都是失敗——但失敗可以靠逆流救回來。
* **蟲洞**成對出現：進 A 出 B，**速率不變**，方向依 B 出口法線做向量旋轉
  （`v_out = R_B · diag(−1,+1,−1) · R_Aᵀ · v_in`，是純旋轉，所以 A→B→A 會回到原方向）。
* **停靠**要夠慢：進入目標環瞬間速率必須 ≤ 該關的 `vCap`，否則直接撞過去。
* ★ 計分（規則寫在 `showResult()` 旁）：一次發射成功 +3、飛行時間 ≤ 2.5×par、
  逆流用量 ≤ par；par 就是 `tests/physics.js` 的搜尋器找到的參考航線時間，
  開場畫面也會列出三關的 par。

## 技術重點

* **RK4 固定步（240 Hz）**：3D 傾斜軌道跑 20 週期的能量漂移 **6.15e-12**、
  角動量漂移 **7.19e-13**（同條件 Euler 各為 3.58e-1／1.88e-1，遠心點漂 +68%）。
  步進用時間債務（accumulator）對齊牆鐘，所以**模擬速度和螢幕更新率無關**
  （180 fps 實測 1.003× realtime；沒做 accumulator 前是 0.752×）。
* **連續碰撞檢測（CCD）**：線段–球（恆星／目標）、線段–定向圓盤（蟲洞口），
  取最早命中並在同一步內遞迴分段（最多 3 段），單步走 14 倍星半徑也不穿隧。
* **環形緩衝快照**：4096 步 ×（8 doubles + 8 floats）預配置，存位置／速度／`simTime`／能量／
  燃料／尾跡指標／蟲洞跳躍數；逆流時把 `simTime` 還原給動態源（`path(t)` 是解析式，
  所以逆回去的引力場和正飛時**完全一樣**），並關閉碰撞、鎖定相機追焦。
* **零每幀配置**：實例緩衝、HUD 字串目標、`getStats()` 回傳物件全部預配置；
  300 幀 `usedJSHeapSize` 增長 **0 MB**。
* **7 個 render pass**：bg（星野＋星雲）→ grid（時空扭曲網格＋等勢線）→ glow
  （探測器、尾跡、粒子、蟲洞、精靈，加性）→ **minimap**（右下角 viewport，同一批 instance
  換正交相機重畫）→ bright → blur×2 → composite（ACES、色散、暗角、掃描線、Bayer 抖動、sRGB）。

## URL 參數

| 參數 | 預設 | 說明 |
|---|---|---|
| `level` | 1 | 起始關卡（1–3） |
| `integ` | `rk4` | `rk4`／`verlet`／`euler`（換積分器親眼看能量漂移） |
| `dt` | 240 | 物理固定步頻（60–960） |
| `frames` | 150 | 預測虛線的長度（顯示幀數，30–600） |
| `fov` / `dist` | 50 / 19 | 視野角（度）／相機距離 |
| `grid` | 96 | 扭曲網格解析度（16–192） |
| `bloom` | 0.5 | bloom 解析度比例 |
| `hide` | — | 逗號分隔圖層：`grid,bg,glow,bloom,trail,forecast,mini`（A/B 比對用） |
| `mini` | 1 | `0` 完全不建立右下角雷達（`M` 鍵可在執行中開關） |
| `frame` | — | `0..5`：直接跳到某個 critic 幀（每個自帶相機角度與腳本飛行） |
| `cam` | — | `yaw,pitch,dist` 固定相機 |
| `energy` / `rewindGain` | 100 / 1.6 | 時間能量總量／逆流回收倍率 |
| `vmax` / `gain` | 4.6 / 0.34 | 最大發射速率／「拉滿」需要的視窗高度比例（0.34 = 拖 34% 視窗高度即滿力） |
| `dpr` / `seed` | 1 / 1 | devicePixelRatio 上限／星野種子 |
| `hud` | 1 | `0` 隱藏 HUD；`noinfo=1` 不顯示資訊列；`perf=1` 開啟量測 |

## 開發指令

都在專案資料夾（本 repo 的根目錄）執行；PowerShell 5.1 的執行原則會擋 `npm.ps1`，所以用 `npm.cmd`。

```
npm.cmd test                     # 全部驗收：靜態 7 ＋ 物理 A1–A9 ＋ 瀏覽器 B3–B27（51 項）
node tests/physics.js            # 只跑物理（純 Node，不需瀏覽器）
node tests/browser.js            # 只跑瀏覽器（無頭 Edge + 真 GPU）
node tools/check.js              # 語法 + 自含檢查 + raw/min/gzip
node tools/shoot.js --size 1280x800 --scale 0.6 --out _shots   # 6 張 critic 幀
node tools/stats.js --band 0.0-0.45 --band 0.62-1.0            # 亮度／對比／近黑占比，不用看圖
node tools/stats.js --frames 0 --hide grid,glow,trail,forecast,mini,bloom   # 隔開單一圖層
node tools/perfsum.js            # 幀時間＋heap 增長＋每 pass GPU 時間，一頁彙總
node tools/shoot.js --size 1920x1200 --scale 0.4 --perf 10 --nolimit       # 只量幀時間／heap
node tools/shoot.js --size 1920x1200 --passes 8 --copies 12                # 只量 per-pass GPU
node tools/dbg.js --args "?frame=4" --shot _dbg/a.jpg --eval "__game.getStats()"
node tools/sheet.js --out _dbg/sheet.jpg --cols 2 --w 900 _shots/*.jpg     # 多張拼成一張再看
```

工具全是零相依的 Node 腳本，靠 `tools/cdp.js` 驅動無頭 Edge（每條 CDP 指令 30 s 逾時、
整體預算到點殺整棵行程樹；`CDP_CMD_TIMEOUT_MS`／`CDP_BUDGET_MS` 可覆寫）。
輸出一律寫進 `_` 開頭的目錄（已在 `.gitignore`），可隨時重跑產生。

驗收標準與實作決策在 `docs/plans/01-nbody-orbit.md`，
目前進度／待辦在 `docs/progress.md`，效能數字在 `docs/reports/perf.md`。

## 目錄結構

```
index.html          遊戲本體（HTML + CSS + 內嵌 WGSL + JavaScript）單一檔案
tools/              截圖、數值、效能工具（cdp/shoot/dbg/stats/perfsum/sheet/region/png/check）
tests/              verify.js（彙整下列兩支）、physics.js（A1–A9）、browser.js（B3–B27）
probes/             開發期數值探針（積分器與預測器的對照，不是測試）
docs/               計畫、進度交接、效能報告、總覽圖 preview.jpg
```

## 實測（2026-12-03，Ryzen AI Max+ 395／8060S，1920×1200）

| 項目 | 實測 |
|---|---|
| `npm test` | **51/51 全綠**（靜態 7＋物理 A1–A9 共 10＋瀏覽器 B3–B27 共 34） |
| 體積 | raw 113.3 KiB ／ **minified 78.8 KiB** ／ gzip 27.4 KiB |
| 幀時間（關 vsync，10 秒視窗 n=1370，獨跑） | avg 6.81 ms、p50 6.8、p99 7.6 ms、0.1% low 30 fps（1370 幀裡 2 幀 30+ ms）、max 52.3 ms |
| 每 pass GPU 總和（7 pass） | 2.28 ms（門檻 8 ms，其中 bg+grid 2.05 ms、雷達 < 0.05 ms） |
| 300 幀 heap 增長 | 0 MB |

## 已知限制

* 本機 WebGPU 沒有 `timestamp-query`，per-pass GPU 時間用 submit-fence 估
  （做法與誤差來源寫在 `docs/reports/perf.md`）。
* 逆流期間不重算碰撞（設計如此）：逆回去之後要重新往前飛才會再判定。
* 物理是「探測器受固定場作用」的 restricted N-body——恆星按解析路徑走，
  不會被探測器拉動（這是關卡可控性的取捨，不是數值限制）。
