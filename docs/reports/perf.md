# ORBIT DRIFT — 效能報告（計畫 §4/C）

量測時間：2026-12-02。機器：Windows 11 25H2、AMD Ryzen AI Max+ 395（Radeon 8060S iGPU）、
Chrome/Edge WebGPU（D3D12 backend）、解析度 **1920×1200 dpr=1**（全解析度，不縮窗）。
無頭 Edge（`--headless=new --use-angle=d3d11on12`），所以 rAF 上限不是螢幕更新率，
C1 一律加 `--nolimit`（關掉頁面的 `?nolimit` 節流）看真实吞吐。

## C1 幀時間（`node orbit/tools/shoot.js --size 1920x1200 --scale 0.5 --perf 6 --nolimit`）

指令會跑一段腳本化的飛行（三關來回、含發射／撞毀／逆流），不是 idle 畫面。

| 項目 | 實測 | 門檻 |
|---|---|---|
| avg | **6.57 ms**（≈152 fps） | ≤ 11 ms |
| p50 | 6.5 ms | — |
| p99 | 7.3 ms | ≤ 20 ms |
| p99.9 | 7.5 ms | — |
| max | 16.7 ms | 記錄用 |
| 0.1% low | 59.9 fps | 記錄用 |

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

1920×1200、`copies=12`、`iterations=12`，画面停在第 1 關飛行中的 critic frame：

| pass | GPU ms | 內容 |
|---|---|---|
| bg+grid | **0.959** | 星野＋星雲 fbm（5 octaves）＋扭曲引力網格（96×96 索引幾何） |
| glow | 0.074 | 精靈（星／黑洞／蟲洞／探測器／粒子）＋尾跡＋預測虛線，全部加性不寫深度 |
| bright | 0.078 | 1/2 解析度亮部抽取（rg11b10float） |
| blurH | 0.011 | 可分離模糊横向 |
| blurV | 0.019 | 可分離模糊縦向 |
| composite | 0.122 | bloom＋色散＋ACES＋暗角＋掃描線＋Bayer 抖動 → sRGB |
| **總和** | **1.262** | 門檻 ≤ 8 ms ✅ |

`fenceMs` 0.60 ms 是空 submit 的底噪，已經從每個 pass 扣掉。

**判讀**：GPU 只吃掉預算的 16%（1.26 / 8 ms），瓶頸其實是 C1 那 6.5 ms 裡的 CPU 端
（物理 240 Hz 固定步、預測 150 幀、執行緒外的 `writeBuffer` 與 submit 呼叫）。
所以降載階梯（計畫 §2.7）第一刀該砍的是 `?grid=`（網格頂點數）與星雲 octave，
而不是 bloom；两者都是 bg pass 的成員，而 bg pass 是六者中唯一超過 0.5 ms 的。

## 重現指令

```
cd C:\project_02
node orbit\tools\shoot.js --size 1920x1200 --scale 0.5 --perf 6 --nolimit --out _orbit_perf
node orbit\tools\shoot.js --size 1920x1200 --scale 0.3 --frames 1 --passes 12 --copies 12 --out _orbit_c3
node orbit\tools\dbg.js --args "?noinfo=1" --eval "JSON.stringify(__game.getStats())"
```
