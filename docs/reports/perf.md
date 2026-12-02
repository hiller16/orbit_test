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

| 項目 | 實測（10 秒視窗，n≈1790） | 門檻 |
|---|---|---|
| avg | **5.57 ms**（≈180 fps；加 minimap 前 6.57 ms） | ≤ 11 ms |
| p50 | 5.6 ms | — |
| p99 | 5.7 ms | ≤ 20 ms |
| p99.9 | 5.7 ms | — |
| max | 16.7 ms（**只有 1 幀**，見下） | 記錄用 |
| 0.1% low | **175.4 fps** | 記錄用 |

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
| bg+grid | **0.965** | 0.965 | 星野（3 層 footprint 點）＋星雲 fbm（5 octaves）＋扭曲引力網格（96×96 索引幾何） |
| glow | 0.114 | 1.078 | 精靈（星／黑洞／蟲洞／探測器／粒子）＋尾跡＋預測虛線，全部加性不寫深度 |
| minimap | 0.017 | 1.095 | 右下角雷達：同一批 instance 用正交迷你相機重畫一遍（小視窗＋裁剪） |
| bright | 0.085 | 1.180 | 1/2 解析度亮部抽取（rg11b10float） |
| blurH | 0.000 | 1.120 | 可分離模糊橫向 |
| blurV | 0.056 | 1.176 | 可分離模糊縱向 |
| composite | 0.091 | 1.267 | bloom＋色散＋ACES＋暗角＋掃描線＋Bayer 抖動 → sRGB |
| **總和** | **1.327** | | 門檻：7 個 pass ≤ 8 ms ✅ |

`fenceMs` 0.75 ms 是空 submit 的底噪，已經從每個 pass 扣掉。
（前一版報告是 6 個 pass／1.262 ms；minimap 只花 0.012 ms，因為它只畫 250×250 的視窗。）
**這版是星野修好之後重測**：星點改用像素足跡、密度調回正常，bg+grid 0.893 → 0.965，
總和 1.227 → 1.327 ms。另外注意 `blurH` 讀到 0.000、它的前綴（1.120）比 `bright`（1.180）
還小——單一 pass 小於 0.05 ms 時，差分已經掉進量測噪訊裡，**只有「總和」與
「bg+grid 佔七成」這兩個結論是可信的**，逐 pass 的兩位數別拿去比較。

**判讀**：GPU 只吃掉預算的 17%（1.33 / 8 ms），瓶頸其實是 C1 那 5.6 ms 裡的 CPU 端
（物理 240 Hz 固定步 0.40 ms、預測 150 幀、`writeBuffer` 與 submit 呼叫）。
所以降載階梯（計畫 §2.7）第一刀該砍的是 `?grid=`（網格頂點數）與星雲 octave，
而不是 bloom；兩者都是 bg pass 的成員，而 bg pass 是七者中唯一超過 0.5 ms 的。

## 重現指令

```
cd C:\project_02
node orbit\tools\perfsum.js                                          # C1 + C2 + C3 一次跑完
node orbit\tools\shoot.js --size 1920x1200 --scale 0.4 --perf 10 --nolimit --out _orbit_perf
node orbit\tools\shoot.js --size 1920x1200 --scale 0.4 --perf 2 --nolimit --out _orbit_perf2
node orbit\tools\dbg.js --args "?noinfo=1" --eval "JSON.stringify(__game.getStats())"
```
