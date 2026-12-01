// Words for the report, kept apart from the numbers. findings.json holds codes (rule, risks,
// actions); this file says what they mean, for each reader. Engine adapters may add notes to a
// risk code (lib/engines/*.js riskNotes); nothing here names an engine.
"use strict";

// Per rule:
//   name    short title
//   why     why it costs something, in plain words
//   player  what a player notices when it is bad
//   art     what an artist does (Spine, Photoshop, packer)
//   rd      what a developer checks or does
var RULES = {
  "image-metadata": {
    name: "圖檔夾帶編輯紀錄",
    why: "Photoshop 等軟體會把編輯歷史、縮圖、說明文字存進圖檔。畫面用不到，但玩家每次都要下載。",
    player: "第一次進遊戲載入比較久。",
    art: "直接用 fixed/ 裡的檔案覆蓋原檔，畫面一個像素都不會變。以後轉存時把「中繼資料」設成「無」（PS：轉存 > 轉存為，或儲存為網頁用）。",
    rd: "收件時用 fixed/ 覆蓋即可，檔名和路徑不變。"
  },
  "texture-size": {
    name: "圖片尺寸過大",
    why: "圖片在手機上是以「寬 × 高 × 4 bytes」放進顯示記憶體，跟檔案大小無關。單邊超過 4096 時，很多手機根本放不進去。",
    player: "單邊超過 4096：部分手機出現黑塊或缺圖。記憶體吃太多：低階手機切到背景再回來會重載，甚至閃退。",
    art: "依遊戲裡實際顯示的最大尺寸輸出；太大的切成兩張，或打包時把最大頁面設成 2048。",
    rd: "換圖後確認用到這張圖的節點尺寸、九宮格邊界沒有跑掉。"
  },
  "atlas-usage": {
    name: "圖集空間浪費",
    why: "圖集是整頁放進記憶體的，空白和透明邊也一樣占位置。",
    player: "記憶體多吃，低階手機比較容易閃退；下載也比較大。",
    art: "打包時勾選裁切透明邊（Spine：Strip whitespace X/Y；TexturePacker：Trim），把最大頁面調成剛好放得下的尺寸，重新匯出。同一頁被幾個圖集共用時要一起重新匯出。",
    rd: "重新匯出後頁面檔名或頁數可能改變，確認載入沒有用到舊的頁名。"
  },
  "soft-downscale": {
    name: "可以用一半尺寸的圖",
    why: "光暈、柔邊、模糊遠景本來就沒有細節，用一半尺寸放大顯示，看起來幾乎一樣，記憶體只要四分之一。",
    player: "記憶體和下載變小；畫面幾乎看不出差別，FPS 不受影響。",
    art: "Spine：這組圖打包時把縮放設成 0.5（附件尺寸不用改），或在 PS 縮 50% 後把附件 Scale 設成 2。散圖：輸出一半尺寸。改之前疊在原圖上比對，有文字、硬邊、九宮格的不要縮。",
    rd: "散圖縮小後，節點要改成指定尺寸顯示（不要用 scale 放大，子節點會跟著變大）；九宮格要重設邊界。"
  },
  "locale-duplicates": {
    name: "各語系重複的圖",
    why: "好幾個語系資料夾放了一模一樣的檔案，通常是沒有翻譯的語系直接複製了另一個語系。",
    player: "安裝包、熱更新變大，下載變久。玩家一次只載一個語系，遊戲中的記憶體不受影響。",
    art: "確認這些圖上沒有該語系自己的文字。",
    rd: "改成「沒有該語系的版本就讀預設語系」，再刪掉複製的檔案。這要改載入路徑。"
  },
  "fill-layers": {
    name: "同時疊太多層",
    why: "每一片圖不管透明不透明，整個矩形都要畫。「1 層」是一張蓋滿整個畫面的圖；疊越多層，手機每幀要畫的像素越多。",
    player: "大獎、特效出現時掉幀、手機發燙。低階手機最明顯。",
    art: "大片光暈縮小範圍或減少同時出現的片數；透明區很大的圖改用網格（mesh）貼著形狀裁掉透明部分；不需要的時段把附件關掉。縮小圖片解析度不會減少這個數字。",
    rd: "確認這段動畫實際在哪個畫面播、同時還有哪些骨架；改完用 slot-page-perf 量 FPS。"
  },
  "alpha-hidden": {
    name: "用透明度藏圖",
    why: "把 alpha 調到 0 只是看不到，附件還掛著，手機照樣整片畫。用附件 key 把它關掉才不會畫。",
    player: "看不到的東西還在吃效能，特效時掉幀。",
    art: "保留淡出的 alpha key，在 alpha 到 0 的那一格加一個附件（Attachment）key 設成「無」；要再出現時，在淡入前一格把附件打開。可以請 RD 用工具自動產生這個版本（apply），改完在 Spine 裡播一次確認。",
    rd: "確認程式沒有直接控制這個 slot 的顯示或透明度。"
  },
  "setup-pose-hidden": {
    name: "初始姿勢露出不該看到的圖",
    why: "骨架剛顯示、還沒套上動畫的那一幀會用初始姿勢（Setup）畫。這些 slot 在初始姿勢是打開的，但每段動畫一開始都看不到。",
    player: "骨架出現的瞬間可能閃一下整片圖。",
    art: "在 Setup 模式把這些 slot 的附件（Attachment）關掉。若動畫是用 alpha 讓它出現（不是附件 key），要先在那幾段動畫第 0 秒補一個附件 key，否則之後永遠不會出現。可以請 RD 用工具自動產生這個版本（apply）。",
    rd: "確認有沒有「不播動畫就顯示骨架」的情境，以及程式有沒有直接打開這些 slot。"
  },
  "batch-breaks": {
    name: "繪製次數太多",
    why: "手機一次可以畫完同一張圖集頁、同一種混合模式的連續圖片。每換一次頁或混合模式（Blend，例如 Normal→Additive），就要多送一次繪製。",
    player: "同時有很多特效時 CPU 變重，可能掉幀。",
    art: "把加色（Additive）的光暈 slot 集中排在一起（加色之間互換順序畫面不變）；同時出現的圖打包在同一頁。調整前後順序會改變誰疊在誰上面，改完要看畫面。",
    rd: "實際繪製次數還要看引擎的合批設定，改完用 slot-page-perf 確認。"
  },
  "static-slots": {
    name: "整段不動的圖層",
    why: "有些 slot 在整段動畫裡位置、透明度、附件都不變。它們疊在一起時，重疊的部分每幀都要重畫，骨架也要每幀算它們。",
    player: "效果比較小：稍微減少填充與 CPU。",
    art: "只合併「所有動畫都不動、混合模式相同、彼此重疊」的層，在 PS 合成一張圖；標示「在別的動畫會動」的不要合。也可以把整片靜態背景移出 Spine，改成一般圖片。",
    rd: "合併會刪掉 slot，確認程式沒有用這些 slot 名稱。"
  },
  "audio-size": {
    name: "音效記憶體",
    why: "網頁播放音效時，整段會先解開成未壓縮的聲音放在記憶體，跟檔案大小無關。長度、聲道數決定大小。",
    player: "記憶體吃太多：iPhone 等低階手機可能重載頁面或閃退。",
    art: "短音效左右聲道一樣的轉成單聲道（Audition／Audacity：轉成 Mono），檔名不變。長的背景音樂縮短成可以無縫循環的一段。降低取樣率只省下載，不省記憶體。",
    rd: "背景音樂評估改用串流播放（不整段解開），要注意 iOS 自動播放限制與循環接縫。"
  }
};

// Risk codes on a finding: what could go wrong if someone changes it.
var RISKS = {
  "code-may-control": { art: "程式可能直接控制這些 slot（顯示、透明度、換圖），改之前問 RD。", rd: "確認程式有沒有用名稱找這些 slot 或骨骼、在執行時改它們的顯示或透明度。" },
  "alpha-shown-later": { art: "有些動畫是用 alpha 讓它出現的；只關掉初始姿勢的附件會讓它永遠不出現，要先在那些動畫補附件 key（apply 會一起做）。", rd: "" },
  "assumes-zero-alpha-drawn": { art: "", rd: "按假設：引擎會畫 alpha 0 的附件（大多數網頁版會畫；有些原生版會跳過剛好 0 的）。依發佈平台確認。" },
  "changes-mix": { art: "改成附件 key 後，跟下一段動畫交叉淡化時，這張圖會直接消失而不是淡出。", rd: "確認這段動畫和其他動畫之間有沒有設交叉淡化（mix）時間。" },
  "removes-slot": { art: "合併會刪掉 slot，之後就不能再單獨調整那幾層。", rd: "確認程式沒有用這些 slot 名稱。" },
  "loses-separate-layers": { art: "有橫版、直版兩份骨架的，要各合一次。", rd: "" },
  "changes-draw-order": { art: "改前後順序會改變誰疊在誰上面，一般圖層和加色圖層交錯的地方畫面會變，要看過。", rd: "" },
  "moves-path": { art: "", rd: "搬檔或刪檔會改變載入路徑，確認載入流程和引用。" },
  "changes-image-size": { art: "圖片尺寸變了，要確認顯示的大小沒跑掉。", rd: "用到這張圖的節點可能跟著圖的原始尺寸變大小，確認尺寸設定。" },
  "visual-softer": { art: "縮小會讓邊緣變軟；有文字、硬邊、九宮格的不要縮。", rd: "" },
  "stereo-image": { art: "左右聲道不同（有聲音移動）的，轉單聲道會失去空間感，只轉左右一樣的。", rd: "" }
};

// Action codes: what a fix does, and whether apply can do it.
var ACTIONS = {
  "strip-metadata": "拿掉編輯紀錄（無損，可自動）",
  "recompress-png": "PNG 重新壓縮（無損，可自動）",
  "spine-attachment-off-while-hidden": "在 alpha 到 0 的地方加附件關閉 key（可自動，要看過畫面）",
  "spine-setup-attachment-off": "關掉初始姿勢的附件，必要時補附件 key（可自動，要看過畫面）",
  "reduce-overdraw": "減少同時疊的層（美術手動）",
  "merge-static-layers": "合併靜態層（美術手動，先問 RD）",
  "regroup-draw-order": "調整繪製順序（美術手動，要看畫面）",
  "half-res-export": "用一半尺寸輸出（美術手動，要比對畫面）",
  "repack-atlas": "重新打包圖集（美術手動）",
  "trim-transparent": "裁掉透明邊重新打包（美術手動）",
  "locale-fallback": "語系改讀預設版本（RD）",
  "mono-audio": "短音效轉單聲道（音效手動）",
  "stream-bgm": "背景音樂改串流（RD）",
  "resize-image": "縮小或切開圖片（美術手動）"
};

// What QA checks after the change, per rule. The report adds the animation and time from the
// finding ("播動畫 X，看第 t 秒前後").
var QA = {
  "image-metadata": "不用測畫面（像素逐位元組相同）。確認遊戲載入正常即可。",
  "texture-size": "換圖後看這張圖出現的畫面：大小、位置、清晰度跟原本一樣；在貼圖上限 4096 的手機上不再黑塊。",
  "atlas-usage": "重新打包後，用到這個圖集的動畫都播一次：圖沒有錯位、缺角或換成別的圖。各語系都要看。",
  "soft-downscale": "跟原圖並排比對：邊緣沒有明顯變糊，文字、硬邊沒有被縮。",
  "locale-duplicates": "每個語系都切一次，確認這些圖都載得到、顯示正確（特別是被改成讀預設語系的那些）。",
  "fill-layers": "改前改後各用 slot-page-perf 量一次，看這段動畫播放時的 FPS；畫面效果跟原本差不多。",
  "alpha-hidden": "在 Spine 或遊戲裡播這段動畫：原本看不到的地方仍然看不到，淡入淡出的時間點沒有變；跟前後動畫銜接時，這張圖不會突然出現或突然消失。",
  "setup-pose-hidden": "骨架出現的第一幀沒有閃出這些圖；之後該出現的動畫裡，它們仍然會出現。",
  "batch-breaks": "調整順序後播這段動畫，光暈、加色的圖疊在誰上面跟原本一樣；用 slot-page-perf 看 draw call。",
  "static-slots": "合併後每段動畫都播一次：背景沒有缺層、位置不變；有直版的也要看。",
  "audio-size": "轉檔後聽一次：音量、長度、循環接縫跟原本一樣；轉單聲道的左右聲道聽起來沒差。"
};
var RISK_QA = {
  "changes-mix": "從前一段動畫切到這段、從這段切到下一段各看一次：這張圖是淡出還是直接消失，跟原本一樣嗎。",
  "alpha-shown-later": "確認原本會淡入出現的那幾段動畫，這張圖仍然會出現。",
  "code-may-control": "這個骨架在遊戲裡由程式控制的部分（例如數字、倍數、燈號）都還正常顯示。",
  "changes-draw-order": "看加色光暈和一般圖層重疊的地方，前後順序有沒有變。",
  "moves-path": "每個語系都進一次遊戲，確認沒有缺圖或載入失敗。",
  "assumes-zero-alpha-drawn": "在要發佈的平台上量（網頁版和原生版結果可能不同）。"
};

var SAFETY = { lossless: "無損", "art-review": "要看過畫面", "rd-confirm": "要先問 RD" };
var OWNER = { art: "美術", rd: "RD", "art+rd": "美術＋RD", audio: "音效" };

module.exports = { RULES: RULES, RISKS: RISKS, ACTIONS: ACTIONS, SAFETY: SAFETY, OWNER: OWNER, QA: QA, RISK_QA: RISK_QA };
