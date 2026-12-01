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

## fix：無損重新壓縮 PNG

`fix` 另外對每個 PNG（8-bit 以下、非交錯）重新編碼：

- 色彩類型挑能完整裝下每個像素的最小一種：256 色以內用調色盤（2、4、16 色以內用 1、2、4-bit），R＝G＝B 用灰階（有 alpha 時灰階 + alpha），全不透明用 RGB，否則 RGBA。有 ICC 色彩描述檔（iCCP）時不改成灰階。
- 每一列挑絕對值總和最小的濾波器，也試全部不濾波，先用 zlib 等級 6 選出最小的組合；等級 6 的結果離目標還差 6% 以上就放棄（等級 9 通常只再小幾 %），否則用等級 9 壓最後一次。已經用 pngquant、TinyPNG、zopfli 這類工具壓過的圖，通常壓不贏原檔，會直接略過。
- 保留 iCCP、sRGB、gAMA、cHRM、pHYs；其他輔助區塊不保留（中繼資料本來就該拿掉）。
- 寫出前重新解碼，跟原圖解碼後的 RGBA 位元組逐一比對，不同就不用。透明像素的顏色也保留，不清成 0。
- 比原檔小 `fix.minSaveKb` KB 以上、而且小 `fix.minSaveShare` 以上才寫出。

16-bit、交錯的 PNG 不處理。同一個檔案也有 `image-metadata` 時，先拿掉中繼資料再重新壓縮，只寫出一次。`fixed` 清單的 `steps` 記下做了哪幾步。

## texture-size

所有圖片檔都列入計算，包括圖集的每一頁。從檔頭讀寬高，GPU 大小 = 寬 × 高 × `runtime.bytesPerPixel`。預設 4，也就是解碼成未壓縮的 RGBA8888（網頁上的 PNG、JPEG、WebP 都是這樣）。使用 ASTC、ETC2 等壓縮貼圖的平台，改 `runtime` 或把這個數字當上限看。

- 任一邊超過 `textureSize.warnSide`：`note`。
- 任一邊超過 `textureSize.maxSide`：`high`。很多手機 GPU 單張貼圖的上限就是這個值。
- 檔案大小 ÷ 像素數超過 4 bytes，而且檔案達 `textureSize.bloatMinKb`：`note`，寫「檔案比沒壓縮的像素還大」。同一個檔案有 `image-metadata` finding 時，指向那一條。

全部圖片的 GPU 大小合計寫在 `totals.gpuMB`。這個數字是「全部同時載入」的上限，實際用量要看遊戲當下載入了哪些圖。

## atlas-usage

讀這些圖集格式（`lib/atlas.js`、`lib/sheets.js`），都換成同一種「頁面 + 區塊」資料：

- Spine `.atlas`（libGDX 文字格式，3.x 和 4.x 的寫法）
- TexturePacker JSON（hash、array），Phaser、Pixi 等也用這種
- Phaser 3 multi-atlas JSON（`textures` 陣列）
- LayaAir `.atlas`（內容是 JSON，`meta.image` 可列多頁，區塊用 `idx` 指定頁）
- Egret sheet JSON（`file` + `frames`）
- XML `.plist`（Cocos、TexturePacker 的 format 0–3）。沒寫圖片檔名時，用旁邊同名的 `.png`；也沒有就寫進 `unreadable`。粒子 `.plist` 等沒有 `frames` 的不是圖集，不列

不認得的 JSON 不算圖集，不寫進 `unreadable`。`batch-breaks` 只用 Spine `.atlas` 對應骨架。

每一頁：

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

設計解析度依序從這些地方讀：`--design WxH` 參數，然後是認出的引擎專案（見下方「引擎專案」）。都讀不到時，這條規則不執行，並在 `summary` 裡寫明缺什麼。

## audio-size

讀 mp3、ogg（Vorbis、Opus）、wav 的檔頭，取得長度、取樣率、聲道數。讀不到的格式寫進 `unreadable`，不猜。

解碼後大小 = 長度 × `runtime.audioDecodeRate` × 聲道數 × `runtime.audioBytesPerSample`。預設值是瀏覽器 Web Audio 的做法：整段解碼成 32-bit 浮點，取樣率是 AudioContext 的取樣率（通常 48 kHz），跟檔案本身的取樣率和位元率無關。原生平台或串流播放時，改 `runtime` 或只把這個數字當上限看。

- 立體聲，而且長度不超過 `audio.sfxMaxSec`：`note`，寫「短音效是立體聲，轉成單聲道後解碼大小減半」。
- 長度達 `audio.longSec`：`note`，寫長度和解碼後大小。
- 單一檔案解碼後達 `audio.highMb`：`high`。

全部音效解碼後的合計寫在 `totals.audioMB`。

## setup-pose-hidden（估算）

讀每個 Spine `.json`。初始姿勢有附件、而且 alpha 達 `fillLayers.alphaVisible` 的 slot，如果每一段動畫在 0 秒時都沒有顯示它（附件被關掉，或 alpha 低於門檻），就列出。合計面積（每片最多 1 個畫面）達 `setupPoseHidden.minPx` 才列。合計達 1 個畫面時標成 `high`；沒有設計解析度時一律 `note`。沒有動畫的骨架不檢查。

列出 slot 名稱、附件、面積。骨架還沒播動畫、或停在初始姿勢時，這些附件會整片畫出來。

## alpha-hidden（估算）

同樣的取樣（每 `fillLayers.sampleSec`）。附件還掛著，但 alpha 低於 `alphaHidden.maxAlpha` 的片段：連續時間達 `alphaHidden.minSec`、而且面積達 `alphaHidden.minPx` 才算。同一個 slot 只留面積 × 秒數最大的一段。每個骨架合成一條 finding：slot、動畫、秒數、最低 alpha、面積。合計達 1 個畫面時標成 `high`。

alpha 接近 0 時看不到，但引擎照樣送進 GPU 畫。程式在執行時改的透明度看不到。

## static-slots（估算）

逐段動畫看：這段動畫裡，slot 的每條 slot 時間軸（顏色、附件）都只有一個值（所有關鍵幀除了時間和曲線都相同，或沒有時間軸），沒有 deform 時間軸；掛的骨骼和所有上層骨骼的骨骼時間軸也都只有一個值，且不受 IK、transform、path 約束：算這段動畫的靜態 slot。附件可以是初始姿勢掛的，也可以是動畫第 0 秒才掛上的（背景常把天空、遠景分在不同動畫各自打開）。動畫開始時看得到的靜態 slot 達 `staticSlots.minCount` 個、合計面積達 `staticSlots.minPx` 時，列出靜態面積最大的那段動畫的 slot 名稱與面積，以及其他也達門檻的動畫。一律 `note`。程式是否另外控制這些節點，檔案裡看不到。

## batch-breaks（估算）

需要找得到骨架的圖集：同資料夾、同檔名的 `.atlas`，否則同資料夾裡唯一的 `.atlas`。找不到就不檢查。

依 `slots` 的繪製順序，把當下畫出的附件（alpha 為 0 的也算，因為照樣會畫）逐一比對：跟前一片的圖集頁或混合模式不同，就多一次 draw call；兩者都變時記成換圖集頁。clipping 附件另外計數，並打斷合批。取初始姿勢和每段動畫每個取樣點裡最多的一個。達 `batchBreaks.list` 時列出，達 `batchBreaks.high` 時標成 `high`。列出動畫、時間、draw call 數、換頁與換混合模式的次數、最常見的切換。drawOrder 時間軸不計算；骨架以外的 UI 也會打斷合批，這裡看不到。

## locale-duplicates

路徑裡的語系資料夾：上一層資料夾名稱含 `lang`、`locale`、`i18n`、`l10n`、`translat` 時，形狀像語系代碼的名稱（2–3 個英文字母，或 `zh-TW`、`pt_BR` 這種寫法）都算；否則名稱必須是已知的語系代碼（ISO 639-1、常見的 ISO 639-2、Windows 三字母代碼，`bg` 除外，因為通常是背景），而且同一層至少還有一個已知語系代碼的資料夾。`ui`、`fx` 這類資料夾不算。把這段換成 `*`當作同一張圖的不同語系版本。同一個 `*` 路徑在 2 個以上的語系裡逐位元組相同，就是重複。每個 `*` 資料夾合成一條 finding：哪些圖、幾份、哪些語系、多出多少檔案大小、同時載入多個語系時多占多少 GPU。多出的檔案大小達 `localeDuplicates.minMb` 才列。一律 `note`。

## soft-downscale

PNG 才檢查（JPEG、WebP 不解碼）。不是圖集頁的圖整張看；圖集頁逐區塊看。面積達 `softDownscale.minPx`、而且 alpha 不為 0 的部分達 `softDownscale.minDrawn` 的才算。

做法：預乘 alpha 後，每 2×2 平均縮成一半，再用雙線性放大回原尺寸，跟原圖比 PSNR（RGB 與 alpha 一起，隔行隔列取樣）。PSNR 達 `softDownscale.minPsnr` dB 的列出名稱、尺寸、PSNR。每個檔案可省的 GPU 上限（符合的面積 × `runtime.bytesPerPixel` × 3/4）達 `softDownscale.minSaveMb` 才列。一律 `note`。PSNR 高的多半是光暈、柔邊、模糊遠景；要不要縮由美術看過決定。

`--fast` 不解碼 PNG：不跑這條規則，也不檢查 `atlas-usage` 的透明邊（頁面用量照算）。

## 引擎專案

規則本身不看引擎，只看檔案格式（PNG、JPEG、WebP、Spine JSON 與 atlas、音效）。任何資料夾都能檢查。

`lib/engines/` 裡的 adapter 從輸入資料夾往上找專案根目錄。認出時只多做兩件事：

- 跳過引擎產生的資料夾，只限專案根目錄那一層（例如 Cocos 的 `library`、`temp`、`local`、`build`）。專案裡更深處同名的資料夾照樣檢查。
- 讀設計解析度。

認不出時當作一般資料夾：只跳過 `.git`、`node_modules`、`out` 和 `.meta` 檔，設計解析度只能用 `--design`。

目前的 adapter：

- Cocos Creator 2.x（`project.json` + `assets/`）：場景（`.fire`）裡 Canvas 的設計解析度，不只一種時取最常出現的，並在 `design.source` 註明。
- Cocos Creator 3.x（`settings/v2`）：`settings/v2/packages/project.json` 的 `general.designResolution`，讀不到時同 2.x 讀場景。

新增 adapter 要有真實專案或測試資料可以驗證，不猜。

## 執行環境假設

`thresholds.json` 的 `runtime` 是換算用的假設，不是門檻：每像素 bytes、音效解碼取樣率、每個樣本 bytes。預設值是網頁（WebGL、Web Audio）。報告裡用到它們的數字都是「按這個假設」的上限。

## 不做的規則

- `name-encoding`（slot、附件、圖片名稱的亂碼）：掃過本機 2511 個 Spine 骨架，沒有一個名稱有亂碼。看到的亂碼多半是讀取時用錯編碼，不是檔案本身的問題，所以不做。

## 相同的骨架

內容逐位元組相同的 `.json` 骨架只檢查第一個，其他的路徑寫在第一個骨架每條 finding 的 `numbers.sameAs`。
