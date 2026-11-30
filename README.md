# art-preflight

美術交件前的健檢。讀 Spine 匯出檔、圖集、圖片和音效，找出會拖慢載入、吃記憶體、壓低幀率的地方，附上數字和位置。不開遊戲，不需要瀏覽器。

名稱取自印刷業的 preflight：檔案交給印刷廠前，先檢查一遍。

> 進度：
>
> - **v0.1（可用）**：`image-metadata`（含 `fix`）、`texture-size`、`atlas-usage` 的頁面用量、`audio-size`，加上報告。只讀檔頭和區塊結構，一個 2000 張圖的 Cocos 專案約 2–3 秒跑完。
> - **v0.2（可用）**：`fill-layers`、`atlas-usage` 的透明邊（解碼 PNG、計算 Spine 骨架姿勢）。一個 Cocos 專案約 2–9 秒。
> - **v0.3（可用）**：`setup-pose-hidden`、`alpha-hidden`、`static-slots`、`batch-breaks`、`locale-duplicates`、`soft-downscale`。要解碼每張 PNG，一個 Cocos 專案約 16–32 秒；加 `--fast` 跳過 `soft-downscale`。名稱亂碼的規則不做：本機 2511 個骨架掃過沒有一個有亂碼。
> - **v0.4（可用）**：不綁引擎（`lib/engines/` adapter）；讀 TexturePacker JSON、Phaser multi-atlas、LayaAir、Egret、`.plist` 圖集；`fix` 加 PNG 無損重新壓縮。

## 給誰用

- **美術**：交件前對自己的匯出資料夾跑一次，先處理掉列出來的問題。
- **RD**：收件時對專案的美術資料夾跑一次，問題留在美術那一端解決。

用 Codex、Claude Code 或 Cursor 打開這個資料夾，跟 agent 說「健檢這個資料夾」，再貼上路徑。不用 agent 也可以直接跑：

```
node cli.js check <資料夾> [--design 1280x720] [--fast]
node cli.js fix <資料夾>
```

`check` 產生報告（`--fast` 跳過最花時間的 `soft-downscale`）；`fix` 另外把可以無損變小的圖寫到輸出資料夾的 `fixed/`：拿掉中繼資料，以及 PNG 重新壓縮（改用最小的色彩類型、重新挑濾波器，解碼後像素逐位元組相同才寫出）。`npm test` 跑自帶的測試，測試檔案由腳本產生。

只要 Node 18 以上。沒有其他相依套件，也不需要 MCP。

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

- **不改原始檔。** 自動修正只做無損的部分（拿掉中繼資料），結果寫到另一個輸出資料夾。縮圖、轉單聲道這類會改變內容的處理，只列出來，由美術決定。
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
