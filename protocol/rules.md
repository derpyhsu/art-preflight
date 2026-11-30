# 檢查規則

數字門檻全部讀 `protocol/thresholds.json`。每條 finding 都要帶：規則 id、檔案（相對於輸入資料夾的路徑），以及判斷時用到的數字。規則沒有觸發，就不寫進 `findings`。

判斷由 `cli.js` 呼叫各規則的程式完成。不要手寫 findings。要改規則，同時改這份文件和程式。

每條 finding 的 `level` 是 `note`（列出）或 `high`（明顯超出）。這只是排序用，不是分數。

標成**估算**的規則只看檔案內容。程式在執行時設定的透明度、位置、縮放、顯示狀態都看不到。報告裡這類 finding 會寫明是估算，並指向 slot-page-perf 取得實測數字。

## image-metadata

讀每個 PNG、JPEG、WebP 的區塊結構（`lib/imagemeta.js`）：

- PNG：`tEXt`、`zTXt`、`iTXt`、`eXIf`、`tIME`，以及小寫開頭的私有區塊
- JPEG：APP1 的 XMP、APP13（Photoshop）、APP3–APP12、APP15、COM
- WebP：`EXIF`、`XMP `

只記區塊種類、關鍵字和大小，不讀出內容。以下區塊會保留，不算可拿掉：色彩描述檔（PNG `iCCP`、JPEG APP2、WebP `ICCP`）、JFIF（APP0）、Adobe 色彩轉換（APP14，拿掉會讓某些 JPEG 顏色變掉），以及 JPEG 的 Exif（可能帶有方向資訊）。

可拿掉的合計達 `imageMetadata.minKb` 時列出：檔名、尺寸、檔案大小、可拿掉的大小，以及最大的一個區塊種類。可拿掉的比例達檔案的 `imageMetadata.highShare` 時，標成 `high`。

`fix` 只刪掉這些區塊，像素資料的位元組原封不動（PNG 的 IDAT、JPEG 的掃描資料、WebP 的 VP8/VP8L）。WebP 另外更新 RIFF 長度和 VP8X 的 EXIF／XMP 旗標。寫出後重新讀一次，比對像素資料的位元組是否相同；不同就不輸出這個檔案，並在 `fixed/` 的清單裡註明。

## texture-size

所有圖片檔都列入計算，包括圖集的每一頁。從檔頭讀寬高，GPU 大小 = 寬 × 高 × 4 bytes（網頁上一律解碼成 RGBA8888）。

- 任一邊超過 `textureSize.warnSide`：`note`。
- 任一邊超過 `textureSize.maxSide`：`high`。很多手機 GPU 單張貼圖的上限就是這個值。
- 檔案大小 ÷ 像素數超過 4 bytes，而且檔案達 `textureSize.bloatMinKb`：`note`，寫「檔案比沒壓縮的像素還大」。同一個檔案有 `image-metadata` finding 時，指向那一條。

全部圖片的 GPU 大小合計寫在 `totals.gpuMB`。這個數字是「全部同時載入」的上限，實際用量要看遊戲當下載入了哪些圖。

## atlas-usage

讀每個 `.atlas`（Spine 的 libGDX 格式，包含 3.x 和 4.x 的寫法）。每一頁：

- 用量 = 各區塊寬 × 高的總和 ÷ 頁面面積。旋轉過的區塊照實際占用的面積算。
- 頁面面積達 `atlasUsage.minPagePx`，而且用量低於 `atlasUsage.minUsed` 時列出：頁面檔名、尺寸、GPU 大小、用量，以及重新排版最多可省多少（頁面 GPU 大小 ×（1 − 用量），是上限）。

PNG 頁面另外看每個區塊的透明邊：解碼該頁，找出每個區塊內 alpha 不為 0 的範圍。透明部分占區塊面積達 `atlasUsage.trimShare`，而且區塊面積達 `atlasUsage.minRegionPx` 的區塊，每頁合成一條 finding：區塊數、合計約占頁面多少，以及透明部分最多的幾個區塊的名稱、原尺寸、實際內容尺寸。JPEG 頁面沒有 alpha，跳過這一項；WebP 頁面目前不解碼，也跳過。交錯（interlaced）的 PNG 不解碼，寫進 `unreadable`。

## fill-layers（估算）

讀每個 Spine `.json`，算出骨架在初始姿勢和每段動畫中，同一時間畫了多少面積。

- 骨骼：照 `bones` 的父子關係算世界座標（平移、旋轉、縮放、斜切），依骨骼的 `transform` 繼承模式（normal、onlyTranslation、noRotationOrReflection、noScale、noScaleOrReflection）照 Spine 執行環境的算法處理。動畫的 rotate、translate、scale、shear 時間軸以線性內插取值，曲線也當線性處理。IK、transform、path 約束不計算。
- 附件：每個 slot 當下的附件（初始姿勢加上 attachment 時間軸）。region 用四個角換算到世界座標後的面積；mesh 用頂點（含權重）換算到世界座標後的多邊形面積。deform 時間軸不計算。boundingbox、point、path 不算面積。clipping 不扣面積。
- 透明度：slot 顏色 × color（或 rgba）時間軸 × 附件顏色的 alpha。alpha 低於 `fillLayers.alphaVisible` 的不計入面積。
- 取樣：每段動畫從 0 秒到最後一個關鍵影格，每 `fillLayers.sampleSec` 取一次。
- 層數 = 該時間點所有計入的附件面積加總 ÷（設計寬 × 設計高）。骨架在畫面上的位置不知道，所以不扣掉畫面外的部分，只把每一片附件最多算成 1 層（超出整個畫面的部分不會畫）。假設節點縮放是 1。

每個骨架列出層數最高的動畫、時間點、層數，以及占最多的前 `fillLayers.topSlots` 個 slot（名稱、混合模式、層數）。峰值達 `fillLayers.list` 時列出，達 `fillLayers.high` 時標成 `high`。加色（additive）、濾色（screen）的 slot 另外註明，因為它們通常是全螢幕的光暈。

設計解析度依序從這些地方讀：`--design WxH` 參數、Cocos 3.x 專案設定（`settings/v2/packages/project.json`）、Cocos 2.x 場景（`.fire`）裡 Canvas 的設計解析度。輸入資料夾往上最多 6 層找專案根目錄。都讀不到時，這條規則不執行，並在 `summary` 裡寫明缺什麼。找到的解析度不只一種時，取最常出現的一種，並在 `design.source` 註明。

## audio-size

讀 mp3、ogg（Vorbis、Opus）、wav 的檔頭，取得長度、取樣率、聲道數。讀不到的格式寫進 `unreadable`，不猜。

解碼後大小 = 長度 × `audio.decodeRate` × 聲道數 × 4 bytes。瀏覽器會把音效解碼成 32-bit 浮點，取樣率是 AudioContext 的取樣率（通常 48 kHz），跟檔案本身的取樣率和位元率無關。

- 立體聲，而且長度不超過 `audio.sfxMaxSec`：`note`，寫「短音效是立體聲，轉成單聲道後解碼大小減半」。
- 長度達 `audio.longSec`：`note`，寫長度和解碼後大小。
- 單一檔案解碼後達 `audio.highMb`：`high`。

全部音效解碼後的合計寫在 `totals.audioMB`。

## 規劃中

- `setup-pose-hidden`：初始姿勢掛著附件，但每段動畫一開始就把它關掉或設成透明。沒播動畫時仍會整片畫出來。
- `alpha-hidden`：用 alpha 接近 0 把附件藏起來，附件卻沒有拿掉。看不到，但照樣畫。
- `static-slots`：所有動畫都沒有改動的 slot，可以考慮合成一張圖。
- `name-encoding`：slot、附件、圖片名稱有亂碼（例如中文以錯誤的編碼存檔）。
- `locale-duplicates`：不同語系資料夾裡內容相同或幾乎相同的圖。
- `batch-breaks`（估算）：依繪製順序，數換圖集頁、換混合模式的次數。
- `soft-downscale`：縮小一半再放大後幾乎看不出差別的柔邊圖（PNG）。
