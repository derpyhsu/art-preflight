// Words for the report, kept apart from the numbers. findings.json holds codes (rule, risks,
// actions); this file says what they mean. Nothing here names an engine.
"use strict";

// Per rule, shown once at the top of the rule's section so anyone can learn the mechanism:
//   name     short title
//   res      resource section: spine | atlas | image | audio (image rules on an atlas page move to atlas)
//   how      why it costs something, technically
//   formula  how the number is computed
//   judge    when it is listed, from protocol/thresholds.json (T)
//   caveat   what the number cannot see
//   howTo    the usual way to fix it, when the card says only what this asset needs
//   verify   how to tell it is fixed
// and on each card:
//   fix      the usual fix, starting with where it is made
var RULES = {
  "image-metadata": {
    name: "圖檔夾帶編輯紀錄", res: "image",
    how: "PNG、JPEG、WebP 可以夾帶 XMP、Photoshop 編輯歷史（photoshop:DocumentAncestors 會越存越大）、縮圖、文字區塊。解碼時直接略過，只增加檔案大小：影響下載和載入，不影響記憶體和畫面。",
    formula: function (T) { return "可省 = 可拿掉區塊的 bytes；下載秒數 = bytes × 8 ÷ 網速（" + T.runtime.downloadLabel + "）。色彩描述檔（iCCP）、JPEG 方向（Exif orientation）會保留。"; },
    judge: function (T) { return "可拿掉的達 " + T.imageMetadata.minKb + " KB 列出；占檔案一半以上、而且達 " + T.imageMetadata.highMinKb + " KB 算嚴重。"; },
    fix: "工具可無損處理：用 fix 產生的檔案覆蓋原檔，像素逐位元組相同。以後轉存時把中繼資料設成「無」（PS：轉存為）。"
  },
  "texture-size": {
    name: "圖片尺寸過大", res: "image",
    how: "GPU 用解碼後的像素存貼圖：PNG、JPEG、WebP 上傳後都是 RGBA8，跟檔案大小無關。單邊超過裝置的貼圖上限（MAX_TEXTURE_SIZE，很多手機是 4096）時上傳會失敗，畫面出現黑塊或缺圖。大圖第一次顯示時還要解碼、上傳，可能卡一下。",
    formula: function () { return "GPU 記憶體 = 寬 × 高 × 4 bytes（例：2048 × 2048 = 16 MB，4096 × 4096 = 64 MB；開 mipmap 再 × 4/3）。"; },
    judge: function (T) { return "單邊超過 " + T.textureSize.warnSide + " 列出，超過 " + T.textureSize.maxSide + " 算嚴重（P0）；檔案比沒壓縮的像素還大（每像素超過 4 bytes）也列出。"; },
    fix: "PS 或打包工具：依遊戲裡實際顯示的最大尺寸輸出；太大的切成兩張，或打包時把最大頁面設成 2048。"
  },
  "atlas-mismatch": {
    name: "圖集頁跟 PNG 對不上", res: "atlas",
    how: ".atlas 記錄每張頁面的尺寸和每個區塊的位置，執行時照這些座標到 PNG 裡取圖。PNG 換過、.atlas 沒跟著換（或反過來），座標就指到別的地方：圖顯示錯，落在 PNG 外面的區塊取不到圖。",
    formula: function () { return "比對 .atlas 記錄的頁面寬高和 PNG 實際寬高；落在 PNG 外面的區塊 = 位置加尺寸超出 PNG 寬高的。"; },
    judge: function () { return "寬高不同就列。同資料夾有骨架用這個圖集時是 P0，沒有的話可能是沒在用的舊檔，列 P3。這頁的透明邊、縮半、用量都不檢查（座標不可信）。"; },
    caveat: "等比例縮放過的 PNG 也列：有的執行環境照 PNG 實際尺寸換算座標，會取錯位置。",
    fix: function (f) {
      var n = f.numbers || {};
      if (n.paired) return "Spine 匯出設定：骨架 .json、.atlas、.png 三個整組重新匯出，一起換上。";
      return "同資料夾沒有骨架用這個 .atlas：搜尋它的檔名，程式、場景都沒用到就刪掉" + (n.otherFits ? "（對得上的是另一個圖集）" : "") + "；有用到的話，骨架 .json、.atlas、.png 三個整組重新匯出。";
    }
  },
  "mesh-stripped": {
    name: "mesh 的圖裁過透明邊", res: "spine",
    how: "打包時裁掉透明邊（Strip whitespace），.atlas 會記下原尺寸和偏移量；region 附件照這些還原，畫面不變。mesh 的 UV 是照整張原圖算的：Spine 3.x 的執行程式只把 UV 對到裁過的那一塊、不看偏移量，所以圖會被拉伸、偏移，裁得越多差越多。4.0 起的執行程式會還原。",
    formula: function () { return "差多少 = 被裁掉的寬或高 ÷ 原尺寸，取大的。"; },
    judge: function () { return "骨架 JSON 是 3.x、mesh（含 linked mesh）附件的圖在 .atlas 裡原尺寸比打包尺寸大就列。差 5% 以上是 P1，以下 P2。"; },
    caveat: "從 JSON 的版本推斷執行程式是 3.x；遊戲用的是改過的執行程式就不一定。裁得少（幾像素）時不一定看得出來，要在遊戲裡對照 Spine 編輯器看一眼。",
    fix: "PS：給這幾張圖的左上、右下角各點一個不透明度 1% 的像素，打包時的裁切就碰不到它們（Spine 匯出設定的 Alpha threshold 保持 0），其他圖照樣裁；或整組不勾 Strip whitespace。整組重新匯出。改之前先在遊戲裡對照 Spine 編輯器看一眼。"
  },
  "missing-region": {
    name: "骨架找不到圖", res: "spine",
    how: "載入骨架時，每個 region、mesh 附件都要在圖集裡找到同名的區塊；找不到時執行階段直接報錯，整個骨架讀不出來。",
    formula: function () { return "附件的 path（沒有就用附件名）在 .atlas 的區塊名稱裡找不到的，逐一列出。"; },
    judge: function () { return "找得到骨架的圖集（同資料夾同檔名，或同資料夾唯一的 .atlas）才檢查；用猜的圖集、而且一半以上都找不到時，當成配錯圖集，不列。一律 P0。"; },
    caveat: "Spine 4.1 的序列（sequence）附件每幀一張圖，沒有檢查。程式在執行時換圖集的情況，檔案裡看不到。",
    fix: "Spine 編輯器：確認這些附件的圖還在圖片資料夾裡，骨架和圖集整組重新匯出；用不到的附件從 skin 刪掉。"
  },
  "atlas-usage": {
    name: "圖集空間浪費", res: "atlas",
    how: "圖集頁整張放進 GPU，記憶體只看頁面寬高，不看放了多少圖；空白和透明邊一樣占。region 附件的四邊形包含透明邊時，透明的部分也要畫（填色）。",
    formula: function () { return "頁面記憶體 = 頁寬 × 頁高 × 4 bytes；用量 = Σ 區塊寬 × 高 ÷ 頁面面積；可省 =（原頁面 − 新頁面）× 4 bytes，頁面真的縮一級或少一頁才省得到。"; },
    judge: function (T) { return "用量低於 " + Math.round(T.atlasUsage.minUsed * 100) + "%、而且排得進更小的頁面（省 " + T.atlasUsage.minSaveMb + " MB 以上）才列；透明邊占區塊 " + Math.round(T.atlasUsage.trimShare * 100) + "% 以上的區塊，整頁合計可省 " + T.atlasUsage.trimMinMb + " MB 以上才列。框起來的是列出的區塊。"; },
    // Pictures a 3.x mesh uses keep their edges (mesh-stripped).
    fix: function (f) {
      var m = (f.numbers || {}).meshRegions || [];
      return "Spine 匯出設定或 TexturePacker：勾選裁切透明邊（Strip whitespace X/Y、Trim），把最大頁面調成剛好放得下，重新匯出。被幾個圖集共用的頁面要一起重新匯出。" +
        (m.length ? "但 " + m.slice(0, 4).join("、") + (m.length > 4 ? " 等 " + m.length + " 張" : "") + " 用在 mesh 附件，不能被裁（Spine 3.x 的執行程式畫 mesh 不會照裁掉的透明邊還原，會拉伸、偏移）：先在 PS 給這幾張圖的左上、右下角各點一個不透明度 1% 的像素，裁切就碰不到它們，其他圖照樣裁（打包設定的 Alpha threshold 保持 0）；預期是照這個做法算的。不想動圖的話整組不勾裁切、只調最大頁面，透明邊就省不到。" : "");
    }
  },
  "soft-downscale": {
    name: "可以用一半尺寸的圖", res: "image",
    how: "光暈、柔邊、模糊遠景這類沒有細節的內容，高解析度沒有多帶資訊。用一半尺寸的貼圖，讓 GPU 雙線性放大，看起來幾乎一樣，記憶體只剩 1/4。",
    formula: function () { return "縮成一半再放大，跟原圖比 PSNR = 10 × log10(255² ÷ 均方誤差)，只算有畫到的像素；可省 = 寬 × 高 × 4 bytes × 3/4。"; },
    judge: function (T) { return "PSNR 達 " + T.softDownscale.minPsnr + " dB（約等於平均誤差 2.5/255）、而且可省 " + T.softDownscale.minSaveMb + " MB 以上才列。框起來的是可以縮的區塊。"; },
    caveat: "PSNR 是在原尺寸比；Spine 裡被放大很多倍顯示的圖，差異也會跟著放大，要看過畫面。",
    // By case: a loose image; most of an atlas page (the whole atlas at half); a few regions.
    fix: function (f) {
      var n = f.numbers || {}, w = f.where || {}, list = n.regions || [];
      if (!w.regions) return "PS：輸出一半尺寸，遊戲裡的節點改用原本的尺寸顯示（放大兩倍）。有文字、硬邊的不要縮；九宮格的面板圖縮了要重設邊框寬度。";
      var names = list.slice(0, 4).map(function (r) { return r.name; }).join("、") + (list.length > 4 ? " 等" : "");
      // The pack scale applies to every page of the atlas: only a one-page atlas is halved whole.
      var most = !!n.whole;
      if (w.atlasFormat === "spine") {
        if (most) return "Spine 匯出設定：Texture Packer 設定的 Scale " + (n.packScale ? "從約 " + n.packScale + " 改成約 " + Math.round(n.packScale * 50) / 100 : "減半") + "，整組一起縮，附件尺寸不用改。";
        var uses = n.uses || {};
        var meshOnly = list.filter(function (r) { var u = uses[r.name]; return u && !u.region && u.mesh; }).map(function (r) { return r.name; });
        var regs = list.filter(function (r) { return meshOnly.indexOf(r.name) < 0; });
        if (!regs.length) return "這些圖（" + meshOnly.join("、") + "）只用在 mesh 附件，mesh 沒有 Scale：先不要縮，換成半尺寸圖後網格怎麼變，要在 Spine 裡試過再決定。";
        var count = regs.reduce(function (s, r) { return s + ((uses[r.name] || {}).region || 0); }, 0);
        return "PS：只把 " + regs.slice(0, 4).map(function (r) { return r.name; }).join("、") + (regs.length > 4 ? " 等" : "") + " 縮成一半，換回 Spine 的圖片資料夾。Spine 編輯器：用到" + (regs.length === 1 ? "這張圖" : "這些圖") + "的每個 region 附件" + (count ? "（共 " + count + " 個）" : "") + "，Scale 乘 2（原本 1 就改成 2），畫面上大小不變。" +
          (meshOnly.length ? meshOnly.join("、") + " 只用在 mesh 附件，先不要縮。" : "") + "同圖集的其他圖不動。";
      }
      if (most) return "打包工具：這組圖集的縮放減半，整組一起縮；遊戲裡用原本的尺寸顯示。";
      return "PS：只把 " + names + " 縮成一半再重新打包；遊戲裡用原本的尺寸顯示。同圖集的其他圖不動。";
    }
  },
  "locale-duplicates": {
    name: "各語系重複的圖", res: "image",
    how: "內容逐位元組相同的檔案放在不同語系路徑，就是不同檔案、不同網址：建置輸出、CDN、熱更新清單都各存一份。玩家只下載自己的語系，下載量和記憶體不變。",
    formula: function () { return "多出的大小 =（份數 − 1）× 檔案大小。"; },
    judge: function (T) { return "多出 " + T.localeDuplicates.minMb + " MB 以上才列。"; },
    fix: "程式：沒有該語系的版本時讀預設語系，再刪掉複製的檔案（要改載入路徑）。先確認是真的各語系共用，不是還沒換成各語系版本。"
  },
  "fill-layers": {
    name: "同時疊太多層", res: "spine",
    lead: "同一刻疊越多張全螢幕大小的圖，手機越容易卡。每張卡最上面寫最重的一刻疊了幾張，照建議改完剩幾張。",
    how: "2D 引擎關掉深度測試，所有圖用 alpha blending 由後往前畫，被蓋住的也照畫。附件的四邊形（或 mesh 三角形）蓋到的每個像素都要跑一次 fragment shader、取貼圖、做混合，跟 alpha 多少無關。「1 層」是一整個畫面的像素量。",
    formula: function (T) { return "層數 = Σ 每片在畫面上的面積（每片最多算 1 個畫面）÷（設計寬 × 設計高）。面積 = 附件寬 × 高 × 附件縮放 × |骨骼矩陣行列式|；放大倍率 = √（畫面上的面積 ÷ 貼圖像素）。只算 alpha 達 " + T.fillLayers.alphaVisible + " 的（看得到的）；看不到卻還在畫的算在「用透明度藏圖」，同一時刻實際在畫的是兩者相加。每 " + T.fillLayers.sampleSec + " 秒取樣一次。"; },
    judge: function (T) { return "同一時刻達 " + T.fillLayers.list + " 層列出。持續 " + T.priority.p0MinSec + " 秒以上：達 " + T.fillLayers.high + " 層是 P0，達 " + T.fillLayers.list + " 層是 P1；更短的是 P2。"; },
    caveat: "上限估算：骨架在畫面上的位置、節點縮放、程式在執行時改的透明度都看不到，畫面外的部分也算進去。",
    howTo: "Spine 編輯器：減少同時出現的片數；多片很淡的改成少片、較不透明的；降低放大倍率（縮小骨骼或附件的 Scale）；不需要的時段關掉附件（ANIMATE 模式，Tree 裡點掉附件的 visibility dot 再 key）。縮小貼圖解析度不會減少層數。比畫面大的片，每片最多算 1 層，縮到比畫面小也只少一點，關掉才少 1 層。",
    fix: function (f) {
      var n = f.numbers || {};
      if (n.bigCount) return "Spine 編輯器（ANIMATE 模式）：在上面列的幀段，到 Tree 點掉這些 slot 附件的 visibility dot 再 key，每片少 1 層" + (n.afterBig != null && n.afterBig >= (n.high || 3) ? "；關完還超過 " + (n.high || 3) + " 層，再照節首的做法減片數或縮小" : "") + "。";
      var top = (n.byImage || []).filter(function (e) { return !(e.texW && e.texW * e.texH <= 256); })[0];
      if (top && top.pieces >= 4) return "Spine 編輯器：減少 " + top.image + " 同時出現的片數（這一刻 " + top.pieces + " 片，共約 " + top.layers + " 層），或改成少片、較不透明的；其他做法見節首。";
      return "Spine 編輯器：照節首的做法減片數、縮小放大倍率，或在不需要的時段關掉附件。";
    }
  },
  "alpha-hidden": {
    name: "用透明度藏圖", res: "spine",
    // R: the document's runtime (zeroAlphaSkipped when the project leaves alpha 0 out).
    lead: function (T, R) {
      return R && R.zeroAlphaSkipped ? "這個專案已經不畫 alpha 剛好 0 的圖；alpha 只降到接近 0（例如 0.004）的，玩家看不到，手機還是照畫，跟看得到的一樣費力。把附件關掉才不畫，畫面幾乎一樣。每張卡最上面寫那一刻疊了幾張、其中幾張看不到。"
        : "alpha 0 的圖玩家看不到，手機還是照畫，跟看得到的一樣費力；把附件關掉才不畫，畫面幾乎一樣。每張卡最上面寫那一刻疊了幾張、其中幾張看不到。";
    },
    how: "slot 的 alpha 只改頂點顏色。附件還掛著，就照樣送進 draw call，GPU 整片光柵化、混合，看不到也要付填色成本，還可能打斷合批。用附件 key 把附件關掉才真的不畫。",
    formula: function (T) { return "浪費的層數 = 同一段動畫、同一時刻，alpha 低於 " + T.alphaHidden.maxAlpha + " 但附件還掛著的面積（每片最多 1 個畫面）÷ 畫面面積。"; },
    judge: function (T) { return "alpha 低於 " + T.alphaHidden.maxAlpha + " 的時間合計達 " + T.alphaHidden.minSec + " 秒、面積達 " + T.alphaHidden.minPx + " 像素才列。同一時刻（只算列出的那幾處）持續 " + T.priority.p0MinSec + " 秒以上：達 " + T.fillLayers.high + " 層是 P0，達 " + T.fillLayers.list + " 層是 P1；其餘 P2，跟「同時疊太多層」同一套門檻。自動修正只改 alpha 低於 " + T.fillLayers.alphaVisible + "、而且不是曲線淡出的區間，其餘要手改。"; },
    caveat: function (T, R) {
      var z = R && R.zeroAlphaSkipped;
      return z ? "專案呼叫了 " + z.call + "()（" + z.file + "）：網頁版不畫 alpha 剛好 0 的附件，這些不算；alpha 大於 0 的照畫、照算。設成動畫快取模式的骨架不受影響，照舊連 alpha 0 一起算" + (z.cachedSkeletons ? "（這次 " + z.cachedSkeletons + " 個）" : "") + "。程式在執行時改快取模式看不到。"
        : "按假設：引擎會畫 alpha 0 的附件（網頁版會；有些原生 runtime 會跳過剛好是 0 的）。alpha 介於 0.01 和 0.05 的一定會畫。";
    },
    howTo: "Spine 編輯器（ANIMATE 模式）：保留淡出的 alpha key；在 alpha 到 0 的那一格，到 Tree 點掉這個 slot 附件的 visibility dot，再按 slot 旁的 key 鈕（開了 Auto Key 就不用按）；要再出現時，在淡入前一格把 dot 點回來再 key。卡上清單的「第 X 幀關、第 Y 幀開」就是這兩格。標「曲線，約略」的：關的那格可以往後、不能往前，開的那格可以往前、不能往後，畫面都不會變。「多段動畫整段都看不到」的 slot：SETUP 模式點掉它附件的 visibility dot，只在清單寫的那幾段動畫第 0 幀 key 開，不用每段各關一次。清單裡「第 0 幀關」的：從前一段動畫交叉淡化（mix）過來時這張圖會直接不見、不是淡出，用遊戲的 mix 時間在 Preview 播一次。只是淡出淡入經過 0 的不用改：要省得先把那段 alpha 改成 0 再關，會改變觀感。",
    verify: "重新匯出後重跑健檢，這張卡消失就算改好。",
    fix: function (f) {
      var n = f.numbers || {};
      if (n.count && n.noFixCount === n.count) {
        var faint = (n.slots || []).some(function (s) { return s.kind === "faint"; }), dip = (n.slots || []).some(function (s) { return s.kind === "dip"; });
        return (faint ? "沒有可以直接關的：這些圖 alpha 停在很低、但不是 0（還看得到一點）" + (dip ? "，其餘只是淡出淡入經過 0" : "") : "不用改：都只是淡出淡入經過 0") + "。要省得先把那段 alpha 改成 0 再關，會改變觀感，由美術決定。";
      }
      return routeLine(f) + "做法見節首，每一處在下面的清單。";
    }
  },
  "setup-pose-hidden": {
    name: "初始姿勢露出不該看到的圖", res: "spine",
    how: "骨架建立後、第一次套上動畫前，顯示的是初始姿勢（Setup）。那一幀如果被畫出來，初始姿勢開著的附件會閃一下。程式在同一幀設好動畫再畫就不會閃；延後一幀才設動畫，或 setToSetupPose 之後才換，就會閃。",
    formula: function () { return "可能閃出的面積 = Σ 初始姿勢開著、但每段動畫第 0 秒都看不到的附件面積。"; },
    judge: function (T) { return "合計達 " + T.setupPoseHidden.minPx + " 像素列出，達 1 個畫面算嚴重。最高 P2：會不會閃要看程式怎麼顯示骨架。"; },
    verify: "重新匯出後重跑健檢，這張卡消失就算改好。",
    fix: function (f) {
      var n = f.numbers || {};
      var slots = (n.slots || []).map(function (s) { return s.slot; });
      var anims = [];
      (n.slots || []).forEach(function (s) { (s.alphaAnims || []).forEach(function (a) { if (anims.indexOf(a) < 0) anims.push(a); }); });
      return routeLine(f) + (routeLine(f) ? "原檔的改法：" : "") + "Spine 編輯器（SETUP 模式）：在 Tree 點掉 " + slots.slice(0, 6).join("、") + (slots.length > 6 ? " 等" : "") + " 附件的 visibility dot。" +
        (anims.length ? "這幾段動畫靠 alpha 讓它出現，要先在第 0 幀 key 附件，不然之後不會出現：" + anims.slice(0, 6).join("、") + (anims.length > 6 ? " 等 " + anims.length + " 段" : "") + "。" : "");
    }
  },
  "batch-breaks": {
    name: "draw call 太多", res: "spine",
    how: "一次 draw call 只能用一組狀態（貼圖、混合模式、shader）。依繪製順序，相鄰兩片換了圖集頁或混合模式，就要送出前一批、開新的一批。成本在 CPU（組頂點、WebGL 呼叫），不在 GPU 填色。",
    formula: function () { return "draw call = 依繪製順序，「圖集頁＋混合模式」連續相同的段數；最少 = 用到幾種組合（假設順序可以任意重排）。"; },
    judge: function (T) { return "達 " + T.batchBreaks.list + " 次列出，達 " + T.batchBreaks.high + " 次算嚴重（最高 P1）。"; },
    caveat: "只看骨架內部：骨架前後的 UI、drawOrder 時間軸、引擎的合批設定都會改變實際次數。Spine 裁切（clipping）在 CPU 上裁，預設不算斷批。",
    // Only the fix for the switches this skeleton has.
    fix: function (f) {
      var n = f.numbers || {}, out = [];
      if (n.blendSwitches) out.push("在 Tree 的 Draw Order 裡把加色（Additive）的 slot 拖到一起（加色之間互換順序畫面不變）；動畫裡有 Draw Order key 的，每個 key 也照樣排");
      if (n.pageSwitches) out.push("同時出現的圖打包在同一頁（Spine 匯出設定：最大頁面加大但不超過 2048，或把這組圖放在同一個資料夾打包）");
      return "Spine 編輯器：" + (out.length ? out.join("；") : "同一圖集頁、同一混合模式的 slot 排在一起") + "。";
    }
  },
  "heavy-skeleton": {
    name: "骨架太重（CPU）", res: "spine",
    how: "畫面上每個骨架，CPU 每一幀都要做三件事：把動畫套到 slot 和骨頭上、更新全部骨頭的位置、把畫出的每一片算成頂點再送去畫。骨頭越多、同時畫的片越多、mesh 頂點越多（加了權重的頂點每多一根骨頭就多算一次），每幀就越重；看不到的片照樣要算。跟 GPU 填色無關，片很小也一樣。",
    formula: function () { return "片數 = 同一刻畫出的附件數（看不到的也算）；頂點 = region 每片 4 個、mesh 每個頂點乘上它跟著的骨頭數；骨頭 = 骨架全部的骨頭（每幀都更新）。取初始姿勢和每段動畫每個取樣點裡最多的一刻。"; },
    judge: function (T) { var H = T.heavySkeleton; return "片數達 " + H.list.pieces + "、骨頭達 " + H.list.bones + " 或頂點達 " + H.list.links + " 任一項就列出；片數達 " + H.high.pieces + "、骨頭達 " + H.high.bones + " 或頂點達 " + H.high.links + " 算嚴重（最高 P1，跟 draw call 一樣是 CPU）。"; },
    caveat: "這是一個骨架的量。同時放好幾個（例如滾輪上的每個符號）要乘上個數，這裡看不出來。只寫數量，不換算成時間。每個 prefab、場景都設成動畫快取模式的骨架播的是事先算好的幀，每幀不用算，不列出。",
    howTo: "先關看不到的片：同一個骨架的「用透明度藏圖」卡就是那些片，照它的清單 key 掉，畫面不變。其餘的由美術和程式一起看：不同時出現的段落（例如大獎的進場、循環、離場）拆成不同骨架，用到才播；只為了擺位置、整段不動的骨頭合併成一根；mesh 減少頂點、少用權重，能用 region 的就不用 mesh；大量重複的小粒子改用引擎的粒子系統。",
    verify: "重新匯出後重跑健檢，這張卡的片數、骨頭、頂點降到門檻以下就消失。",
    fix: function (f) {
      var n = f.numbers || {}, out = [];
      if (n.invisible) out.push("先把同一刻看不到的 " + n.invisible + " 片關掉（見同一個骨架的「用透明度藏圖」卡）");
      if ((n.over || []).indexOf("骨頭") >= 0) out.push("骨頭 " + n.bones + " 根：合併整段不動的骨頭，或把不同時出現的段落拆成不同骨架");
      if ((n.over || []).indexOf("片數") >= 0) out.push("同一刻 " + n.pieces + " 片：不同時出現的段落拆開，重複的小粒子改用引擎粒子");
      if ((n.over || []).indexOf("頂點") >= 0) out.push("頂點 " + n.maxLinks + " 個：mesh 減少頂點、少用權重");
      return out.join("；") + "。拆骨架要程式配合播放。";
    }
  },
  "static-slots": {
    name: "整段不動的圖層", res: "spine",
    how: "不動的 slot 每幀仍要算骨骼與頂點、送頂點、填色。多片不動又互相重疊的圖合成一張，重疊的部分只畫一次，也少算幾個 slot。",
    formula: function () { return "可省的填色 = Σ 各片面積 − 聯集面積（只有重疊的部分）；可省的 CPU ≈ 少掉的 slot 數。"; },
    judge: function (T) { return "看整個骨架：slot 在每段動畫裡都不動，而且每段動畫的狀態都一樣（附件、顏色、位置；從沒被 key，或每段都從 0 秒 key 成同一個值），繪製順序 key 不會移動它，只有一個 skin 給它圖。這種 slot 依繪製順序相鄰、混合模式相同的分成一組；中間夾著會畫出來的別的 slot，或任何一段動畫的繪製順序會把別的 slot 插進來，就分開。兩個以上才成一組，合計達 " + T.staticSlots.minCount + " 個、" + T.staticSlots.minPx + " 像素才列。一律 P3。"; },
    caveat: "互不重疊的片合成一張幾乎不省填色，合成圖的外接矩形還可能比各片加起來大。只在部分動畫被 key 的 slot 不列：它在沒 key 的動畫裡顯示什麼，要看之前播了哪段。",
    // The slots to look up come from the action, so the search names exactly what would be merged.
    fix: function (f) {
      var a = (f.actions || []).filter(function (x) { return x.action === "merge-static-layers"; })[0];
      var slots = ((a && a.params) || {}).slots || [];
      return "PS：只合併所有動畫都不動、混合模式相同、彼此重疊的層，在別的動畫會動的不要合；有橫版、直版兩份骨架的要各合一次。" +
        (slots.length ? "程式與場景：合併前搜尋 " + slots.slice(0, 6).join("、") + (slots.length > 6 ? " 等 " + slots.length + " 個 slot 名" : "") + "，有用到的不能合。" : "");
    }
  },
  "audio-size": {
    name: "音效記憶體", res: "audio",
    how: "Web Audio 的 decodeAudioData 在載入時把整段解碼成 32-bit 浮點，重取樣到 AudioContext 的取樣率；解碼後的資料一直留在記憶體，到釋放為止。跟檔案格式、位元率、檔案大小無關。",
    formula: function (T) { return "解碼後大小 = 秒數 × " + T.runtime.audioDecodeRate + " Hz × 聲道數 × " + T.runtime.audioBytesPerSample + " bytes（例：60 秒立體聲約 22 MB）。"; },
    judge: function (T) { return "長度達 " + T.audio.longSec + " 秒或解碼後達 " + T.audio.highMb + " MB 列出；立體聲但左右聲道一模一樣的（MP3 讀每個 frame 的編碼資訊、WAV 逐樣本比對，不用解碼），全部合成一條。只差一點的（例如有一點左右移動）不算一樣，不會列出。"; },
    caveat: "取樣率是裝置決定的（常見 44.1 或 48 kHz，差約 9%）；用 <audio> 邊播邊解碼的不照這個算。",
    // Per card: the same-channels list, or one long or big file.
    fix: function (f) {
      if ((f.numbers || {}).sameChannels) return "音效軟體（Audition、Audacity）：轉成單聲道（Mono），用同樣的格式和檔名輸出。這些檔案左右聲道一模一樣，聽起來不會變。";
      return "程式：這個音效改用 <audio> 播放（引擎的音效載入模式選 DOM Audio 一類），邊播邊解碼，記憶體只留正在播的一小段，不再載入時整段解碼。開始播放可能慢一點，也不適合很多條同時播，適合一次只放一條的長音樂。iPhone 上 <audio> 的音量不能用程式調：遊戲有調這條的音量（音量滑桿、淡入淡出、大獎時壓低音樂）的，先確認。音效軟體：會循環播放的，也可以縮成能無縫循環的一段。降低取樣率只省下載，不省記憶體。";
    }
  }
};

// Risk codes that change how the fix is made, as one short note on the card. Other codes stay in
// findings.json for agents.
var RISKS = {
  "changes-mix": "改成附件 key 後，跟下一段動畫交叉淡化（mix）時，這張圖會直接消失，不是淡出。",
  "changes-draw-order": "調整順序會改變誰疊在誰上面，一般和加色交錯的地方要看過畫面。",
  "visual-softer": "縮小會讓邊緣變軟；有文字、硬邊的不要縮。",
  "stereo-image": "左右聲道不同（有聲音移動）的，轉單聲道會失去空間感，只轉左右一樣的。",
  "changes-image-size": "圖片尺寸變了，用到它的地方顯示大小要確認。",
  "removes-slot": "合併會刪掉 slot，之後就不能單獨調整那幾層。"
};

// Action codes: what a fix does.
var ACTIONS = {
  "strip-metadata": "拿掉編輯紀錄（無損）",
  "recompress-png": "PNG 重新壓縮（無損）",
  "spine-attachment-off-while-hidden": "在 alpha 到 0 的地方加附件 key 關掉",
  "spine-setup-attachment-off": "關掉初始姿勢的附件，必要時補附件 key",
  "reduce-overdraw": "減少同時疊的層",
  "merge-static-layers": "合併靜態層",
  "regroup-draw-order": "調整繪製順序",
  "lighten-skeleton": "減少骨頭、同時畫的片數和頂點",
  "half-res-export": "用一半尺寸輸出",
  "repack-atlas": "重新打包圖集",
  "reexport-atlas": "骨架、PNG 和 .atlas 整組重新匯出",
  "unstrip-mesh-images": "mesh 用的圖不裁透明邊、重新匯出",
  "trim-transparent": "裁掉透明邊重新打包",
  "locale-fallback": "語系改讀預設版本",
  "mono-audio": "左右聲道相同的音效轉單聲道",
  "stream-bgm": "長音效改用 <audio> 邊播邊解碼",
  "resize-image": "縮小或切開圖片"
};

// Where an automatable Spine fix is made (protocol/rules.md, "Where to fix"), first on the card.
function routeLine(f) {
  var r = (f.numbers || {}).route;
  if (!r) return "";
  var ids = (r.ids || [f.id]).join(",");
  var names = (r.why || []).map(function (k) { return "「" + ((RULES[k] || {}).name || k) + "」"; });
  if (r.kind === "source") return "改在哪：Spine 編輯器（原檔）。" + (names.length ? "這個骨架另有" + names.join("、") + "要在原檔改或重新匯出" : "有曲線淡出要手改") + "，這幾處跟著一起改、只重新匯出一次；自動修正（編號 " + ids + "）可以先 apply 看效果。";
  if (r.kind === "apply-rerun") return "改在哪：自動修正（編號 " + ids + "；原檔要設約 " + r.autoCount + " 個 key，手改不實際）。請 RD 每次從 .spine 重新匯出後重跑這條，不然會變回去" + (names.length || r.curved ? "；其他要手改的在原檔改" : "") + "。";
  return "改在哪：自動修正（編號 " + ids + "）先改匯出的 JSON；apply 會在修正版旁存一份補改清單（同檔名 .changes.txt），下次開原檔照它補改，不然重新匯出會變回去。";
}

module.exports = { RULES: RULES, RISKS: RISKS, ACTIONS: ACTIONS };
