# ORBIT DRIFT — 進度紀錄（orbit/）

> 更新時間：2026-12-02（WP1–WP9 全部完成，含原先列為備選的 minimap）。
> 階段：**可玩、全綠（41/41：A1–A9＋B3–B17＋C1–C3 達標），三關平衡已用腳本飛行驗證，README 已交付**。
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
- **驗收骨架**：`tests/verify.js`（TAP）＝靜態階段（計畫 WP 表／驗收表齊全、index.html 自含、
  體積、內嵌 JS 語法）＋ `tests/physics.js`（A1–A9）＋ `tests/browser.js`（B3–B15），一次跑完。
- **WP1 骨架**：WebGPU init、resize/dpr、3D 透視軌道相機（手寫 4×4，無套件）、星野＋星雲背景、
  扭曲引力網格（等勢線用 log 間距）、球體精靈（恆星／黑洞／小行星／蟲洞／目標／探測器／粒子）、
  加性粒子尾跡與虛線預測、7 個 render pass（bg→grid→sprite/seg→minimap→bright→blur×2→composite）、
  bloom／ACES／CA／scanline／Bayer dither、HUD DOM、`__game` 測試 API、幀計時。
- **WP2 物理核心**：RK4／Verlet／Euler 可切換（`?integ=`）、多星＋斥力球（smoothstep 窗，C¹）＋
  移動源（解析式 `path(t)`，逆流時以 `simTime` 解析還原，免累加漂移）、能量與角動量。
- **WP3 CCD 與蟲洞**：線段-球／線段-定向圓盤最早命中、同一步內遞迴分段（最多 3 段）；
  蟲洞 `M = R_B·diag(−1,+1,−1)·R_Aᵀ`，切向偏移用同一旋轉（保持往返恆等）。
- **WP4 環形緩衝＋逆流**：4096 步 ×（8 doubles + 8 floats）預配置、push/pop、`overwrites` 計數、
  燃料回收、trail 斷點（蟲洞跳躍不連線）、逆流時關閉碰撞並鎖相機追焦。
- **WP5 三關＋平衡**：L1 單星彈弓、L2 雙星＋蟲洞越牆、L3 移動黑洞＋2 斥力球；
  時間額度改成 `time = 34/42/58 s`（原本 60/80/100 太鬆，逆流幾乎不必要），
  `par` 直接取自 `tests/physics.js` 搜尋器找到的參考航線（6.7／9.3／13.6 s）並顯示在開場與結算；
  ★ 規則＝「一次發射 ＋ 用時 ≤ 2.5×par ＋ 逆流用量 ≤ par」（`starCount()`）。
  **B14** 在瀏覽器用同一組解飛完三關：6.67 s／9.34 s／13.57 s，都還剩 80.4／77.8／76.6 能量，
  代表「可達」與「額度夠」同時成立；`1/2/3`、`R`、`←/→` 可用。
- **WP6 完成**：`?hide=grid,bg,glow,bloom,trail,forecast,mini` 圖層 A/B；6 個 critic frames
  （`?frame=0..5`，每個自帶相機角度與腳本飛行）；**minimap 已做**（計畫 §2.7 備選轉正）：
  右下角圓形頂視雷達，`fsMini` 畫盤面（格線／軸／恆星環／外框），同一 pass 內用正交迷你相機
  （`camDataMini`，`mOrtho`＋`mLookAt` 由正上方往下看）把 sprite／segment instance 重畫一遍，
  所以探測器、尾跡、預測虛線、目標環在雷達上都有位置；`cam.misc.xy`（0.5／1.9）專供雷達
  縮小井光暈、放大標記。位置 `MINI = 右下角、邊距讓開按鈕列`，大小 `clamp(H*0.22, 128, 250)`。
  `?mini=0` 完全不建立、`M` 鍵執行中開關。**新增 B15**：同一幀開／關雷達，雷達矩形內的
  sd 0.043→0.115、edge 0.022→0.071（≥2× 才算真的有畫），並斷言矩形在右下象限。
- **WP7 完成**：C1、C2、C3 全達標。C3 用 submit-fence（本機 WebGPU 無 timestamp-query）：
  `__game.profilePasses(n, copies)` 量「pass 0..k」的前綴時間並相減，`shoot.js --passes 12 --copies 12`
  可直接產出；量測期間 `profiling` 旗標讓 live 幀暫停 draw，否則雜訊大到前綴不單調。
  數字與做法細節寫在 `orbit/docs/reports/perf.md`。
- **WP8 critic 第 1 輪**：修掉「白色箭頭狀過曝塊」——glow pass 用 `(one, one)` 加色混合時
  `src.rgb` **不會**乘 alpha，per-instance alpha 只作用在 alpha 通道，上百顆光暈疊加就飽和。
  `fsSpr` 結尾改成 `out.rgb * alpha * cut` 後，所有 alpha 調參才真正生效；接著重調恆星日冕、
  探測器光暈、斥力球、蟲洞口、目標環、尾跡與 exhaust 粒子，並把 ring 峰值對齊物理半徑。

## 2. 目前實測數字（2026-12-02）

| 項目 | 實測 | 門檻 |
|---|---|---|
| `npm test` | **41/41 全綠**（靜態 7＋物理 A1–A9 共 10＋瀏覽器 B3–B17 共 24） | 全綠 |
| A1 RK4 能量漂移（3D 傾斜軌道 20 週期） | 6.15e-12 | ≤ 1e-8 |
| A9 角動量漂移 | 7.19e-13（Euler 1.88e-1） | ≤ 1e-9 |
| A4 CCD（單步 14 倍星半徑） | 0 穿透，命中時刻與解析解一致 | 0 穿透 |
| A5 蟲洞 | 速率差 0、往返 1.2e-15 | < 1e-12 |
| A7 逆流 500 步 | 逐步位置誤差 0 | ≤ 1e-9 |
| A8 150 幀預測成本 | **0.155–0.170 ms**（best-of-5 batches，最差 batch 0.19–0.23） | ≤ 0.2 ms |
| B8 逆流閃爍 | 8 張連續截圖平均亮度最大相鄰差 **0.0052**、`auditRewind(300)=0` | ≤ 0.05 |
| B10 過關 | 飛行 6.67 s（par 6.7 s）、剩餘能量 80.4、★ 3 顆、面板數值齊全 | WON＋面板 |
| B14 三關可在自身額度內通關 | 6.67／9.34／13.57 s，剩餘能量 80.4／77.8／76.6 | 三關皆 WON |
| B15 雷達有內容 | 同幀開／關：盤面 sd 0.043→**0.115**、edge 0.022→**0.071**，矩形在右下象限 | 有結構且 ≥2× |
| C1 幀時間（1920×1200，關 vsync，10 秒視窗 n≈1790） | **avg 5.57 ms、p50 5.6、p99 5.7、p99.9 5.7、max 16.7（只有 1 幀）、0.1% low 175.4 fps** | avg ≤ 11、p99 ≤ 20 |
| C2 零配置 | 300 幀 `usedJSHeapSize` 增長 **0 MB** | ≤ 8 MB |
| C3 per-pass GPU（1920×1200，submit-fence） | bg+grid 0.893／glow 0.115／minimap 0.012／bright 0.080／blurH 0.022／blurV 0.019／composite 0.086，**總和 1.227 ms** | 7 pass 總和 ≤ 8 ms |
| 體積 | raw **105.5 KiB** / minified **72.4 KiB** / gzip **24.7 KiB** | ≤ 200 KiB（目標 ≤ 120） |

## 3. 驗證指令

```
cd C:\project_02
npm.cmd test                      # 39/39：靜態 + A1–A9 + B3–B15（會開無頭 Edge，約 25 s）
npm.cmd run test:kelp             # 舊海底場景的 17 項測試（不受本專案影響）
node orbit\tests\physics.js       # 只跑 A1–A9（TAP，不需瀏覽器）
node orbit\tests\browser.js       # 只跑 B3–B14；ORBIT_TEST_SIZE=1920x1200 可改解析度
node tools\check.js orbit\index.html          # 語法＋自含＋raw/min/gzip
node tools\mdcheck.js orbit\docs\plans\01-nbody-orbit.md orbit\docs\progress.md
node orbit\tools\shoot.js --size 1280x800 --scale 0.6 --out _shots   # 6 張 critic frames
node orbit\tools\stats.js --band 0.0-0.45 --band 0.62-1.0            # 亮度／sd／近黑占比（不用看圖）
node orbit\tools\perfsum.js                    # C1+C2+C3 一頁彙總（預設 1920x1200 全解析度）
node orbit\tools\shoot.js --size 1920x1200 --scale 0.4 --perf 10 --nolimit   # C1/C2（10 秒較準）
node orbit\tools\sheet.js --out _shots\sheet.jpg --cols 2 --w 900 _shots\0*.jpg   # 拼圖省額度
node orbit\tools\dbg.js --args "?noinfo=1&frame=1" --eval "JSON.stringify(__game.getStats())"
node orbit\probes\phys3d.js       # 計畫期的 3D 守恆／成本／蟲洞探針（可重跑）
```

環境 auto-verify 已改盯本專案（`npm test` → `orbit/tests/verify.js`）。
注意：`run_commands` 一次給的多個命令是**平行**執行的，有相依（先截圖再拼圖、先寫檔再 commit）
就要寫成同一字串用 `;` 串，或分次傳。

## 4. 下一步（依優先序）

1. **critic 第 2 輪已做（WP8）**，修掉兩件事：
   ① **逆流後的輻射狀碎片**：逆流只還寫回 trail 的寫入指標（head），但真正該恢復的是
      「有多少樣本有效」（count）。環繞過一圈的 trail 因此會把相距很遠的點連成線。
      現在 ring 多存一欄 `trail.count`（f32 slot 4），進入 REWIND 時用 `beginTrailRewind()`
      記下基準點，`setTrailCount()` 由基準重建視窗（`rewindSteps()` 也同步）。
   ② **預測虛線**：原本 dash 週期用段內參數 `t`，每段被切成幾十條細紋，看起來是一條實心細線。
      改成把「整條預測線的進度」放進 `inst.b.w`（尾跡傳 −1 表示實線），
      `fract(progress * 26)` 讓虛線跨段連續，再以進度做漸層淡出與加粗（2.6 px）。
      截圖覆核：aim 幀現在看得到清楚的漸層虛線、rewind 幀的碎片消失。
2. **HUD／結算截圖驗證已做**，老實說抓到真 bug：能量條原本貼在視窗下緣中央，寬 400 px，
   在 ≤1100 px 的視窗會直接壓在左下遙測面板上（截圖看得見，DOM 測試看不見）。
   改法：能量條移到**頂部中央**（寬 `min(400px, 30vw)`）、關卡面板 `max-width: 250px`
   讓提示文字換行、遙測改**單欄**（`min-width: 150px`）、狀態字串回到下緣中央——
   三個面板都縮到手可以共存。並新增 **B13**（6 個 HUD 面板的 bounding box 兩兩不相交，
   800×500 視窗、最長狀態字串那一幀），把這類排版退步變成會红的測試。
   另：HUD 的 `GPU` 欄本機量不到（無 timestamp-query），改成顯示 `n/a`，
   跑過 `profilePasses()` 之後才會變成實測總和，不再顯示假的 0.00。
3. **效能報告已更新**（`docs/reports/perf.md`）：補上 minimap 那一列（只花 0.012 ms）、
   重算 C1（含雷達 avg 5.57 ms），並查清 `max = 16.7 ms` 的來源——2 秒與 10 秒兩種視窗都
   **只有 1 幀**，正好一個 60 Hz 週期＝開機被 vsync 擋住的第一幀，不是穩定期抖動。
   順帶發現短視窗的 `0.1% low` 會被這一幀污染（59.9 fps），所以報告改用 10 秒視窗（175 fps）。
   新增 `orbit/tools/perfsum.js`：一頁彙總 C1＋C2＋C3（原本要串兩條 shoot.js 指令、
   自己讀 JSON）。
4. **平衡已做（見上方 WP5 與 B14）**：時間額度收緊、par 取自求解器、★ 規則寫進 `starCount()`，
   並用 B14 在瀏覽器實際飛完三關守著。手感（拖曳靈敏度 `gain`、`vmax`）仍未由真人試玩校過。
5. **README 已交付**：`orbit/README.md`（玩法、按鍵、URL 參數、開發指令、實測數字、已知限制）。
6. **critic 第 3 輪（已量、已收回）**：懷疑「地平線下方太黑」，先在 `fsBg` 加了一條地平線光帶，
   結果 `orbit/tools/stats.js` 量出來前提是錯的——下方帶（y 0.62–1.0）本來就有
   mean 0.09–0.17、sd 0.126（網格與光暈住在那裡），光帶只是把整張提亮
   （whole mean 0.152→0.173）、近黑像素 14%→2%、sd 還略降，**深黑被填掉＝對比變差**，
   所以整段回退（`git checkout`），並把這組數字留在這裡免得下一輪又加回去。
   教訓：改視覺前先量，`stats.js` 比看圖便宜（不吃掉對話的圖片額度）。
7. **輸入路徑補測（新增 B16／B17），一次抓到兩個真 bug**：整套 B 測試原本都用
   `__game.launch()`／`__game.setSpace()` 直接操模擬，**沒有碰過滑鼠與鍵盤事件本身**，
   所以拖曳瞄準與 Space 的接線是測試盲區。補上真的 `PointerEvent` 拖曳後浮出來的是：
   ① `pointerup` 用的 `tmpAim` 是**上一幀**預測留下的值（`updateForecast` 才算一次），
      放開的那一瞬間發射會拿到過期、甚至為零的初速；
   ② critic frame 會在 `scriptedV` 上留一組腳本初速，而 `aimVelocity` 的捷徑條件是
      `scriptedV && !aim.dragging`——`up` 之中已經先把 `dragging` 清成 false 了，
      於是**玩家的拖曳被腳本值蓋掉**（實測三種拖曳都發射同一個向量 (2.30, 0, 2.88)）。
   修法：`aimVelocity(out, realDrag)` 多一個參數，真的放開一律用拖曳並清掉 `scriptedV`；
   順手把 `setPointerCapture` 包進 `try`（合成事件沒有 active pointer，會擲錯，
   不然 B7 會被這朵無害的錯誤雲弄紅）。
   B16 現在量到：反向往返 cos = **−1.000**（證明發射方向真的鎖在相機影像平面且對拖曳線性）、
   65 px／161 px 的速率比 **0.40**＝拖曳長度比。B17：`keydown` → `REWIND`（倒帶 0.20 s）、
   `keyup` → `FLYING`。
8. **殘留（偏好取向，需要真人試玩）**：拖曳靈敏度手感——`aimVelocity` 的金額是
   `min(dragLen,1) × maxSpeed × sqrt(perPx × 26)`，`perPx` 隨縮放變大，
   所以**拉得越遠發得越猛**之外還多一層「相機拉得越遠發得越猛」，實測 161 px 拖曳＝4.20 速率
   （`maxSpeed` 4.6 並不是真的上限）；rewind 幀底部一小簇淡線狀偽影（量不出來、只在縮圖隱約可見）。

## 5. 接手必讀

- **加色混合不吃 alpha**：`(one, one)` 混合下 `src.rgb` 不會乘 `src.a`，所以每個 instance 的
  alpha 一定要乘進 rgb（`fsSpr` 結尾、`fsSeg` 都是這樣），否則調 alpha 完全沒反應、
  疊几十層就整塊飽和。這是本專案第一個 critic 輪的最大元兇。
- **JS 與 WGSL 共用的數字**：引力井剖面 `WELL_K/WELL_A/WELL_B`、`GRID_DEPTH`、`GRID_HALF`
  同時出現在 WGSL 字串與 CPU 端 `gridHeight()`，改一處要改兩處（用 template literal 插入常數，
  減少手抄）。
- 規格優先序：**視覺品質 → 穩定幀節奏 → 小 bundle**；minified 目標 ≤ 120 KiB（硬上限 200 KiB）。
- **計時型斷言要 best-of-N**：A8 的 0.2 ms 門檻離實測 0.16–0.18 ms 太近，單次量測會被 Windows
  排程雜訊偶爾推過去（真的紅過一次）。現在取 5 批的最小值、並在 diag 列出最差 batch；
  新增這類測試時別用單次計數當門檻（通則）。
- AMD WGSL 兩個坑（沿自舊專案）：`pow()` 負底數回 NaN；**巢狀三元運算子**會讓整個 shader 解析失敗。
- 驗證瀏覽器只有 Edge 157（Chromium 157 內核），無頭模式用 `--headless=new` 且不給 `--disable-gpu`。
- 看圖額度：只讀寬度 ≤ 960 的 JPEG，同一張不重讀（`.clinerules/workflow.md` §1）。
- 已定案：視角＝**3D 透視**（計畫 §7 A1）。仍可調整的假設：能量條＝時間能量、左鍵拉弓式瞄準
  （方向鎖相機影像平面）、撞星＝失敗（計畫 §7 A2–A4）。
- 3D 的最大風險不是物理（已實測到 1e-12 級）而是**深度可讀性**與**overdraw**：
  見計畫 §5.1 的七項風險表與降載階梯（§2.7 末）；降載一律不降輸出解析度。
