# 檢查規則

數字門檻全部讀 `protocol/thresholds.json`。每條 finding 都要帶：規則 id、檔案（相對於輸入資料夾的路徑），以及判斷時用到的數字。規則沒有觸發，就不寫進 `findings`；跑過的規則列在 `checked`，報告的摘要寫出「已檢查、沒有問題」的規則。

判斷由 `cli.js` 呼叫各規則的程式完成。不要手寫 findings。要改規則，同時改這份文件和程式。

每條 finding 的 `level` 是 `note`（列出）或 `high`（明顯超出），各規則自己判斷。報告用的是 `priority`（P0–P3），由 `level` 和 `outcome.kind` 決定：

- **P0**：圖片單邊超過 `textureSize.maxSide`（部分手機顯示不出來）；`missing-region`（骨架讀不出來）；同資料夾有骨架在用的 `atlas-mismatch`（圖取錯位置）；`fill-layers` 同一時刻看得到的、或 `alpha-hidden` 同一時刻看不到卻還在畫的（只算列出的那幾處），達 `fillLayers.high` 層的時間有 `priority.p0MinSec` 以上（任何一段動畫達到就算，不只峰值那段）。兩條用同一套門檻。`runtime.zeroAlphaDrawn` 為 false 時 `alpha-hidden` 一律 P3；峰值不到 `alphaHidden.minorLayers` 層的 `alpha-hidden` 也是 P3。初始姿勢（沒有動畫）的疊層沒有時間長短，達 `fillLayers.high` 就算。
- **P1**：其他 `high`：記憶體、下載量大；`batch-breaks`、`heavy-skeleton` 的 `high`（draw call、骨架計算是 CPU 成本，最高 P1）；`fill-layers`、`alpha-hidden` 達 `fillLayers.list` 層的時間有 `priority.p0MinSec` 以上。
- **P2**：沒到上面的 `fill-layers`、`alpha-hidden`、`batch-breaks`、`heavy-skeleton`；`setup-pose-hidden`（要看程式怎麼顯示骨架，最高 P2）；記憶體達 `priority.p2MemoryMb` MB，或下載量達 `priority.p2DownloadMb` MB。
- **P3**：其他，以及 `static-slots`、沒有骨架在用的 `atlas-mismatch`（可能是沒在用的舊檔）。

同一個素材（骨架的 `.json` 與它的圖集、頁面，或同一個檔案）的 finding 互相寫在 `related`。疊層只算看得到的（alpha 達 `fillLayers.alphaVisible`），透明度藏圖算看不到卻還在畫的：同一時刻實際在畫的是兩者相加（`fill-layers` 的 `numbers.hiddenAtPeak` 是疊層峰值那一刻看不到的層數），改掉藏圖不會讓疊層的數字變少。同一張圖的記憶體可省量（圖集浪費、縮半、尺寸過大）會重疊，不能相加。圖集頁上的 finding 都連到那一頁所屬的圖集（列出最多區塊的那個）。報告的總覽以素材為單位計數，每個素材算它最高的那一級。

`actions[].unattended` 只有無損的動作是 true；其他可自動的動作（`auto`）都要人看過畫面，agent 不能沒問就套用。

改完畫面會變的（`visual` 是 `changes`：`fill-layers`，以及沒有可以直接關的 `alpha-hidden`）比上面的規則再降一級（P3 不再降），原本的等級寫在 `priorityBefore`；同一級裡排在畫面不變、幾乎一樣的後面。先做不影響畫面的。

這只是排序，不是分數。

每條 finding 另外帶這些欄位（`protocol/schema.json`），給人看也給 agent 讀：

- `id`：穩定編號，`apply` 用它挑要做的項目。
- `where`：檔案、骨架、圖集（共用頁面時列出所有圖集）、動畫、時間、slot、區塊、語系。
- `outcome`：改了之後會怎樣，先寫結果再寫原因。`kind` 是 `fill`（每幀少畫多少）、`draws`（繪製次數）、`glitch`（畫面瑕疵）、`memory`（記憶體 MB）、`download`（玩家的下載量，附按 `runtime.downloadMbps` 換算的秒數）、`storage`（建置包、熱更新、CDN 的容量，玩家下載不變）。
- `certainty`：`exact`（從檔案數出來的）、`estimate`（算出來的）、`upper`（最多能省的量）。`overlaps` 列出可省量會重疊的規則，不能相加。
- `risks`：通用的風險代碼（例如 `code-may-control`、`changes-mix`、`moves-path`）。報告只在卡片上寫會改變改法的那幾個（`lib/catalog.js` 的 `RISKS`）；其他代碼留給 agent 讀。引擎 adapter 的 `riskNotes` 寫在 findings.json。
- `actions`：可用的改法，`auto` 表示 `apply` 能自動做，`safety` 是 `lossless`、`art-review`（要看過畫面）或 `rd-confirm`（要先問 RD）。
- `owner`：通常由誰改（美術、RD、音效）。報告不依職能分開。
- `images`：報告要顯示的原圖：輸入資料夾裡的檔案路徑和尺寸；Spine 的貼圖另帶 `crop`（在圖集頁上的位置，`rotate` 表示圖集裡轉了 90 度存放）；`marks` 是要框起來的區塊。圖集頁的實際尺寸跟 `.atlas` 記錄的不同時（`.atlas` 可能是舊的），不裁圖，也不檢查那頁的透明邊和縮半，寫進 `unreadable`。報告卡片左邊放的是縮圖：只取 `crop` 那一塊（沒有 `crop` 取整張），長邊最多 200 px、維持比例，存成無損壓縮最小的 PNG，放在報告旁的 `images/`；不是 PNG 的（例如 JPEG）才整個檔案複製過去。不提供滑鼠移上去放大。縮圖和截圖影片都是快捲到才載入（收起來的 P3 不載），打開報告只下載看得到的部分。

文件層級另帶 `thresholds`（這次用的門檻）與 `runtime`（換算用的假設）。

報告依資源分區（Spine、圖集、圖片、音訊；圖片規則落在圖集頁上的歸圖集），區內再依問題類型分。每個問題類型的「原理」「怎麼算」「何時列出」「看不到的」寫一次，文字在 `lib/catalog.js`，不寫在各規則的程式裡。每張卡片是：原圖、名稱與檔案類型、問題（含數字）、建議（開頭寫在哪裡改）、預期（算得出來的可省量）或目標（要手動降到的門檻）；路徑和同素材的其他條用灰字。P3 預設收起來。原圖複製到報告旁邊的 `images/`，整個資料夾可以直接傳給別人；Spine 從圖集頁裁出那張貼圖，不另外畫圖。

標成**估算**的規則只看檔案內容。程式在執行時設定的透明度、位置、縮放、顯示狀態都看不到。報告裡這類 finding 會寫明是估算；實際數字要在遊戲執行時量。

## image-metadata

讀每個 PNG、JPEG、WebP 的區塊結構（`lib/imagemeta.js`）：

- PNG：`tEXt`、`zTXt`、`iTXt`、`eXIf`、`tIME`，以及小寫開頭的私有區塊
- JPEG：APP1 的 XMP、APP13（Photoshop）、APP3–APP12、APP15、COM
- WebP：`EXIF`、`XMP `

只記區塊種類、關鍵字和大小，不讀出內容。以下區塊會保留，不算可拿掉：色彩描述檔（PNG `iCCP`、JPEG APP2、WebP `ICCP`）、JFIF（APP0）、Adobe 色彩轉換（APP14，拿掉會讓某些 JPEG 顏色變掉），以及 JPEG 的 Exif（可能帶有方向資訊）。

可拿掉的合計達 `imageMetadata.minKb` 時列出：檔名、尺寸、檔案大小、可拿掉的大小，以及最大的一個區塊種類。可拿掉的比例達檔案的 `imageMetadata.highShare`、而且可拿掉的量達 `imageMetadata.highMinKb` 時，標成 `high`。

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

## atlas-mismatch

每個 .atlas 各自跟 PNG 比：記錄的頁面寬高跟 PNG 實際寬高不同時，那個 .atlas 一條 `high`（同一張 PNG 被幾個 .atlas 列出時，對得上的那個當這頁的基準，照常檢查；對不上的各列一條，寫 `numbers.otherFits`）：寫兩個尺寸、區塊總數、位置加尺寸超出 PNG 的區塊數（`numbers.outside`），預覽是實際的 PNG 框出 .atlas 記錄的區塊。等比例縮放過的也列：有的執行環境照 PNG 實際尺寸換算座標。這頁的透明邊、縮半、用量都不檢查（座標不可信），也不寫進讀不了的檔案。同資料夾有骨架配到「這個」.atlas（見 `batch-breaks` 的配對方式）時 `numbers.paired` 是 true，P0；沒有的話 P3（可能是沒在用的舊檔，建議先搜尋檔名）。預覽的外框取 PNG 和 .atlas 記錄尺寸的較大者，PNG 沒有的部分留空。建議是整組重新匯出，不判斷是 PNG 還是 .atlas 錯。

## missing-region

骨架配得到圖集時（同資料夾同檔名的 `.atlas`，否則同資料夾唯一的 `.atlas`），每個 skin 裡的 region、mesh、linkedmesh 附件，用 `path`（沒有就用附件名）到 .atlas 的區塊名稱找；找不到的列成一條 `high`（P0）：執行階段找不到區塊會直接報錯，整個骨架讀不出來。圖集是猜的（同資料夾唯一的那個）而且不重複的圖名有一半以上都找不到時，當成配錯圖集，不列。Spine 4.1 的序列（`sequence`）附件不檢查。

## mesh-stripped

骨架 JSON 是 3.x（`skeleton.spine` 的主版本號小於 4）、而且配得到圖集時，mesh 和 linked mesh 附件用到的圖，在 .atlas 裡原尺寸（`orig`）比打包尺寸大（打包時裁過透明邊）的，每個骨架列一條。mesh 的 UV 是照整張原圖算的；3.x 的執行程式只把 UV 對到裁過的那一塊、不看偏移量，圖會被拉伸、偏移（4.0 起的執行程式會還原）。region 附件照原尺寸和偏移量還原，不受影響。差多少 = 被裁掉的寬或高 ÷ 原尺寸，取大的（`numbers.maxShare`）；差 5% 以上是 `high`（P1），以下 `note`（P2）。改法是讓這幾張圖不被裁：在 PS 給它們左上、右下角各點一個不透明度 1% 的像素（打包設定的 Alpha threshold 保持 0），其他圖照樣裁；或整組不勾 Strip whitespace。整組重新匯出。執行程式的版本是從 JSON 推斷的，遊戲用改過的執行程式就不一定。

## atlas-usage

讀這些圖集格式（`lib/atlas.js`、`lib/sheets.js`），都換成同一種「頁面 + 區塊」資料：

- Spine `.atlas`（libGDX 文字格式，3.x 和 4.x 的寫法）
- TexturePacker JSON（hash、array），Phaser、Pixi 等也用這種
- Phaser 3 multi-atlas JSON（`textures` 陣列）
- LayaAir `.atlas`（內容是 JSON，`meta.image` 可列多頁，區塊用 `idx` 指定頁）
- Egret sheet JSON（`file` + `frames`）
- XML `.plist`（Cocos、TexturePacker 的 format 0–3）。沒寫圖片檔名時，用旁邊同名的 `.png`；也沒有就寫進 `unreadable`。粒子 `.plist` 等沒有 `frames` 的不是圖集，不列

不認得的 JSON 不算圖集，不寫進 `unreadable`。`batch-breaks` 只用 Spine `.atlas` 對應骨架。

同一張頁面圖被好幾個圖集列出時（同一個骨架匯出兩份、留著舊的圖集、兩個骨架打包在一起），只檢查一次。區塊用所有圖集列在這頁的聯集（同名、同位置的只算一次），所以不會因為只看其中一個圖集而低估用量。列出最多區塊的那個圖集寫在 `where.atlas`，全部寫在 `where.atlases`。

每一頁：

- 用量 = 各區塊寬 × 高的總和 ÷ 頁面面積。旋轉過的區塊照實際占用的面積算。
- 頁面面積達 `atlasUsage.minPagePx`、用量低於 `atlasUsage.minUsed` 時，試著把長邊減半（可重複）：每個區塊（可旋轉）放得進、而且區塊總面積不超過新頁面的 `atlasUsage.packEfficiency`，就算放得下。放得進的最小頁面比原頁面少 `atlasUsage.minSaveMb` 以上才列出：原尺寸、新尺寸、用量、少多少記憶體。放不進更小的頁面時不列，因為只重新排版省不到。

PNG 頁面另外看每個區塊的透明邊（合計可省少於 `atlasUsage.trimMinMb` 的頁面不列）：解碼該頁，找出每個區塊內 alpha 不為 0 的範圍。透明部分占區塊面積達 `atlasUsage.trimShare`，而且區塊面積達 `atlasUsage.minRegionPx` 的區塊，每頁合成一條 finding：區塊數、合計約占頁面多少，以及透明部分最多的幾個區塊的名稱、原尺寸、實際內容尺寸。3.x 骨架的 mesh 在用的區塊不能裁（見 `mesh-stripped`）：從透明邊的清單和可省量拿掉（可省量是照「這幾張點角落像素、其他照樣裁」算的），寫在 `numbers.meshRegions`；拿掉後可省的不到 `atlasUsage.trimMinMb` 就不列。排進更小頁面的那種，頁面上有這種區塊時也寫 `numbers.meshRegions`，建議裡註明這幾張不能裁。JPEG 頁面沒有 alpha，跳過這一項；WebP 頁面目前不解碼，也跳過。交錯（interlaced）的 PNG 不解碼，寫進 `unreadable`。

## fill-layers（估算）

讀每個 Spine `.json`，算出骨架在初始姿勢和每段動畫中，同一時間畫了多少面積。

- 骨骼：照 `bones` 的父子關係算世界座標（平移、旋轉、縮放、斜切），依骨骼的 `transform` 繼承模式（normal、onlyTranslation、noRotationOrReflection、noScale、noScaleOrReflection）照 Spine 執行環境的算法處理。動畫的 rotate、translate、scale、shear 時間軸以線性內插取值，曲線也當線性處理。IK、transform、path 約束不計算。
- 附件：每個 slot 當下的附件（初始姿勢加上 attachment 時間軸）。region 用四個角換算到世界座標後的面積；圖集匯出時裁掉了透明邊（`.atlas` 的 `orig`／`offset`，4.x 的 `offsets`）時，跟執行環境一樣只算裁過的那塊四邊形；mesh 用頂點（含權重）換算到世界座標後的多邊形面積。deform 時間軸不計算。boundingbox、point、path 不算面積。clipping 不扣面積。
- 透明度：slot 顏色 × color（或 rgba）時間軸 × 附件顏色的 alpha。alpha 低於 `fillLayers.alphaVisible` 的不計入面積。
- 取樣：每段動畫從 0 秒到最後一個關鍵影格，每 `fillLayers.sampleSec` 取一次。
- 層數 = 該時間點所有計入的附件面積加總 ÷（設計寬 × 設計高）。骨架在畫面上的位置不知道，所以不扣掉畫面外的部分，只把每一片附件最多算成 1 層（超出整個畫面的部分不會畫）。假設節點縮放是 1。
- 放大倍率（`numbers.topSlots[].scale`）= √（這片在畫面上的面積，截成 1 層之前 ÷ 它用到的貼圖像素）。region 的貼圖像素是圖集裡那塊的寬×高（`texW`×`texH`）；mesh 是 UV 蓋到的部分。找不到圖集時改跟 JSON 裡的附件尺寸比。`screens` 是這片截之前約幾個畫面大。

每個骨架列出層數最高的動畫、時間點、層數，以及占最多的前 `fillLayers.topSlots` 個 slot（名稱、混合模式、層數）。

比畫面大的片的 key 會跟同一片在 `alpha-hidden` 的看不到區間合併成一份（同一段動畫）；合併後只剩不到 0.3 秒看得到的，報告寫「等於刪掉，可以改成 1–2 片比較不透明的全螢幕霧」。目標跟著等級：P0 寫先降到 `fillLayers.high` 以下，P1 寫降到 `fillLayers.list` 以下，P2（超過的時間很短）寫影響小。

比畫面大的片（截之前超過 1 個畫面；16×16 以下拉滿畫面的小圖除外，那多半是壓暗底或黑幕，本來就要蓋滿）：峰值那段動畫裡，每個這樣的 slot 和它比畫面大的時段（`numbers.bigSlots`，幀數照骨架的 fps，沒記的以 30 換算），在那些時段關掉每片少 1 層。`numbers.afterBig` 是把它們在那些時段都關掉後，這段動畫任何時間點最高剩幾層（逐一取樣重算，峰值可能換到別的時間點）。其他也超過門檻的動畫各自寫幾片、關掉約剩幾層。目標分兩段：達 `fillLayers.high` 的先降到 `fillLayers.high` 以下（脫離 P0），再往 `fillLayers.list`。峰值達 `fillLayers.list` 時列出，達 `fillLayers.high` 時標成 `high`。加色（additive）、濾色（screen）的 slot 另外註明，因為它們通常是全螢幕的光暈。

設計解析度依序從這些地方讀：`--design WxH` 參數，然後是認出的引擎專案（見下方「引擎專案」）。都讀不到時，這條規則不執行，並在 `summary` 裡寫明缺什麼。

## audio-size

讀 mp3、ogg（Vorbis、Opus）、wav 的檔頭，取得長度、取樣率、聲道數。讀不到的格式寫進 `unreadable`，不猜。

解碼後大小 = 長度 × `runtime.audioDecodeRate` × 聲道數 × `runtime.audioBytesPerSample`。預設值是瀏覽器 Web Audio 的做法：整段解碼成 32-bit 浮點，取樣率是 AudioContext 的取樣率（通常 48 kHz），跟檔案本身的取樣率和位元率無關。解碼後的資料從載入起一直留在記憶體，到釋放為止，不是只有播放時才占。原生平台或串流播放時，改 `runtime` 或只把這個數字當上限看。

- 立體聲，但左右聲道是同一個聲音：全部合成一條 `note`，列出檔案和合計大小；轉成單聲道少一半，聽起來一樣。MP3（Layer III）不解碼，讀每個 frame 的 side info：聯合立體聲只開 M/S 時，side（左減右）那一路沒有任何資料就是左右相同；開了 intensity stereo 的 frame 比不出來，算成不同；左右分開編碼的 frame，兩個聲道的編碼參數完全一樣就是同一個聲音。有聲音的 frame 有 95% 以上這樣、而且 side 占全部資料 0.5% 以下，才算一樣。WAV 逐樣本比對。其他格式（OGG 等）沒辦法比對，只在摘要寫幾個。只差一點的（例如有一點左右移動或殘響）不算一樣。
- 長度達 `audio.longSec`：`note`，寫長度和解碼後大小；改法是改用 `<audio>` 邊播邊解碼（記憶體只留正在播的一小段），或縮短循環段。引擎 adapter 認得已經設成邊播邊解碼的（Cocos 2.x：`.meta` 的 `downloadMode` 是 1，DOM Audio），這種不列，也不算進記憶體合計。
- 單一檔案解碼後達 `audio.highMb`：`high`。

全部音效解碼後的合計寫在 `totals.audioMB`。

## setup-pose-hidden（估算）

讀每個 Spine `.json`。初始姿勢有附件、而且 alpha 達 `fillLayers.alphaVisible` 的 slot，如果每一段動畫在 0 秒時都沒有顯示它（附件被關掉，或 alpha 低於門檻），就列出。合計面積（每片最多 1 個畫面）達 `setupPoseHidden.minPx` 才列。合計達 1 個畫面時標成 `high`；沒有設計解析度時一律 `note`。沒有動畫的骨架不檢查。

列出 slot 名稱、附件、面積，以及每段動畫是怎麼藏它的（`hiddenBy`）：`attachment`（附件 key 關掉）、`alpha`（每段都用 alpha 0）、`mixed`（有些用 alpha）。骨架剛顯示、還沒套上動畫的那一幀，這些附件會整片畫出來。

改法 `spine-setup-attachment-off`：關掉初始姿勢的附件；用 alpha 藏它的動畫（`alphaAnims`）先在第 0 秒補一個附件 key，否則之後靠 alpha 淡入時就永遠不會出現。

## 疊幾張全螢幕大小的圖

`fill-layers`、`alpha-hidden` 每張卡最上面一行，用「同一刻疊了幾張全螢幕大小的圖」寫影響。1 張就是 1 層：跟整個畫面一樣大的一張圖；比畫面大的也只算 1 張，小的照面積算。看不到卻還掛著的圖（alpha 低於 `fillLayers.alphaVisible`）手機也要畫，一樣算。不換算成 fps：fps 要看手機，從檔案算不準。

一個骨架一條（`numbers.stack`，同一個骨架的 `fill-layers`、`alpha-hidden` 兩條相同）。每段動畫的每個取樣點各算一次，同一段動畫、同一個取樣點，不跨動畫、不跨時間相加：

- `sheets`：最重的一點全部在畫的張數；`seen`、`hidden` 是其中看得到、看不到的；`anim`、`t` 是那一點；`overSec` 是那段動畫超過 `high`（= `fillLayers.high`）張的秒數。
- `afterHidden`：把列出的 `alpha-hidden` slot 在看不到的區間關掉（畫面幾乎一樣）之後，最重的一點幾張；`hidAnim` 是那一點在哪段動畫。一處都關不了時是 null。
- `afterBig`：再把比畫面大的片也關掉（每片最多 1 張，在遮罩裡的照遮罩內的面積）之後。沒有比畫面大的片時是 null。
- `need`：上面做完之後，最重的一點還超過 `high` 幾張。
- `gainAt`：關掉看不到的圖少最多的那一點（`anim`、`t`、`sheets`、`seen`、`hidden`、`after`）。
- `afterAlpha0`、`alpha0At`：一處都關不了（只有 `dip`、`faint`）時，把列出的全部關掉；要先把 alpha 改成 0，觀感會變。

骨架放在哪裡由引擎 adapter 讀（`numbers.placement`，Cocos 2.x、3.x）：找出專案裡所有 prefab、場景中用到這個骨架檔的 `sp.Skeleton`（用 `.meta` 的 uuid 對），把節點到根的縮放乘起來，面積照縮放算；上層最近的 Mask（矩形、橢圓、圖片模板；反向和 graphics 不算）換算成骨架座標的矩形，每片只算三角形在矩形裡的部分。中間有節點旋轉、或節點是嵌進來的 prefab（位置存在覆寫裡）時不算遮罩。用到好幾處時取上限：縮放取最大；每一處都有遮罩才算遮罩，矩形取全部的外框。只看直接放骨架的那個檔案，那個 prefab 再被放進別的 prefab 或場景時的縮放、遮罩不跟。找不到的照骨架原尺寸算。內容完全相同的骨架只算第一份的位置。

報告：

- `fill-layers` 卡第一行：「動畫「X」第 t 秒同時疊了約 N 張全螢幕大小的圖（看得到 a 張、看不到卻還在畫 b 張），超過 3 張約 s 秒；先關掉看不到的圖 → 最多 c 張；再關掉比畫面大的片 → 最多 d 張；要到 3 張以內還要再少約 n 張」，沒有的段落省略；沒超過 `high` 的寫「最多同時疊約 N 張，沒超過 3 張」。
- `alpha-hidden` 卡第一行：`gainAt` 那一點「同時疊了約 N 張，其中 b 張看不到，手機照樣要畫；關掉後剩 a 張，畫面幾乎一樣」，`afterHidden` 還超過 `high` 時指向「同時疊太多層」；只有 `dip`、`faint` 的寫「照現在不用改」和改 alpha 後剩幾張。
- 第一行下面一條堆疊條：一格一張，看得到的實心、看不到的斜線，`high` 的位置畫一條線。原本的問題敘述改小字。
- 節頭先寫一句白話的影響、「1 張」的定義和堆疊條的圖例；原理、怎麼算、何時列出、看不到的收進「原理、怎麼算」。
- 先做這幾件多一欄「最多疊幾張」（該素材 `stack.sheets`，超過 `high` 的加粗；沒有的寫 —）；要做的事寫成「疊層：最多 N 張，照建議改完最多 d 張，要到 3 張還要少約 n 張」「藏圖：N 張裡 b 張看不到，關掉剩 a 張」。
- 同一級裡，`fill-layers` 依 `stack.sheets` 排。
- 摘要多一句：幾個骨架同一刻疊超過 `high` 張、最多幾張（其中幾張看不到），幾個骨架有整張以上看不到卻還在畫的圖，舉少最多的一個。
- 初始姿勢只有一幀，不在取樣裡：峰值在初始姿勢的 `fill-layers` 卡沒有這一行，照舊寫層數。
- 等級照層數（`fillLayers.high`、`fillLayers.list`）定，跟這一行用的是同一個數。

## 改前｜改後截圖（capture）

`check` 不截圖。`capture` 另外跑，在引擎上把卡片的建議做一次給人看，數字寫進 `findings.json` 的 `captures`，報告卡片在堆疊條下面多一組改前、改後。Cocos Creator 2.x、3.x（`lib/engines/cocos-stage.js`，頁內是 `cocos-stage-page.js`，依引擎版本分支）。兩版網頁版的 Spine 都不跳過 alpha 0 的附件（3.8 spine-wasm、2.4 spine-assembler 的 realTimeTraverse 只跳過沒有附件的 slot）；每格另外記下改前改後畫了幾個三角形（3.x 從裝置讀，2.x 數 WebGL 的 drawElements），看不到的圖關掉後三角形變少，就是原本照畫的實證。專案自己的程式也可能另外跳過 alpha 剛好 0 的附件：2.x 建置保留專案程式（2.x 的序列化器遇到缺程式的 prefab 會失敗；舞台放上去的 prefab 先拿掉遊戲自己的元件，頁面暫停遊戲排程、不准切場景），所以這類補丁會生效；3.x 建置不含專案程式，不會生效。卡片那一刻關掉前後三角形一樣時，小字寫「這一刻這些看不到的圖本來就沒有畫」，並寫播放的格子裡有幾格三角形變少（alpha 接近 0 但不是 0）。

- 要關哪些 slot 不在執行時重新判斷，照 `numbers.sweep`：每個取樣點列出的 `alpha-hidden` slot 在看不到的區間，`fill-layers` 再加比畫面大的片，就是卡片第一行算的那一組。`alpha-hidden` 用 `gainAt` 那段動畫，`fill-layers` 用 `stack` 最重那段；最多 `capture.maxSec`（預設 4）秒，每 `fillLayers.sampleSec` 一格。
- 用骨架所在的 prefab（有遮罩時用有遮罩的那個，跟 `numbers.placement` 同一個），用 `.meta` 的 uuid 載入、骨架用資料的 uuid 和節點名稱找；同 prefab 裡其他會畫的元件、粒子關掉，遮罩自己的模板留著。找不到 prefab 的骨架單獨放在畫面中央；只放在場景裡的（2.x 常見）也單獨放在中央，但照場景的縮放，有遮罩時另外做一個同樣大小、同樣相對位置的矩形遮罩。
- 每格：定格在那個時間畫一次（改前），把那格的 slot 附件關掉再畫一次（改後），逐像素比對（任一色版差超過 8/255 算不同），記下兩次的 draw call。
- 對照：卡片那一刻先畫兩次；兩次不同（`control` 不是 0）或幾乎沒畫出東西（`drawn` 不到 0.1%）時 `valid` 是 false，報告不寫差異。
- 卡片那一刻存成縮圖 JPEG（寬 360）和原尺寸 PNG（重新存成無損壓縮最小的，像素不變），整段做成左右並排的 webm（每邊是畫布原尺寸，VP9，位元率隨尺寸放大、最多 20 Mbps，每格停 `sampleSec`，播兩遍），寫到 `captures/`。2.x 的場景根節點縮放是編輯器存的，不算；骨架所在節點的縮放照算（2.x 遊戲常把骨架放大 1.5 倍）。
- 預設只截 `high` 的 `fill-layers`、`alpha-hidden`；`--all` 全部，`--ids` 指定。卡片那一刻關掉後少不到 0.1 張的不截；`numbers.zeroAlpha` 是 `{ cached }` 的也不截：遊戲裡是動畫快取模式、照畫 alpha 0，舞台只能用即時模式，專案的 alpha 0 不畫會讓改前改後看起來一樣。
- 標成「prefab 單獨播放／網頁版」：沒有背景、UI、遊戲程式；原生版的 Spine 會跳過 alpha 剛好 0 的附件，draw call 和差異不一定相同。

## alpha-hidden（估算）

同樣的取樣（每 `fillLayers.sampleSec`）。附件還掛著，但 alpha 低於 `alphaHidden.maxAlpha` 的片段：連續時間達 `alphaHidden.minSec`、而且面積達 `alphaHidden.minPx` 才算。每個 slot、每段動畫各記一筆：起訖秒數、秒數、最低 alpha、圖、面積。每個骨架合成一條 finding。峰值（`numbers.peakLayers`）是同一段動畫、同一時間點，只算列出的那幾處的合計面積（不跨動畫、不跨時間相加；其他 slot 短暫淡出不算），達 1 個畫面時 `level` 標成 `high`。`autoPeakLayers` 是其中自動修正改得到的部分（落在 alpha 低於 `fillLayers.alphaVisible`、不是曲線淡出的區間），`manualCount` 是要手改的處數；`overListSec`、`overHighSec` 是合計達 `fillLayers.list`、`fillLayers.high` 層的秒數，用來定 P 級。

alpha 接近 0 時看不到，但按 `runtime.zeroAlphaDrawn` 的假設，引擎照樣整片畫。程式在執行時改的透明度看不到。

專案自己關掉 alpha 0 的繪製時：`runtime.zeroAlphaSkipCalls` 列出這種函式（`engine` 是適用的 adapter，`call` 是函式名）。adapter 在專案腳本（`assets/` 下的 .ts、.js）找真的呼叫：註解和函式自己的定義不算。找到了，文件的 `runtime.zeroAlphaSkipped` 記下函式和檔案，摘要寫一行。它涵蓋的骨架，alpha 剛好 0 的附件當作沒畫：不算進看不到的層數、`alpha-hidden`、draw call；alpha 大於 0（例如 0.004）的照算。修正清單也扣掉 alpha 剛好 0 的區間（那裡本來就不畫，關了也省不到）。Cocos 2.x：這種做法只對即時模式（REALTIME）的骨架有效；任何一個 prefab 或場景把骨架設成動畫快取模式（SHARED_CACHE、PRIVATE_CACHE）的，照舊連 alpha 0 一起算（`numbers.zeroAlpha` 是 `{ cached: [檔案] }`，被涵蓋的是 `"skipped"`）。沒有 prefab 或場景用到的骨架照引擎預設當即時模式。程式在執行時改快取模式看不到。

沒有可以直接關的（每一處都是 alpha 停在很低但不是 0，或只是淡出淡入經過 0）：要省得先把 alpha 改成 0 再關，畫面會變，`visual` 是 `changes`。

finding 的 `numbers.slots[].invisible` 列出真的看不到（alpha 低於 `fillLayers.alphaVisible`）的區間，`whole` 表示整段動畫都看不到。每一處都列（不截斷），`kind` 是改法：`auto`（有不是曲線的看不到區間，`apply` 改得到）、`curved`（只有曲線淡出的區間，要手改）、`dip`（只是淡出淡入時短暫經過 0，看不到的時間不到 `alphaHidden.minSec`）、`faint`（alpha 一直沒低於 `fillLayers.alphaVisible`）。`dip`、`faint` 不用改：關掉會改變畫面，要省得先把那段 alpha 改成 0。`fixPeakLayers` 是改得到的那些（在看不到的區間內）同一時刻最多少畫幾層。每一處都是 `dip` 或 `faint`、而且峰值不到 `alphaHidden.minorLayers` 的骨架不出卡：寫進 `minor.alphaDips`，報告在這節最後用一行列出名稱。

報告的清單把每一處寫成要設的 key：「第 X 幀關、第 Y 幀開」。關的那一幀無條件進位、開的那一幀無條件捨去（`lib/frames.js`），照這兩格設 key 不會遮到看得到的畫面；曲線的幀數是約略值，關可以往後、開可以往前。`apply` 的改動清單用同一套幀數。

同一個 slot 在 3 段以上的動畫整段都看不到、初始姿勢有附件，而且「初始姿勢關掉、在會出現的動畫第 0 幀補開」比每段各關一次少 key 時，收合成一筆（`numbers.collapse`：整段看不到幾段、在哪幾段補開）。`handKeys` 是照清單在原檔要設的 key 數（收合後）。清單裡 key 完全一樣的動畫（例如橫版、直版各一段）合成一行。同一片在「同時疊太多層」也要關的，標出來，照疊層卡的合併版改。

改法 `spine-attachment-off-while-hidden`（`apply` 可自動做）：只處理 alpha 低於 `fillLayers.alphaVisible`（真的看不到）、而且持續達 `alphaHidden.minSec` 的區間。進出這個區間的那段淡入淡出是曲線（bezier）、而且前後值不同時，不自動改（這裡把曲線當直線算，算不準），寫進略過。區間開始加附件 key 設成空；alpha 開始回升的那一刻加 key 換回原本那時該顯示的附件；區間內原有的附件 key 改成空。alpha 介於 `fillLayers.alphaVisible` 和 `alphaHidden.maxAlpha` 之間的不改，留給美術決定。

## 改在哪（自動修正的 Spine 骨架）

從 .spine 原檔重新匯出，會蓋掉 `apply` 改過的 JSON。所以 `alpha-hidden`、`setup-pose-hidden` 這種可自動改的，看同一個素材（骨架、它的圖集和頁面）決定在哪裡改，寫在 `numbers.route`：

- `apply-rerun`：照清單在原檔要設的 key 超過 `alphaHidden.maxHandEdits` 個（`handKeys`，收合後；只算一份內容，不乘語系份數），手改不實際：用 `apply`，請 RD 每次從 .spine 重新匯出後重跑；其他要手改的照常在原檔改。
- `source`：同一個素材另有只能在原檔做、或一定要重新匯出的問題（P2 以上的 `fill-layers`、`batch-breaks`、`atlas-usage`、Spine 圖集的 `soft-downscale`，任何 `atlas-mismatch`、`missing-region`），或有曲線淡出要手改：全部在原檔一起改、只重新匯出一次，`apply` 只用來先看效果。`why` 寫是哪幾條。
- `apply-backfill`：其他情況：先用 `apply` 改匯出的 JSON，下次開原檔時照補改清單改。`apply` 寫修正版時，在旁邊存一份同檔名的 `.changes.txt`（每一處改動和略過的），因為改完重跑健檢後卡片會消失。

驗收都一樣：重新匯出後重跑健檢，這張卡消失就算改好。

## 改完畫面會怎樣（visual）

每條 finding 寫建議的改法會讓畫面怎樣（`visual`），給人排工，也給 agent 判斷能不能直接做：

- `same`（畫面不變）：`alpha-hidden`、`setup-pose-hidden`、`image-metadata`、`atlas-usage`（3.x mesh 的圖已排除）、`locale-duplicates`、左右聲道一樣的 `audio-size`。可以交給自動修正或 agent，改完逐幀比對確認。
- `intended`（回到原本樣子）：`mesh-stripped`、`atlas-mismatch`、`missing-region`。現在顯示錯，改完跟 Spine 編輯器或原圖一樣；比對的對象是編輯器的樣子。這三條目前暫不放進報告（見下）。
- `close`（畫面幾乎一樣）：`soft-downscale`、`texture-size`、`batch-breaks`、`static-slots`、改用 `<audio>` 播放的 `audio-size`。先試，改前改後比對差多少，人看一眼。
- `changes`（畫面會變）：`fill-layers`；`alpha-hidden` 沒有可以直接關的（要先把 alpha 改成 0）。由美術決定取捨。

`alpha-hidden` 清單裡有第 0 幀就關的（從前一段動畫交叉淡化過來會直接不見）或曲線淡入淡出（幀數約略）時是 `close`；每一處都只是淡出經過 0、沒有要改的，不標。音效的字樣是「聲音不變」「聽起來幾乎一樣」。

## 暫不放進報告

`thresholds.json` 的 `report.holdRules` 列的規則照常檢查、寫進 findings.json（每條 `held: true`），報告不放：不出卡片、不進「先做這幾件」、不算進摘要和計數、不列在「沒發現問題」。同一個素材的其他卡片不連到它（`related` 不含），改在哪的理由（`numbers.route.why`）也不算它。

目前是 `mesh-stripped`、`atlas-mismatch`、`missing-region`：從檔案只看得出遊戲裡會跟 Spine 編輯器不一樣，看不出現在的樣子是不是美術故意調的，也看不出這個骨架有沒有在用。等有實機佐證（遊戲截圖對照編輯器、確認有載入）再放回報告。`atlas-usage` 不裁 3.x mesh 用的圖（見 `mesh-stripped`）照舊：那是讓建議的改法不改變現在的畫面。

## 報告最上面：先做這幾件

一個素材一行，同一個素材的問題寫在同一行（一起改、只重新匯出一次）。圖會顯示錯的（P0 的 `atlas-mismatch`、`missing-region`）固定放最上面，不占名額；其他照卡片的排序（等級，同級照影響）列前 5 個 P2 以上的素材。欄位：素材、範圍（路徑前兩層，語系合併的加 `*`）、等級、最多疊幾張（見「疊幾張全螢幕大小的圖」；沒有的寫 —）、要做的事（每條問題一句，含數字）、改在哪（見上）、份數（幾個語系、幾種內容）。

## static-slots（估算）

看整個骨架，因為合併會影響每一段動畫。一個 slot 可以合併，要同時符合：

- 每段動畫裡都不動：slot 的每條時間軸（顏色、附件）只有一個值（所有關鍵幀除了時間和曲線都相同，或沒有時間軸），沒有 deform；掛的骨骼和所有上層骨骼的時間軸也只有一個值，且不受 IK、transform、path、physics 約束。加權 mesh（`vertices` 比 `uvs` 長）的頂點跟著它點名的骨骼走：這些骨骼和上層骨骼在任何動畫都不能有時間軸、不能受約束。
- 每段動畫的狀態都一樣：從沒被 key（一直是初始姿勢），或每段動畫都從 0 秒起 key 成同一組值（背景常在動畫第 0 秒才打開天空、遠景）。只在部分動畫被 key 的不算：它在沒 key 的動畫裡顯示什麼，要看之前播了哪段。第一個 key 不在 0 秒的也不算。
- 沒有繪製順序 key 移動它，也只有一個 skin 給它附件。

可以合併、而且動畫第 0 秒看得到（alpha 達 `fillLayers.alphaVisible`）的 slot，依初始姿勢的繪製順序分組：相鄰、混合模式相同的成一組；中間夾著會畫出來的別的 slot（初始姿勢有附件，或動畫會把附件打開；path、bounding box、point 附件不算）就分開，從來不畫的 slot 不影響。裁切附件的 slot 和它的 `end` slot 之後也分開：被裁切和沒被裁切的不合在一起。每個繪製順序 key 的順序也要一起檢查：別的 slot 插進組裡，或組裡的前後順序對調，就在那裡分開。兩個以上才成一組。所有組合計達 `staticSlots.minCount` 個 slot、面積達 `staticSlots.minPx` 時列出。合成一張只省得到彼此重疊的部分（每組各片面積加總 − 聯集面積，用第 0 秒的三角形算；`numbers.groups[].overlapPx`），另外每組少算組內 slot 數 − 1 個 slot。互不重疊的片合成一張幾乎不省填色。一律 `note`。程式、場景是否另外用到這些 slot，檔案裡看不到。

## heavy-skeleton（估算）

一個骨架每幀 CPU 要算多少：全部骨頭（每幀都更新）、同一刻畫出的片數（看不到的也算；專案關掉 alpha 0 繪製的骨架，剛好 0 的不算）、這些片的頂點（region 每片 4 個；mesh 每個頂點乘上它跟著的骨頭數，就是 `links`）。取初始姿勢和每段動畫每個取樣點裡片數最多的一刻（同數取頂點多的），頂點另取最多的一刻。片數達 `heavySkeleton.list.pieces`、骨頭達 `list.bones` 或頂點達 `list.links` 任一項就列出，達 `heavySkeleton.high` 任一項標成 `high`；最高 P1（跟 draw call 一樣是 CPU）。只寫數量，不換算成時間；同一個骨架同時放好幾個（例如滾輪上的符號）要乘上個數，這裡看不出來。engine adapter 知道每個用到它的 prefab、場景都設成動畫快取模式時（Cocos `placement.allCached`）不列：播的是事先算好的幀。`numbers`：`bones`、`slots`、`pieces`、`invisible`（其中 alpha 低於 `fillLayers.alphaVisible` 的）、`verts`、`links`、`anim`、`t`、`maxLinks`（與它的 `maxLinksAnim`、`maxLinksT`）、`over`（超過的是哪幾項）。`visual` 是 `close`：先關看不到的片（同骨架的 `alpha-hidden`），其餘拆骨架、合併不動的骨頭、減少 mesh 頂點，要美術和程式一起看。

## batch-breaks（估算）

需要找得到骨架的圖集：同資料夾、同檔名的 `.atlas`，否則同資料夾裡唯一的 `.atlas`。找不到就不檢查。

依 `slots` 的繪製順序，把當下畫出的附件（alpha 為 0 的也算，因為照樣會畫；專案關掉 alpha 0 繪製的骨架不算，見 `alpha-hidden`）逐一比對：跟前一片的圖集頁或混合模式不同，就多一次 draw call；兩者都變時記成換圖集頁。clipping 附件另外計數：Spine 執行環境在 CPU 上裁三角形，裁完照樣放在同一批，所以預設不打斷合批（被裁的三角形越多、裁切多邊形邊越多，CPU 越重）。引擎改用 stencil 遮罩時，把 `runtime.clippingBreaksBatch` 設成 `true`：clipping 會打斷合批，最少次數再加上每個遮罩 2 次。取初始姿勢和每段動畫每個取樣點裡最多的一個。達 `batchBreaks.list` 時列出，達 `batchBreaks.high` 時標成 `high`。列出動畫、時間、draw call 數、換頁與換混合模式的次數、最常見的切換，以及前幾個切換發生在哪兩個 slot 之間（`numbers.edges`）。drawOrder 時間軸不計算；骨架以外的 UI 也會打斷合批，這裡看不到。

## locale-duplicates

路徑裡的語系資料夾：上一層資料夾名稱含 `lang`、`locale`、`i18n`、`l10n`、`translat` 時，形狀像語系代碼的名稱（2–3 個英文字母，或 `zh-TW`、`pt_BR` 這種寫法）都算；否則名稱必須是已知的語系代碼（ISO 639-1、常見的 ISO 639-2、Windows 三字母代碼，`bg` 除外，因為通常是背景），而且同一層至少還有一個已知語系代碼的資料夾。`ui`、`fx` 這類資料夾不算。把這段換成 `*`當作同一張圖的不同語系版本。同一個 `*` 路徑在 2 個以上的語系裡逐位元組相同，就是重複。每個 `*` 資料夾合成一條 finding：哪些圖、幾份、多出多少檔案大小；每張圖各自列出哪些語系相同、哪些語系是不同的版本（`numbers.files[].locales`、`distinct`），因為一個語系可能某張圖跟別人相同、另一張有自己的版本。影響只算建置包、熱更新、CDN 的容量（`outcome.kind` 是 `storage`）；玩家只下載自己的語系，下載量和記憶體都不變。改法是「沒有該語系的版本就讀預設語系」，要 RD 改載入路徑。多出的檔案大小達 `localeDuplicates.minMb` 才列。一律 `note`。

## 只差語系的 finding

同一條規則的 finding，檔案路徑只差語系資料夾的，合成一條（數字略有不同也合；`atlas-usage` 的頁面用量和透明邊分開）。留下的是優先度最高的那個語系的內容。`template` 是把語系換成 `*` 的路徑，`variants` 列出所有語系，包括內容跟某個語系逐位元組相同、只列一次的骨架。`contents` 列出每一種不同的內容：哪些語系、哪些檔案、它自己的標題和可自動的動作。`apply` 對每個檔案用它自己那份內容的動作。

## soft-downscale

PNG 才檢查（JPEG、WebP 不解碼）。不是圖集頁的圖整張看；圖集頁逐區塊看。面積達 `softDownscale.minPx`、而且 alpha 不為 0 的部分達 `softDownscale.minDrawn` 的才算。

做法：預乘 alpha 後，每 2×2 平均縮成一半，再用雙線性放大回原尺寸，跟原圖比 PSNR（RGB 與 alpha 一起，隔行隔列取樣）。只算原圖或縮放後有畫到的像素；兩邊都全透明的像素一定相同，算進去會把分數拉高。PSNR 達 `softDownscale.minPsnr` dB 的列出名稱、尺寸、PSNR。每個檔案可省的 GPU 上限（符合的面積 × `runtime.bytesPerPixel` × 3/4）達 `softDownscale.minSaveMb` 才列。一律 `note`。PSNR 高的多半是光暈、柔邊、模糊遠景；要不要縮由美術看過決定。

圖集頁的預期不用上限：把符合的區塊縮一半（只有一頁的圖集、而且符合的區塊占已用面積 80% 以上時，整頁都縮一半），用 `atlas-usage` 同一套方法重新排頁面，寫出頁面會變成多大、記憶體少多少；放不進更小的頁就寫「記憶體不會少，只省下載」。Spine 圖集的建議看骨架怎麼用這些圖：只用在 mesh 附件的先不要縮（mesh 沒有 Scale）；region 附件寫要改幾個、Scale 乘 2；整組縮時寫目前的打包縮放（.atlas 的 orig ÷ region 附件尺寸，整份一致才寫）。

Spine 圖集只縮幾個區塊、重新排頁面後頁面沒有變小（可省不到 `softDownscale.minSaveMb`）的不列。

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

`thresholds.json` 的 `runtime` 是換算用的假設，不是門檻：每像素 bytes、音效解碼取樣率、每個樣本 bytes、alpha 0 的附件是否照畫（`zeroAlphaDrawn`）、哪些專案函式會關掉 alpha 0 的繪製（`zeroAlphaSkipCalls`，見 `alpha-hidden`）、Spine clipping 是否打斷合批（`clippingBreaksBatch`）、換算下載時間用的網速（`downloadMbps`、`downloadLabel`）。預設值是網頁（WebGL、Web Audio）。報告裡用到它們的數字都是「按這個假設」。

`totals.gpuMB` 是所有圖片（每個語系都算）的合計；`totals.gpuMBOneLocale` 只算語系資料夾以外的圖，加上圖片記憶體最多的那一個語系。

## apply：自動改

`node cli.js apply <資料夾> --ids <id,...>`（`--findings` 用已跑過的 findings.json）。只做人從報告「可以自動修正的項目」挑出的編號；沒有「全部套用」的選項。只做 `actions` 裡 `auto` 為 true 的改法，結果寫到 `out/<時間>-<名稱>/fixed/`，路徑相同，原始資料夾不動；`applied.json` 記下每個檔案改了哪些地方、略過哪些、為什麼。

- 圖片（`strip-metadata`、`recompress-png`）：同 `fix`，像素逐位元組比對。
- Spine（`spine-attachment-off-while-hidden`、`spine-setup-attachment-off`）：改之前和改之後，每段動畫每 `fillLayers.sampleSec`、以及每個關鍵影格的時間點，比對「alpha 達 `fillLayers.alphaVisible` 的 slot 和附件」是否完全相同；初始姿勢只允許少掉要關的那幾個 slot。有任何不同就不寫出；「看不見卻還在畫」的量（層·秒）沒有變少也不寫出。動畫之間的交叉淡化（mix）、多軌播放沒有模擬，所以換回附件、補 key、初始姿勢這三種改動列為「必看」。

`applied.json` 每筆改動是結構化資料：`kind`（`off`、`restore`、`key-on`、`setup-off`）、`slot`、`anim`、`from`、`to`、`attachment`、`animSec`，以及給人看的 `text`；另外記工具版本、門檻、比對了幾段動畫和幾個時間點。輸出資料夾裡也會重新產生 `report.html`，多一節「自動修改結果」。寫出的 JSON 沿用原檔的縮排。

不能自動的改法（縮圖、合併圖層、重新打包、調整繪製順序、語系 fallback、音效轉檔）只列在 `actions`，由美術或 RD 手動做。

## 不做的規則

- `name-encoding`（slot、附件、圖片名稱的亂碼）：掃過本機 2511 個 Spine 骨架，沒有一個名稱有亂碼。看到的亂碼多半是讀取時用錯編碼，不是檔案本身的問題，所以不做。

## 相同的骨架

內容逐位元組相同的 `.json` 骨架，而且配到的 `.atlas` 也逐位元組相同（或都沒有配到），只檢查第一個，其他的路徑寫在第一個骨架每條 finding 的 `numbers.sameAs`。
