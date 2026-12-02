# 計畫：N 體重力 + 時間逆流 WebGPU 遊戲（project_02 / orbit）

> 獨立專案目錄：`orbit/`。與既有 `index.html`（Kelp Cathedral 海底場景）**完全分離**：
> 本專案Own 自己的 `index.html`、`tools/`、`tests/`、`docs/`；海底場景的檔案一律不改。
> 唯一動到共用檔案：根目錄 `package.json` 的 `test` 指令改指向本專案（讓環境 auto-verify
> 盯新遊戲），舊場景測試保留為 `npm run test:kelp`。

## 0. 目標與限制

瀏覽器開啟 `orbit/index.html` 即可玩：拖曳發射探測器，靠恆星重力彈弓抵達目標站，
按住空白鍵可沿精確歷史軌跡逆流回到過去。3 個難度遞增關卡，深空賽博龐克風格。

優先序（衝突時）：1) 視覺品質 → 2) 目標規格下穩定的幀節奏 → 3) 小 bundle。

硬性限制：

- 不用 Three.js / Babylon.js 或其他引擎；**WebGPU 渲染**。
- 全程序化（無貼圖／模型檔）；交付物是**單一自含的 `orbit/index.html`**，要回報 minified size。
- **每幀零 JS 配置**：所有 buffer／粒子／快照環形緩衝在開機時配置完畢；每幀只允許
  WebGPU API 必要的一次性 encoder／pass wrapper 物件（規格見 §2.9）。

目標規格：Windows 11 25H2、Chrome 157、AMD Ryzen AI Max+ 395（Radeon 8060S）、
1920×1200 全解析度、1080p High 設定下 11–16 ms（60–90 FPS），0.1% low 允許竄到 27–37 ms。

## 1. 本機環境事實（實測，非假設）

| 項目 | 實測結果 | 來源 |
|---|---|---|
| GPU / 驅動 | AMD Radeon(TM) 8060S Graphics（gfx1151）、driver 32.0.32015.16001 | `docs/plans/01-underwater-webgpu.md` §1 |
| 螢幕 | 1920×1200 @ 180 Hz（本機為內建面板，scale 100%） | 本輪 `DisplayInventory` |
| 瀏覽器 | 僅 Microsoft Edge 157.0.4341.60（Chromium 157 內核，＝規格的 Chrome 157）；無 Chrome 品牌 | 同上 |
| 無頭 WebGPU | `--headless=new` 不給 `--disable-gpu` 即可用真 GPU；rAF 以 ~181 Hz 運行 | 同上 |
| WebGPU features | timestamp-query、float32-blendable、shader-f16、rg11b10ufloat-renderable、bgra8unorm-storage、subgroups 等 | 同上 |
| WebGPU limits | maxTextureDimension2D=16384、maxStorageBuffersPerShaderStage=16、maxColorAttachments=8 | 同上 |
| WGSL 坑 | AMD 上 `pow()` 負底數回 NaN；**巢狀三元運算子會讓整個 shader 解析失敗** | `docs/progress.md` §1 |
| Node | v24.22.1（`performance.memory` 在 Chromium 可用，用于 GC 斷言） | 本輪 |

### 1.1 物理數值實測（本輪 `orbit/probes/phys.js`，可直接重跑）

兩體問題（G = M = 1、softening ε = 0.02）、初條件 e = 0.35 / a = 1.5388 / 週期 T = 11.993 s，
跑 **20 個週期**，量測比機械能漂移 max\|ΔE\|/E：

| 積分器 | 步長 h | 步數 | max\|ΔE\|/E | 遠心點 r_apo（正確值 2.078） | 57k 步實測時間 |
|---|---|---|---|---|---|
| forward Euler（基線） | 1/240 | 57,568 | **3.58e-1** | 2.512（外漂 21%，明顯螺旋） | 18 ms |
| Velocity Verlet | 1/240 | 57,568 | **3.75e-6** | 2.078（無漂移） | 6 ms |
| **RK4（選用）** | 1/240 | 57,568 | **6.14e-12** | 2.078（無漂移） | 10 ms |
| RK4 | 1/60 | 14,392 | 3.80e-9 | 2.078 | 4 ms |

結論與設計定案：

1. 採用 **RK4，固定步 h = 1/240 s**（每幀 4 步 @60 fps）；能量漂移 6e-12，20 圈不螺旋，
   比同條件 Euler 優 **10 個數量級**，此即規格的「關鍵考點」驗收數據。
2. 保留 `?integ=verlet` / `?integ=euler` 切換（Verlet 供對照，Euler 只作為測試基線，
   用來證明「禁用簡單歐拉法」不是口號）。

### 1.2 預測與逆流成本實測（本輪 `orbit/probes/pred.js`）

| 項目 | 實測值（重跑兩次） | 含意 |
|---|---|---|
| 發射前預測：150 幀 × 4 子步 = 600 次 RK4（3 恆星 + 1 斥力場） | **0.037 / 0.057 ms**（hot，JIT 熱身後） | 佔 16.7 ms 框架的 0.2–0.3%；每幀重算也無壓力 |
| 同一預測冷身第一次 | 1.065 ms | 只在拖曳當幀發生，仍小於 1/10 幀 |
| 逆流還原一步（4096×16 float 環形緩衝區內 copy） | **37–50 ns**（100k 次 3.7–5.0 ms） | 逆流可以每物理步 1 筆，不需抽稀 |
| 環形緩衝容量 | 4096 步 = **17.1 s** @240 Hz；pos/vel 用 Float64（128 KiB）＋輔助 Float32 | 20 s 內可一路退回發射點 |

## 2. 技術架構

### 2.1 視角與座標

- **2D 頂視（top-down）**正交視圖：軌道可讀性最高、bundle 最小（假設 A1，見 §7）。
- 世界座標原點在關卡幾何中心，可見範圍預設 24 × 15 世界單位（1920×1200 → 80 px/單位）。
- 相機 = `center(x,y) + zoom`，带临界阻尼平滑（不追焦過度）；`?zoom=`、`--size` 可調。
- 所有繪製在 HDR（`rgba16float`）以 **解析式 AA**（smoothstep／fwidth）完成，**不開 MSAA**
  → 省頻寬，且发光霓虹本來就不靠几何邊界。

### 2.2 物理引擎（規格考點 1）

- **狀態**：探測器 `p(x,y) v(vx,vy)`；恆星 1–3 顆（靜態或 kinematic），品質 `M_i`、半徑 `R_i`。
- **力**：`a = Σ_i G·M_i·(s_i − p)/|s_i − p|³`，加一個斥力場（§2.5）與可選徑向阻力（除題示之外，預設 0）。
- **積分**：RK4 on `(p,v)`，固定步 h = 1/240；每幀以 accumulator 決定步數（上限 8 步 = 33 ms，
  超過就丟掉多餘累加，避免 spiral of death；180 Hz 無頭 rAF 下每幀約 1.3 步）。
  成本已實測：57,568 步 10 ms → 每幀 4 步僅 **0.7 µs**，物理不是效能瓶頸。

- **softening**：ε = 0.02 只用於避免奇點；真實半徑 `R_i` 由 CCD 處理碰撞，不靠 softening 假裝撞到了。
- **能量**：`E = |v|²/2 − Σ μ_i/r_i + U_repulsor(r)`，逐步可查（測試 A1 用）。
- **移動源**：第 3 關黑洞位置是 `t` 的解析函數（lissajous），RK4 在中間階段用 `a(t + c·h)` 求值
  → 顯式 t 依賴不會破壞 4 階精度；逆流時 `simTime` 也倒退，黑洞位置永遠從 `simTime` 解析求得（不靠累加）。

### 2.3 連續碰撞檢測 CCD（規格考點 3）

- 每個子步把 `p0 → p1` 當成**線段**，對所有「可碰撞圓」（恆星、黑洞、障礙物、目標環、蟲洞門）
  解線段-圓聯立方程，取**最小 t ∈ [0,1) 且合法（正面／半徑內）**的那個作為本步事件。
- 命中後：把探測器停在 `p(t)`（殘餘時間用同一子步的剩餘段續跑，最多遞迴 3 層），再執行事件
  （撞星＝失敗、入目標＝過關、跨門＝傳送）。
- **穿隧防呆**：事件判定在「步內線段」上做，與步長無關。測試用 |v| = 30（單步位移 0.125 單位，
  為恆星半徑的 6 倍）與極端 |v| = 300 兩組，斷言不會穿透。
- 蟲洞門用「**閘線段**」（gate：長 2w、中心 `c`、法線 `n(θ)`）與步內線段求交，並用
  `dot(v, n_A) < 0` 判斷從正面進入（避免出口瞬間重新觸發）。

### 2.4 蟲洞向量變換（規格考點 3）

設 A 門中心 `a`、角度 `θ_A`，B 門中心 `b`、角度 `θ_B`，半寬比 `k = w_B / w_A`，穿越點 `q`：

- 速度（**純旋轉，速率精確守恆**）：`v_out = R(θ_B − θ_A + π) · v_in`
  - 這個旋轉把 A 的座標系硬對齊到 B：`n_A → −n_B`、`t_A → −t_B`（保持定向、不鏡射世界），
    所以從 A 正面進入（`dot(v_in, n_A) < 0`）必然變成從 B 正面朝外射出（`dot(v_out, n_B) > 0`）。
  - 純旋轉 → 速率精確守恆；兩次變換角度互為補角（和為 2π）→ **A→B→A 往返恆等**，可直接斷言。
  - 驗收：`|‖v_out‖ − ‖v_in‖| < 1e-12`；`dot(v_out, n_B) > 0`；A→B→A 誤差 < 1e-12。
- 位置用**同一個旋轉**（保持變換自洽）：`p_out = b + R(θ_B − θ_A + π) · k · (q − a) + n_B · δ`，
  `δ = 0.02` 沿出口法線外推防同幀再觸發；切向偏移按半寬比 `k` 縮放，寬門→窄門才不會被吐到門外。

- 傳送到來時記錄 `trailBreak` 旗標 → 尾跡不畫出一條橫越螢幕的假直線。

### 2.5 反重力斥力場與動態機關（第 3 關）

- 斥力場：半徑 R 的圓盤，`a_rep = +σ · w(r) · (p − c)/|p − c|³`（向外），
  `w(r) = smoothstep(0,1,1 − r/R)` 使邊界 **C¹ 連續**（硬邊界會讓 RK4 在穿邊界那一步精度掉到 1 階，
  也造成能量曲線台階）。
- 移動黑洞：M 大、`R` 小（含吸積盤視覺），路徑為解析 lissajous；吞入即失敗。
- 障礙小行星：純圓碰撞（靜態），給 CCD 多目標測試的用武之地。

### 2.6 時間逆流系統（規格考點 2）

- **環形緩衝區**（Ring Buffer）：容量 `CAP = 4096`（2 的冪，`& (CAP-1)` 取模，零配置）。
  - `stateF64 = Float64Array(CAP*6)`：`x, y, vx, vy, simTime, energy`（Float64 → 逆流後重新前飛
    仍是同一條軌道，不會因 float32 截斷而「近似走樣」）。
  - `stateF32 = Float32Array(CAP*8)`：門相位、黑洞 x/y、斥力相位、燃料、trail 寫索引、`trailBreak`、
    事件碼、flags。
  - 演算法：`head`（最近寫入）、`count`、`overwrites`；每物理步 1 筆（成本 37 ns 已實測）。
- **前飛**：積一步 → push 一筆。**逆流**（按住 Space）：**不積分**，只做「`head--` → 還原該筆」，
  因此絕對不會出現「逆流後狀態自己亂跑」；逆流速度 1×（`Shift+Space` = 3×，用跳讀 snapshot 實現，
  跳讀不影響後續逆流正確性）。
- **逆流邊界**：`count == 0`（回到發射瞬間）→ 停止，狀態回到 `AIMING`，燃料全額歸還。
- **燃料（時間能量）**：上限 100；前飛按 `100 / level.timeLimit` 每秒消耗，逆流以 **1.6×** 回收
  （規格的「燃料同步恢復」）；歸零 → `CRASHED`（時間耗盡）。假設 A2，見 §7。
- **事件 undo**：快照帶 event code，逆流越過傳送點時把 `portalJumps`／`trailBreak` 一起倒退，
  不會出現「已跳過門但位置在 A 側」的錯亂；逆流期間**不做碰撞判定**（避免倒退時又觸發撞擊循環）。
- **反閃爍規則**：畫面 100% 由 snapshot 派生（無隨機、無累加動畫），粒子用 snapshot 內的計數器
  做 seeded 偏移 → 逆流畫面與原本正向畫面逐幀對稱。

### 2.7 渲染 pass 結構（5 pass，無 MSAA）

| # | Pass | 輸出 | 內容 |
|---|---|---|---|
| 1 | Scene | HDR `rgba16float`（全解析度） | 背景 nebula（value-noise fbm 5 oct）＋三層星野＋塵；**重力場視覺**：網格扭曲（由 Σ 方向場位移）＋等勢線（`fract(k·Φ)`）；星冠／色球、黑洞吸積盤＋光子環、斥力場穹頂、蟲洞 mouths＋漩渦、預測虛線、粒子尾跡、探測器、障礙、目標環 |
| 2 | Bright | ½ 解析度 `rg11b10ufloat` | 亮度閾值提取（霓虹只讓亮的部分 bloom） |
| 3 | Blur H | 同上 | 9-tap gaussian |
| 4 | Blur V | 同上 | 9-tap gaussian（若光暈太緊，WP6 加第二級 ¼） |
| 5 | Composite | canvas `bgra8unorm` | HDR + bloom → exposure → filmic（ACES 近似）→ 色散（CA）→ scanline → vignette → **有序 dither** → sRGB |

- 每幀 GPU 工作：1 個全螢幕背景 draw + 少量 instanced draw（星／粒子／虛線／門），
  uniform 以 preallocated staging `Float32Array` 一次 `writeBuffer`。
- **粒子尾跡**：容量 2048 環形（CPU 更新，位置取 snapshot 插值），加性混合；
  等勢線與網格扭曲全部在 fragment shader 以 uniform 中的 ≤3 顆星即時算出（無 CPU 網格更新）。

### 2.8 UI / HUD 與操作

| 輸入 | 功能 |
|---|---|
| 在畫布拖曳放開 | 瞄準＋發射（**拉弓式**：`v = (anchor − current) × gain`，拖曳中即時畫 150 幀預測虛線） |
| `Space`（按住） | 時間逆流（能量條同步回收）；`Shift+Space` = 3× 逆流 |
| `R` | 重試本關（等同 HUD 重試按鈕） |
| `1` `2` `3` | 直接切關卡；HUD ◀ ▶ 按鈕同樣可切（已過關才可往後） |
| `H` / `P` / `Esc` | HUD 開關 / 暫停 / 關遮標 |

HUD（DOM overlay，賽博龐克風、非 canvas 內繪字）：左上關卡＋切換钮；右上 FPS／frame ms／GPU ms；
左下即時 `|v|`、`|a|`（重力加速度）、總能量 E、近心點；下方中央逆流能量條＋提示；右下重試钮；
過關結算面板（用時、發射次數、逆流用量、剩餘能量、★1–3 評價、下一關）。

### 2.9 每幀零配置策略

- 開機時配置：快照環形緩衝、粒子環形緩衝、預測折線 `Float32Array(150*2)`、各 pass 的
  uniform staging、instance buffer staging。
- 每幀允許的動態物件：`encoder`／`beginRenderPass`／`GPUQuerySet` wrapper（WebGPU API 本身產生）。
- HUD 以 **10 Hz** 更新 `textContent`（不在每幀熱路徑）；`getStats()` 回**同一個** object（不新建）。
- 測試斷言：300 幀的 `performance.memory.usedJSHeapSize` 增長 ≤ 8 MB（無 sawtooth 型 GC 突刺）。

### 2.10 驗證 API 與 URL 參數

`window.__game`：

| 成員 | 說明 |
|---|---|
| `ready` / `errors[]` / `info{}` | 就緒旗標、GPU＋JS 錯誤清單、目前設定 |
| `state` | `AIMING`／`FLYING`／`REWIND`／`CRASHED`／`WON` |
| `level(i)` / `levels` / `retry()` | 關卡切換與重試 |
| `launch(vx,vy)` / `setAim(x,y)` / `rewind(on, rate)` | 腳本化操作（測試用） |
| `history{head,count,capacity,overwrites,buffer}` | 環形緩衝區內臟（測試直接查） |
| `auditRewind(n)` | 逆流 n 步，回傳與原始軌跡的 max 位置誤差（反閃爍／精確逆流斷言） |
| `getStats()` / `resetStats()` / `frameLog()` / `gpuLog()` | 幀時間與 per-pass GPU ms（submit-fence） |
| `frames[]` / `showFrame(name)` | 6 個固定拍攝場景：`l1-aim`（拖曳中＋預測虛線）、`l1-slingshot`（繞星中段＋尾跡）、`l1-crash`（撞星特效）、`l2-fig8`（雙星八字）、`l2-portal`（穿越瞬間）、`l3-blackhole`（移動黑洞＋斥力場） |
| `hide(name)` / `hud(bool)` / `hideOverlay()` | 圖層 A/B、HUD 開關 |

URL 參數：`?level=1`、`?integ=rk4|verlet|euler`、`?dt=240`、`?perf=1`、`?noinfo=1`、
`?frame=l1-aim`（直接進入某拍攝場景）、`?hud=0`、`?dpr=1`、`?zoom=24`、`?seed=1`（背景隨機種子固定）。

### 2.11 關卡設計（3 關、難度遞增）

| 關 | 名稱 | 組成 | 時間能量／捕獲速率 | 過關關鍵 |
|---|---|---|---|---|
| 1 | 單星引力彈弓 | 1 恆星（M=1.0, R=0.9）中央偏左、障礙小行星弧、目標環在右上 | 60 s／\|v\| ≤ 2.2（寬） | 直打會撞小行星 → 必須繞星取得偏折；學習發射與逆流 |
| 2 | 雙星八字與蟲洞 | 2 恆星（M=0.60/0.45，相距 3.4）、封閉障壁牆、蟲洞對 A/B、小行星叢 | 80 s／\|v\| ≤ 1.5 | 雙星間八字走廊＋非穿蟲洞不可進入被牆包住的目標 |
| 3 | 移動黑洞與斥力場 | 1 恆星 + 1 移動黑洞（lissajous、M=1.15）、2 個斥力圓盤、慢速移動的目標環 | 100 s／\|v\| ≤ 0.9（嚴） | 算好黑洞週期窗口，並用斥力場減速以滿足捕獲速率 |

### 2.12 orbit/ 目錄結構（目標態；標 ★ 者本輪已建立）

```
orbit/
  index.html              單一自含交付檔（HTML + CSS + WGSL + JS），WP1 建立
  package.json            ★ scripts.check / scripts.test（npm test 於此目錄亦可用）
  tools/
    cdp.js                無頭 Edge CDP 驅動（複製自根 tools 後獨立）—— WP1
    check.js              語法 + 自含 + raw/min/gzip 體積—— WP1
    shoot.js              批次截圖 + --perf 幀時間 + --size 1920x1200—— WP1
  tests/
    verify.js             ★ TAP 主腳本（靜態階段已上線，WP1 接上瀏覽器階段）
    physics.js            A1–A8：由 index.html 抽出物理區塊在 Node 跑—— WP2
    browser.js            B3–B11：CDP 瀏覽器斷言—— WP1/WP4
  probes/
    phys.js pred.js       ★ 計畫期數值實測（能量守恆、預測與逆流成本）
  docs/
    plans/01-nbody-orbit.md  ★ 本檔
    progress.md              交接檔（已完成／實測數字／待辦／工具用法）
    reports/perf.md          效能報告—— WP7
    reports/critic.md        視覺評審紀錄—— WP8
```

- 過關條件：進入目標環圓盤且 `|v| ≤ v_capture`（L1 寬鬆、L3 嚴格），否則掠過（可用逆流調速）。
- 評價 ★：以發射次數／用時／逆流用量計算（規則在 WP5 定案並寫入程式註解）。

## 3. 工作包（順序與驗收）

| # | 工作包 | 內容 | 驗收條件 |
|---|---|---|---|
| WP1 | 骨架上線 | `orbit/` 結構、WebGPU init、resize/dpr、正交 2D 相機、HUD DOM、`__game`、幀計時；背景星野 + 探測器 + 拖曳發射 + 單星 RK4 | 無頭截圖可見星野與探測器；`__game.ready`；`errors` 空；拖曳有預測虛線；`npm test` 骨架斷言全綠 |
| WP2 | 物理核心 | RK4／Verlet／Euler 可切換、多星＋斥力＋移動源力場、能量計算、固定步 accumulator | 測試 A1–A3、A7、A8 綠（能量守恆 6e-12 級、Euler 基線明顯差） |
| WP3 | CCD 與事件 | 線段-圓最早命中、遞迴分段、撞星／過關／蟲洞閘；蟲洞旋轉鏡射变换 | A4（高速不穿隧）、A5（速率守恆／正向射出／往返恆等）綠 |
| WP4 | 環形緩衝＋逆流 | snapshot 編解碼、push/pop、逆流、燃料回收、trail 斷點、事件 undo | A6、A7 綠；瀏覽器 B8（逆流 20 幀亮度相鄰差 ≤ 0.05）、B9（逆流贖回撞星）綠 |
| WP5 | 關卡內容 | 3 關資料驅動（星／障礙／蟲洞／斥力／目標／黑洞路徑）、結算面板、★、關卡鎖定 | B10（L1 腳本過關＋結算）、B11（各關组成符合規格）綠；`1/2/3`、`R` 可用 |
| WP6 | 視覺表現 | 等勢線＋網格扭曲、星冠／吸積盤、粒子尾跡、蟲洞漩渦、bloom／filmic／CA／scanline／dither | 6 個 `frames` 非黑非白；critic 首輪回報（無 blocker）；`?hide=` 圖層 A/B 可比較 |
| WP7 | 效能調校 | pass 解析度、fbm octaves、粒子數、per-pass submit-fence | C1（1200p avg ≤ 11 ms、p99 ≤ 20 ms）、C2（300 幀 heap 增 ≤ 8 MB）、C3（GPU 總和 ≤ 8 ms） |
| WP8 | critic 迴圈 | ≥ 2 輪「只看圖」評審 → 修 → 再驗，數字寫進 `orbit/docs/progress.md` | 無 major；minor 逐輪減少 |
| WP9 | 交付 | README、progress、體積與效能報告、全量 `npm test` | `npm test` 全綠；回報 raw／minified／gzip；文件表格 `mdcheck` 通過 |

## 4. 驗收標準（本計畫的「完成」定義）

### A. 物理與資料結構（Node 直測，不需瀏覽器：`node orbit/tests/physics.js`）

從 `index.html` 以標記 `/*__PHYSICS_BEGIN*/ … /*__PHYSICS_END*/` 抽出物理區塊在 Node 求值，
所以測的是**同一份上線程式碼**，不是另一份測試專用實作。

| ID | 斷言 | 門檻 | 本輪實測依據 |
|---|---|---|---|
| A1 | RK4 能量守恆（e=0.35, h=1/240, 20 週期） | max\|ΔE\|/E ≤ 1e-8 | 6.14e-12 |
| A2 | 同條件 Euler 基線「明顯差」 | max\|ΔE\|/E ≥ 1e-1 且 r_apo 漂移 ≥ 15% | 3.58e-1；+21% |
| A3 | Velocity Verlet 對照 | max\|ΔE\|/E ≤ 1e-5 | 3.75e-6 |
| A4 | CCD 高速不穿隧（測試星半徑 0.9；\|v\| = 300 單步 1.25 單位 ≈ 1.4 R，與 \|v\| = 3000 單步 12.5 單位 ≈ 14 R 的純穿隧區） | 0 次穿透；命中時刻與解析解差 ≤ 1e-6 | 待 WP3 |
| A5 | 蟲洞變換 | 速率差 < 1e-12；`dot(v_out,n_B)>0`；A→B→A 誤差 < 1e-12 | 待 WP3 |
| A6 | 環形緩衝區 | 寫入 capacity+K 後順序正確、最舊被覆蓋、`overwrites` 正確、`buffer` 同一個物件（無重新配置） | 待 WP4 |
| A7 | 逆流精確度 | 記 500 步 → 逆流 500 步，逐步 max\|Δp\| ≤ 1e-9 | 待 WP4 |
| A8 | 預測虛線＝實際軌跡 | 同初速下逐幀位置差 ≤ 1e-9；150 幀成本 ≤ 0.2 ms | 0.037／0.057 ms 實測 |

### B. 瀏覽器（headless Edge + 真 GPU：`npm test`，TAP 逐項輸出）

| ID | 斷言 | 門檻 |
|---|---|---|
| B1 | 自含：無 `<script src>`／`<link>`／media 元素／`fetch()`／XHR／ES module 語法／CSS `url()` | 0 命中 |
| B2 | 體積：minified ≤ 200 KiB（目標 ≤ 120 KiB） | 以 esbuild 計 |
| B3 | `__game.ready` 且 canvas 真的拿到 WebGPU device | true |
| B4 | 渲染迴圈推進 | 1 s 內 ≥ 12 幀 |
| B5 | 執行期零外部請求 | `performance` resource entries = 0 |
| B6 | 6 個 `frames` 場景可切換且非空白 | 每張 sd > 0.05、range > 0.3、0.03 < mean < 0.97 |
| B7 | 無 console error／例外／GPU error | 皆 0 |
| B8 | 逆流無閃爍且精確 | 逆流中連續 20 幀的平均亮度相鄰差 ≤ 0.05；`auditRewind(300)` ≤ 1e-9 |
| B9 | 逆流贖回失敗 | 發射→撞星（CRASHED）→按住 Space → 回到 FLYING／AIMING 且能量條上升 |
| B10 | 過關流程 | L1 以腳本初速入目標 → `WON`、結算面板數值齊全、★ ∈ 1..3 |
| B11 | 關卡內容 | L1: 1 星/0 對蟲洞；L2: 2 星/1 對蟲洞；L3: 含移動黑洞＋≥1 斥力場 |

### C. 效能（`node orbit/tools/shoot.js --perf`，1920×1200 dpr=1）

| ID | 斷言 | 門檻 |
|---|---|---|
| C1 | 幀時間（關 vsync） | avg ≤ 11 ms、p99 ≤ 20 ms；記錄 max 與 0.1% low |
| C2 | 零配置 | 300 幀 `usedJSHeapSize` 增長 ≤ 8 MB（無 GC 鋸齒） |
| C3 | per-pass GPU ms（submit-fence） | 5 pass 總和 ≤ 8 ms |

### D. 體積

`npm run check` 回報 **raw／minified／gzip** 三個數字，寫進 `orbit/docs/progress.md` 與 README。

### E. 視覺評審（critic）

6 張 ≤960 寬 JPEG（每張 ~100 KB，遵守看圖額度），rubric：構圖、霓虹色一致性、
重力場等勢線可讀性、粒子尾跡順滑度、蟲洞辨識度、HUD 對比與可讀性、banding、閃爍／破圖。
停止條件：無 blocker／major，minor 收斂（≤ 2 項且有記錄）。

**完成的定義**：A1–A8、B1–B11、C1–C3 全部綠燈（`npm test` 一次跑完），D 的三個體積數字與
E 的 critic 結案判定寫進 `orbit/docs/progress.md` 與 `orbit/README.md`，且 `orbit/index.html`
可用檔案總管雙直接開啟遊玩（無需 build、無需伺服器）。

## 5. 風險與對策

- **WGSL 編譯**（最常見失敗源）：AMD 巢狀三元運算子禁忌、`pow()` 負底數 NaN → 用 `if/var`、
  自訂 `cube()`；每次改 shader 一定看 `__game.errors` 與截圖。
- **逆流遇上動態源**：黑洞／門相位必須只從 snapshot 的 `simTime` 解析求得，不得用累加 → 免錯亂。
- **逆流中的事件反覆**：逆流時關閉碰撞判定，只在「恢復前飛」後才重新檢查事件。
- **斥力場邊界不連續** → `smoothstep` 窗（C¹），避免 RK4 精度崩掉與能量台階。
- **每幀配置偷跑**（最容易被忽略）：instance staging 組裝、HUD 字串、`getStats()` 回物件——
  全部預配置；用 C2 斷言守。
- **bundle 膨脹**（shader 字串是大宗）：共用 noise／hash 函數，避免每個 shader 重複貼上；
  B2 的 120 KiB 目標作為預警線。
- **180 Hz 無頭 rAF** 讓 per-frame 計數與時間基準則不同：效能量測一律用 `--nolimit`（關 vsync）
  與 `--perf` 兩組並列，沿用舊專案已驗證的量測方式。

## 6. 相關的既有文件

| 檔案 | 用途 |
|---|---|
| `docs/plans/01-underwater-webgpu.md` | 上一份計畫；§1 本機環境事實（GPU／瀏覽器／WebGPU features、timestamp 限制）直接沿用 |
| `docs/progress.md` | 上一專案交接文件；§1 的 WGSL 坑（巢狀三元、`pow` 負底數）與量測陷阱為本專案必讀 |
| `docs/reports/perf.md` | submit-fence per-pass 量測方法與坑（本專案 `gpuLog()` 沿用同一思路） |
| `.clinerules/workflow.md` | 看圖額度（≤960 JPEG）、測試自結、git、交接規則 |
| `tools/cdp.js` | 舊專案的無頭 Edge CDP 驅動（30 s／指令、180 s 預算）——本專案 `orbit/tools/cdp.js` 以它為藍本複製，之後獨立演化 |

## 7. 假設（自行決定的小細節，如要改請說）

- **A1 視角**：2D 頂視（非 3D）。軌道力學可讀性最高、bundle 最小、幀時間最穩。
- **A2 燃料語意**：依規格「逆流時燃料同步恢復」→ 能量條 = **時間能量**，前飛消耗、逆流回收；
  歸零＝時間耗盡而失敗。發射速度另有上限（`v_max ≈ 4.2`），避免「無腦大力出軌」。
- **A3 瞄準方式**：拉弓式拖曳（`v = (anchor − current) × gain`）；單擊空白鍵也可快速發射上次設定。
- **A4 撞星＝失敗**（可靠逆流贖回），障礙小行星為彈性地表反彈（第 2 關開始有）。
- **A5 驗證瀏覽器**：本機僅 Edge 157（Chromium 157 內核）→ 用它驗證，等同規格的 Chrome 157。

## 8. 自審紀錄

| 輪 | 檢查重點 | 發現與修正 |
|---|---|---|
| 1 | 蟲洞變換公式是否自洽（速率守恆、正向射出、往返恆等） | 原稿把「對閘面鏡射」與「純旋轉」混寫，且位置式用了不同角度：鏡射版與旋轉版的**切向分量符號相反**，且鏡射版不滿足 A→B→A 恆等 → 定案採純旋轉 `R(θ_B − θ_A + π)`（`n_A→−n_B`、`t_A→−t_B`），位置式改用同一個旋轉（§2.4） |
| 1 | accumulator 上限與效能是否吻合實測 | 原寫「上限 4 步」在瀏覽器卡頓 100 ms 時會白白丟時間 → 改為 8 步（33 ms），並補上「每幀 4 步僅 0.7 µs」實測依據（§2.2） |
| 1 | CCD 測試速度是否真的落在穿隧區 | 原寫 \|v\|=30/300，但單步位移 0.125 單位只有星半徑的 0.14 倍，測不到穿隧 → 改為 \|v\|=300（1.4 R）與 3000（14 R）（A4） |
| 1 | 驗收門檻有無憑空數字 | A1–A3、A8 全綁上 `orbit/probes/` 的實測值（6.14e-12 / 3.58e-1 / 3.75e-6 / 0.0374 ms）；其餘（A4–A7）老實標「待 WP3/WP4」 |
| 1 | 關卡規格是否可驗證 | 關卡表補上時間能量與捕獲速率（B10/B11 才有可斷言的數值）（§2.11） |
| 1 | 目錄與工具是否落地、簡繁混字 | 新增 §2.12 目標態目錄（區分已建立／待建立）；修正「障碍→障礙」「阶段→階段」「丢掉→丟掉」「简单→簡單」等簡體字 |

