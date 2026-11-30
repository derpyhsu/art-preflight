# art-preflight

美術交件前的健檢。讀 Spine 匯出檔、圖集、圖片和音效，找出會拖慢載入、吃記憶體、壓低幀率的地方，附上數字和位置。不開遊戲，不需要瀏覽器。

名稱取自印刷業的 preflight：檔案交給印刷廠前，先檢查一遍。

> 進度：
>
> - **v0.1（可用）**：`image-metadata`（含 `fix`）、`texture-size`、`atlas-usage` 的頁面用量、`audio-size`，加上報告。只讀檔頭和區塊結構，一個 2000 張圖的 Cocos 專案約 2–3 秒跑完。
> - **v0.2（可用）**：`fill-layers`、`atlas-usage` 的透明邊（解碼 PNG、計算 Spine 骨架姿勢）。一個 Cocos 專案約 2–9 秒。
> - **v0.3（可用）**：`setup-pose-hidden`、`alpha-hidden`、`static-slots`、`batch-breaks`、`locale-duplicates`、`soft-downscale`。要解碼每張 PNG，一個 Cocos 專案約 16–32 秒；名稱亂碼的規則不做：本機 2511 個骨架掃過沒有一個有亂碼。
> - **v0.4（可用）**：不綁引擎（`lib/engines/` adapter）；讀 TexturePacker JSON、Phaser multi-atlas、LayaAir、Egret、`.plist` 圖集；`fix` 加 PNG 無損重新壓縮。

## 給誰用

- **美術**：交件前對自己的匯出資料夾跑一次，先處理掉列出來的問題。
- **RD**：收件時對專案的美術資料夾跑一次，問題留在美術那一端解決。

## 教學

### 1. 準備

只要 Node 18 以上，沒有其他相依套件，也不需要 MCP。

```
git clone https://github.com/derpyhsu/art-preflight.git
cd art-preflight
npm test
```

`npm test` 印出 `smoke ok` 等幾行，表示環境沒問題（測試檔案由腳本產生，不需要任何素材）。

### 2. 健檢一個資料夾

```
node cli.js check "D:/handover/charA"
```

可以是 Spine 匯出資料夾、美術交件包、或引擎專案的資源資料夾（例如 Cocos 的 `assets/`）。結束時會印出摘要（每行一句，例如圖片總數與 GPU 合計、圖集用量、音效解碼後大小），以及報告的位置：

```
findings: out/20261130T091257Z-charA/findings.json
report:   out/20261130T091257Z-charA/report.html
```

常用參數：

| 參數 | 用途 |
|---|---|
| `--design 1280x720` | 指定設計解析度。Cocos 專案會自動讀；其他引擎或單獨的 Spine 資料夾要指定，否則「同時畫幾層全螢幕」不會算 |
| `--fast` | 不解碼 PNG：跳過 `soft-downscale` 和圖集透明邊，先快速看一遍 |
| `--out <資料夾>` | 報告寫到別的地方。不能指到輸入資料夾裡面 |

一個 2000 張圖、60–80 個 Spine 骨架的專案約 25–40 秒；加 `--fast` 約 20 秒（剩下的時間主要花在逐格計算 Spine 姿勢）。

### 3. 看報告

打開 `report.html`：

- 最上面是總量：圖片 GPU 合計、音效解碼後合計、可以無損拿掉的中繼資料。
- 接著是摘要，再來每條規則一個表格：檔案位置、現況、說明（為什麼這樣算、可以怎麼改）。
- 「高」是明顯超出門檻，「列」是值得看一下。這只是排序，不是分數。
- 標了**估算**的，是只看 Spine 檔案算出來的，看不到程式在執行時做的事。

要不要改、怎麼改，由美術決定。報告只寫事實和可以省多少。

### 4. 無損修正

```
node cli.js fix "D:/handover/charA"
```

`fix` 會先跑一次 `check`，再把可以無損變小的圖寫到 `out/<時間>-<名稱>/fixed/`，路徑跟輸入資料夾相同：

- 拿掉 Photoshop XMP、Exif 等中繼資料。
- PNG 重新壓縮：改用剛好裝得下的最小色彩類型（例如 256 色以內改成調色盤）、重新挑濾波器。

每個檔案寫出前都會重新解碼，跟原圖逐位元組比對，不同就不寫。原始資料夾不會被動到。確認後把 `fixed/` 裡的檔案覆蓋回去即可；建議在 git 裡覆蓋，方便對照。

### 5. 用 agent

用 Codex、Claude Code 或 Cursor 打開這個資料夾，跟 agent 說「健檢這個資料夾」，再貼上路徑。agent 會照 `skill/art-preflight/SKILL.md` 跑 `check`、用幾行轉述摘要、說明哪些是估算，再問要不要跑 `fix`。

### 6. 跟 slot-page-perf 一起用

art-preflight 看檔案，[slot-page-perf](https://github.com/derpyhsu/slot-page-perf) 看遊戲實際跑起來的樣子。改之前用 slot-page-perf 量一次，照 art-preflight 的報告改完再量一次，就能拿到實際的差異（FPS、貼圖記憶體、載入時間、draw call）。

## 範例：一個真實專案的結果

一個 Cocos 2.x 的 slot 遊戲（2070 張圖、79 個圖集、78 個 Spine 骨架、134 個音效），對整個 `assets/` 跑 `check` 約 36 秒（`--fast` 約 21 秒），`fix` 約 2.5 分鐘。數字是實際輸出；檔名改成通用的名稱。

摘要：

```
- 圖片 2070 張，全部同時載入的 GPU 大小約 733.4 MB（上限，實際看遊戲當下載入哪些圖）。
- 圖集 79 個，10 頁用量低於 70%，重新排版最多省約 51.2 MB；38 頁有透明邊很大的區塊。
- 音效 134 個，解碼後合計約 93.7 MB；43 個短音效是立體聲。
- 以設計解析度 1920×1080（場景 Canvas）估算，22 個骨架最多同時畫 1.5 層全螢幕以上，最高約 13.3 層（估算）。
- 骨架另外列出：用 alpha 藏附件 40 個、初始姿勢掛著動畫一開始就關掉的附件 4 個、draw call 偏多 12 個（估算）。
- 3 組語系資料夾有內容完全相同的圖，多出約 27.5 MB 檔案。
- 37 張 PNG 有縮成一半也看不太出差別的部分，最多可省約 70 MB GPU。
- fix：寫出 30 個檔案到 fixed/（PNG 重新壓縮 30 個），共少了 689 KB，解碼後像素逐位元組相同。
```

報告裡的幾列：

| 規則 | 現況 | 說明（節錄） |
|---|---|---|
| `alpha-hidden`（高） | 24 個 slot 用 alpha 接近 0 藏起來，附件卻還掛著，合計約 7.44 層 | 光效 slot 在某段動畫裡 alpha 0 約 1.5 秒，整片 1 層全螢幕。看不到，但引擎照樣整片畫。在動畫裡把附件關掉，而不是只把 alpha 調低 |
| `fill-layers`（高） | 動畫「免費遊戲 3」第 0.4 秒約 4.2 層全螢幕（估算） | 占最多的：兩張全螢幕光效 1 層、0.84 層，背景 0.44 層 |
| `batch-breaks`（高） | 同一段動畫第 0.2 秒約 16 個 draw call（估算） | 換圖集頁 9 次、換混合模式 6 次、遮罩 1 個。同一頁、同一混合模式的附件排在一起就能合成一次 |
| `locale-duplicates` | 2 張圖在 7 個語系資料夾裡內容完全相同，多出 13.7 MB 檔案 | 1526×1545 的勝利圖、853×852 的角色圖。不分語系的圖可以抽到共用資料夾 |
| `soft-downscale` | 2 個區塊縮成一半再放大差異很小，最多可省約 3.2 MB GPU | 720×1186（41.3 dB）、512×512（49.8 dB）的光暈 |
| `audio-size`（高） | 62 秒、2 聲道，解碼後約 22.7 MB | 背景音樂整段解碼成 PCM 的大小，跟檔案大小無關 |

`fix` 只省了 689 KB，是因為這個專案大部分圖已經用其他工具壓過；壓不贏原檔的圖會直接略過。

## 改了之後的實際差異

| 報告列出的 | 美術怎麼改 | 改善什麼 | 用 slot-page-perf 看哪個數字 |
|---|---|---|---|
| `image-metadata`、PNG 重新壓縮 | 覆蓋 `fix` 寫出的檔案 | 下載量、首次載入時間。像素完全不變，不用重新驗收畫面 | 載入時間、傳輸量 |
| `texture-size`、`atlas-usage` | 重新排版圖集、匯出時裁透明邊、降尺寸 | GPU 記憶體、下載量 | 貼圖記憶體 |
| `soft-downscale` | 用一半尺寸輸出，在 Spine 或場景放大兩倍顯示 | 該圖的 GPU 記憶體約省 3/4 | 貼圖記憶體 |
| `locale-duplicates` | 不分語系的圖抽到共用資料夾 | 下載量、安裝包大小 | 傳輸量 |
| `fill-layers`、`alpha-hidden`、`setup-pose-hidden` | 不用的附件在動畫裡關掉，不要只把 alpha 調成 0；縮小全螢幕光效的範圍 | GPU 填充量。低階手機最容易因此掉幀 | FPS、GPU% |
| `batch-breaks` | 同一圖集頁、同一混合模式的附件排在一起 | draw call 數、CPU | draw call、CPU% |
| `static-slots` | 一直不動的層合成一張圖 | 層數、draw call、貼圖數 | draw call |
| `audio-size` | 短音效轉單聲道、長音樂改串流 | 音效解碼後的記憶體 | 記憶體 |

下載量和記憶體是直接算出來的，改了就會少那麼多（記憶體是上限，要看當下載入哪些圖）。FPS 和 draw call 的改善看裝置和遊戲當下的畫面，一定要用 slot-page-perf 前後各量一次。

驗證過的例子（真實專案，名稱省略）：

- **中繼資料**：一張 reel 底圖 5.49 MB，`fix` 後 157 KB，跟 RD 先前手動修好的檔案逐位元組相同。
- **跟團隊的效能問題清單對照**：清單上幾個人工查出的問題，工具也直接列了出來，例如一張 3864×4016 的特效框（GPU 約 59 MB）、同一張圖在 8 個語系資料夾裡完全相同、一層黑幕在 alpha 0 的狀態停了 1.2 秒。
- **估算 vs 實測**：一個大獎畫面，`fill-layers` 估 5.3 層全螢幕，slot-page-perf 實測 6.4–7.5 層。估算只算 Spine 檔案本身，這次比實測低；實際數字以 slot-page-perf 為準。

## 會檢查什麼

| 規則 | 看什麼 | 怎麼處理 |
|---|---|---|
| `image-metadata` | PNG、JPEG、WebP 夾帶的中繼資料（Photoshop XMP、Exif、文字區塊）。例如 `photoshop:DocumentAncestors` 會越存越大，一張圖多出好幾 MB | 可自動拿掉，像素不變 |
| `texture-size` | 單邊超過 2048 或 4096 的圖、檔案比沒壓縮還大的圖，以及每張圖在 GPU 上的大小（按未壓縮 RGBA8888 計，可在 `runtime` 改） | 列出 |
| `atlas-usage` | 圖集每一頁實際用到的面積比例，和透明邊很大的區塊。讀 Spine `.atlas`、TexturePacker JSON、Phaser multi-atlas、LayaAir、Egret、`.plist` | 列出，附可省的 MB |
| `fill-layers` | Spine 每段動畫最多同時畫幾層全螢幕（附件面積加總 ÷ 設計解析度），以及哪些 slot 占最多（**估算**） | 列出 |
| `soft-downscale` | 縮成一半再放大，幾乎看不出差別的 PNG 或圖集區塊（光暈、柔邊、模糊遠景） | 列出，附 PSNR 和可省的 MB |
| `locale-duplicates` | 不同語系資料夾裡內容完全相同的圖 | 列出，附多出的 MB |
| `alpha-hidden` | Spine 用 alpha 接近 0 藏起來、附件卻還掛著的 slot（**估算**） | 列出 |
| `setup-pose-hidden` | 初始姿勢掛著附件、每段動畫一開始卻都關掉的 slot（**估算**） | 列出 |
| `batch-breaks` | 依繪製順序，換圖集頁、換混合模式、遮罩打斷合批，約幾個 draw call（**估算**） | 列出 |
| `static-slots` | 所有動畫都不動的 slot，可以考慮合成一張圖（**估算**） | 列出 |
| `audio-size` | 每個音效解碼後的大小、長度、聲道數；短音效是立體聲、背景音樂過長 | 列出 |

規則的判斷方式寫在 `protocol/rules.md`，門檻在 `protocol/thresholds.json`。

內容相同的 Spine 骨架（例如每個語系各放一份）只列一次，其他路徑寫在同一列。

## 檢查不到的

下面這些要等遊戲跑起來才量得到，請用 [slot-page-perf](https://github.com/derpyhsu/slot-page-perf)：

- 實際 FPS、卡頓、載入時間
- 記憶體是否超出預算、音效解碼耗時
- 半透明面板蓋在遊戲上，底下整個遊戲照畫
- 物件池裡殘留的 Spine、程式在執行時才設定的顯示與透明度

`fill-layers` 和合批估算只根據檔案內容計算，程式在執行時改的透明度、位置或顯示狀態都看不到。要知道實際數字，用 slot-page-perf 量。

## 原則

- **不改原始檔。** 自動修正只做無損的部分（拿掉中繼資料、PNG 重新壓縮），結果寫到另一個輸出資料夾。縮圖、轉單聲道這類會改變內容的處理，只列出來，由美術決定。
- **只陳述現況。** 報告寫量到什麼、在哪裡、大概可以省多少。要不要改由美術決定。
- **不打分數。** 這些是檔案本身的事實和估算，不是玩家實際的體驗。分數只在 slot-page-perf 裡給。
- **路徑一律寫成相對於輸入資料夾的路徑**，不寫絕對路徑。
- **不讀出中繼資料的內容。** 只列區塊種類和大小；裡面的文件 ID、路徑、註解都不會出現在報告裡。

## 輸入

任何資料夾：Spine 匯出資料夾、美術交件包、或任一引擎專案的資源資料夾。規則只看檔案格式（PNG、JPEG、WebP、Spine JSON、各種圖集格式、mp3、ogg、wav），不看引擎。

認得出引擎專案時會多做兩件事：跳過引擎在專案根目錄產生的資料夾、讀設計解析度。目前認得 Cocos Creator 2.x、3.x；其他引擎當作一般資料夾，設計解析度用 `--design` 指定。adapter 在 `lib/engines/`，新增時要有真實專案驗證。

圖片的 GPU 大小、音效解碼後大小是按 `protocol/thresholds.json` 的 `runtime` 假設換算（預設是網頁：未壓縮 RGBA8888、48 kHz 32-bit 浮點）。原生平台用壓縮貼圖時，改 `runtime` 或把數字當上限看。

Spine 版本從每個 `.json` 的 `skeleton.spine` 讀取。目前驗證過 3.7、3.8 的 JSON 匯出（包含從 4.0 降版匯出的檔案）。`.skel` 二進位格式尚未支援。

打包後的輸出（`build/`）不支援：打包後 Spine 資料被序列化進其他檔案裡。

`fill-layers` 需要設計解析度。認得的專案會自動讀；讀不到時，要用 `--design 1280x720` 指定，不會猜預設值。

## 輸出

結果寫在 `out/<時間>-<資料夾名稱>/`，這個目錄不進 git：

- `report.html`：給人看的報告。
- `findings.json`：給 agent 和其他工具讀的結果，格式見 `protocol/schema.json`。
- `fixed/`：執行 `fix` 時才有，裡面的檔案跟輸入資料夾的相對路徑相同，可以直接覆蓋回去。

## 授權

MIT
