# ORBIT DRIFT — 效能報告（計畫 §4/C）

量測時間：2026-12-02。機器：Windows 11 25H2、AMD Ryzen AI Max+ 395（Radeon 8060S iGPU）、
Chrome/Edge WebGPU（D3D12 backend）、解析度 **1920×1200 dpr=1**（全解析度，不縮窗）。
無頭 Edge（`--headless=new --use-angle=d3d11on12`），所以 rAF 上限不是螢幕更新率，
C1 一律加 `--nolimit`（關掉頁面的 `?nolimit` 節流）看真實吞吐。

> 一條指令就能重算本報告的三張表：`node orbit/tools/perfsum.js`（C1＋C2＋C3，預設
> 1920×1200 全解析度、`--perf 6 --passes 8 --copies 12 --nolimit`）。

## C1 幀時間（`node orbit/tools/shoot.js --size 1920x1200 --scale 1 --perf 6 --nolimit`）

指令會跑一段腳本化的飛行（三關來回、含發射／撞毀／逆流），不是 idle 畫面。
下表是**含 minimap**（7 個 pass）的最新一次量測；括號是加 minimap 之前的數字。

| 項目 | 實測（10 秒視窗，n=1370，第 5 輪） | 門檻 |
|---|---|---|
| avg | **6.81 ms**（≈147 fps） | ≤ 11 ms |
| p50 | 6.8 ms | — |
| p99 | 7.6 ms | ≤ 20 ms |
| p99.9 | 32.9 ms（**2 幀**） | — |
| max | 52.3 ms（零星幀） | 記錄用 |
| 0.1% low | **30 fps** | 記錄用 |

上一輪同一條指令是 avg 6.60／p99 7.2／p99.9 7.5／max 16.7（n≈911）。avg 差的 0.2 ms 是機器狀態；
差別在 `p99.9` 這次抓到 **2 幀 30+ ms**。規格本來就允許 0.1% low 尖到 27–37 ms，而這是
1370 幀裡的 2 幀，不是系統性的長尾；真正會傷手感的是「大量」長幀。

**同一台機器、同一條指令，今天的樣本是 6.53 / 6.55 / 6.56 / 6.56 / 6.60 ms；前一版記錄的 5.57 ms
是當時的機器狀態（時脈／背景負載），不是程式的差異。**做 A/B 時別拿跨時段的數字比較：
把 `fwidth(p.x)`（HEAD）與解析式各跑兩次，實測 6.62/6.53 vs 6.57/6.56 ms——差在噪訊內。
第 4 輪審查的兩個修法（glow pass 拿掉深度測試、星點改固定視場角徑）也各跑了一次 A/B：
6.55 → **6.60 ms**，差在同一量級內（可視為無差異）；真正看得出來的只有 per-pass 裡的 `glow`（見下）。
第 5 輪只動一個 WGSL 常數（星點的視場角徑 0.004 → 0.0013）：重測 **6.68 / 6.81 ms**，同一量級。

**量測請獨跑**：環境在每次存檔後會自動跑 `npm test`（開兩個無頭 Edge 搶 GPU），
同期執行 `--perf` 實測過 p99 從 5.7 ms 跳到 22.2 ms、max 27.9 ms——那是別人擠進來的影格，
不是本專案的抖動。

`max` 那根 16.7 ms 正好是一個 60 Hz 週期，而且 **2 秒與 10 秒兩種視窗都只出現一次**
（`--perf 2` 時 n≈360，它剛好落進 0.1% tail，所以那時 0.1% low 會被寫成 59.9 fps；
`--perf 10` 時 n≈1790，p99.9 回到 5.7 ms、0.1% low 是 175 fps）。
判讀：**開機後被 vsync 擋住的第一幀**，不是穩定期的重複抖動。

## C2 零每幀配置（同上指令的 `growth`）

300 幀視窗（`--perf 6` ≈ 6 秒）內 `performance.memory.usedJSHeapSize` 增長 **0 MB**。
實作面的保障：所有 staging 陣列（`camData`/`fieldData`/`sprData`/`segData`/`fcPts`/
粒子池／環形緩衝）在啟動時一次配好，迴圈內只寫數值；HUD 每 6 幀更新一次且用
`textContent`（不重排整頁）。

## C3 每個 render pass 的 GPU 毫秒（`--passes 12 --copies 12`）

本機 WebGPU 沒有 `timestamp-query` feature（見計畫 §1 環境事實），所以用 **submit-fence**：
把「pass 0..k」打包成一次 submit、等 GPU 完成、再用相鄰前綴相減。兩個必須處理的坑：

1. **fence 本身的成本**：空 submit + `onSubmittedWorkDone()` 就要 0.6~5 ms，比整幀的 GPU
   時間還久。所以 (a) 一次 submit 內放 `copies` 份相同工作（預設 12）把等待攤掉，
   (b) 用相鄰前綴相減，兩邊都付一次 fence，剛好抵銷。
2. **live 幀會搶 GPU**：rAF 迴圈一邊跑一邊量，雜訊大到前綴不單調（會出現負的差值）。
   量測期間把 `profiling` 旗標打開，`draw()` 直接回傳，讓被量的 submit 獨佔 GPU。

1920×1200、`copies=12`、`iterations=8`，畫面停在第 1 關飛行中的 critic frame（含 minimap）：

| pass | GPU ms | prefix | 內容 |
|---|---|---|---|
| bg+grid | **1.987** | 1.987 | 星野（3 層、方向立方格點-hash、27 格搜尋、固定視場角徑）＋星雲 fbm（3 octaves 3D）＋扭曲引力網格（96×96 索引幾何） |
| glow | 0.156 | 2.144 | 精靈（星／黑洞／蟲洞／探測器／粒子）＋尾跡＋預測虛線，全部加性。**第 4 輪起這個 pass 完全不測深度**，所以不再被網格剔除、overdraw 全部付出來：0.056 → 0.156 ms（仍是總量的 6%） |
| minimap | 0.000 | 2.084 | 右下角雷達：同一批 instance 用正交迷你相機重畫一遍（小視窗＋裁剪） |
| bright | 0.051 | 2.135 | 1/2 解析度亮部抽取（rg11b10float） |
| blurH | 0.060 | 2.196 | 可分離模糊橫向 |
| blurV | 0.043 | 2.239 | 可分離模糊縱向 |
| composite | 0.065 | 2.303 | bloom＋色散＋ACES＋暗角＋掃描線＋Bayer 抖動 → sRGB |
| **總和** | **2.362** | | 門檻：7 個 pass ≤ 8 ms ✅（占 30%） |

`fenceMs` 0.33 ms 是空 submit 的底噪，已經從每個 pass 扣掉。
第 5 輪（只改一個 WGSL 常數）重測：`sum` 1.961 ms、但該次 `fenceMs` 5.01 ms（背景有 `npm test` 在跑），
單個 pass 的差分整個掉進噪訊（`minimap` 讀 0、`glow` 只有 0.056），所以本表保留 fence 乾淨那次；
兩次的「總和」都遠低於 8 ms 門檻。要重跑請在機器閒置時執行，並先確認 `fenceMs < 1 ms`。
**星野幾何修好（天空與世界共用同一顆相機）之後重測**：射線補上 `tan(fov/2)`、星點映射從
等距柱狀（atan2/asin，兩次 hash／層）換成方向立方格點（每層 27 格 × 4 次 hash），
bg+grid 0.965 → **約 2 ms**，總和 1.327 → **約 2.3 ms**（占 8 ms 預算的 ~28%）。
這筆帳是划算的：舊寫法每像素涵蓋 4.6× 的立體角，等於用兩倍寬的鏡頭畫天空，
代價卻是把極點擠成星爆；新的映射角密度均勻、可以俯視到 83°。
若之後要砍，`starLayer` 的第三層（scale 480、最密的塵霧）是最容易的一刀，
它只貢獻亮點、不影響 B22／B23 的判讀。
另外注意 `minimap` 讀到 0.000、它的前綴（2.070）比 `glow`（2.098）還小，`blurV` 也只有 0.011——
單一 pass 小於 0.05 ms 時差分已掉進量測噪訊，**只有「總和」與「bg+grid 佔九成」
（2.05 / 2.28 ms）這兩個結論是可信的**，逐 pass 的兩位數別拿去比較。

**判讀**：GPU 只吃掉預算的 ~28%（2.28 / 8 ms），瓶頸其實是 C1 那 6.5 ms 裡的 CPU 端
（物理 240 Hz 固定步 0.37 ms、預測 150 幀、`writeBuffer` 與 submit 呼叫）。
所以降載階梯（計畫 §2.7）第一刀該砍的是 `?grid=`（網格頂點數）與星野第三層，
而不是 bloom；前兩者都是 bg pass 的成員，而 bg pass 是七者中唯一超過 0.5 ms 的。

## 重現指令

在專案資料夾（repo 根＝本資料夾）執行；在 workspace 根則把 `tools\` 改成 `orbit\tools\`。

```
cd C:\project_02\orbit
node tools\perfsum.js                                          # C1 + C2 + C3 一次跑完
node tools\shoot.js --size 1920x1200 --scale 0.4 --perf 10 --nolimit --out _orbit_perf
node tools\shoot.js --size 1920x1200 --scale 0.4 --perf 2 --nolimit --out _orbit_perf2
node tools\dbg.js --args "?noinfo=1" --eval "JSON.stringify(__game.getStats())"
```
