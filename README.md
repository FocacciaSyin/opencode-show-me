# opencode-show-me
OpenCode sidebar for conversation summaries, visual explanations, and follow-up questions.

## TUI 操作

### 安裝與移除

使用 OpenCode V2。在本機保留此外掛目錄，備份 `~/.config/opencode/cli.json`，在既有 `plugins` 陣列追加此外掛目錄的絕對 `file:///` URI。Windows 範例：`"file:///C:/tools/opencode-show-me"`。保留其他項目，儲存後可用 `/reload` 重新載入。移除時只刪除這一項，原有對話及本機摘要快取會保留。

在已有對話中執行 `/show-me`。標題圖示需要終端機使用 Nerd Fonts 字型。面板取得焦點後可用以下按鍵：

| 按鍵 | 功能 |
| --- | --- |
| `1` / `2` / `3` | 圖解（預設）、摘要、追問 |
| `A` | 提問，可連續討論；主輸入框也可用 `/sm-ask` |
| `R` | 重新生成摘要與圖解；有追問時一併把討論結論收進摘要 |
| `PgUp` / `PgDn` | 上下捲動半頁；滾輪一格 3 行（幅度可調，見「外掛設定」） |
| `F` / `Q` | 切換全螢幕、關閉面板 |

Smart 在面板開啟時觀察主對話，略過重複回合及單純致謝。更新預設使用當前模型，並把思考強度（variant）降為 `low` 以縮短等待；模型沒有 `low` 時改用更輕的 `minimal` 或 `none`，都沒有則維持不變，可能產生額外費用；追問沿用當前模型與思考強度。`show-me` Skill 可用時會提供圖解指引；未安裝時照常產生圖解，並在圖解下方提示。摘要和追問可能把最近 16,000 字元的可見對話及上一份摘要送給模型；按 `R` 收錄追問結論時，也會送出追問紀錄（最近 30 筆訊息、最多 6,000 字元）。長對話可能遺漏較早內容。常見金鑰會遮蔽，仍請避免在敏感對話使用。

摘要頁用白話短句說明在做什麼、決定了什麼、剛才的進展，每欄最多三句；技術細節請看主對話。追問的討論不會自動寫進摘要，談完按 `R` 才會把結論和問懂的重點收成「討論結論」，圖解也會一起調整。主對話或追問還在回答時按 `R` 也可以，答完會自動整理；之後自動更新時會保留這份結論。結論存在面板，之後更新摘要與追問時會當作背景送給模型；主對話的 AI 看不到，要它照做仍需在主對話說明。

追問頁以對話方式呈現：你的問題左側有色條，回答會排版並畫出圖表。送出後問題立即顯示，新回答出現時自動捲到最底。底部會說明這段追問是否已收進摘要：還沒收、正在收，或以綠字顯示收進的時間；收進後又追問，會變回還沒收。摘要頁的「討論結論」標題也會標出收進時間。

圖解頁先用一句話講結論，再以 1 到 3 段「小標題、白話說明、圖」解說本輪重點。圖種依內容選擇：步驟與前後差異用流程圖，角色溝通用循序圖，狀態變化用狀態圖，事件經過用時間軸，分支合併用 Git 圖。圖以 Mermaid（用文字描述圖表的語法）產生，用 OpenCode 內建的渲染器畫成方框圖。窄面板會自動改成直式排版；圖太寬時按 `F` 全螢幕，或用滑鼠左右拖曳。語法有誤時顯示 Mermaid 原始碼，按 `R` 可重新生成。

### 外掛設定

把 `cli.json` 的 `plugins` 陣列中，此外掛原本的 URI 字串換成下方物件，陣列內其他外掛保持不變。`options` 只需要寫想改的項目：

| 設定 | 預設 | 說明 |
| --- | --- | --- |
| `wheelLines` | `3` | 滾輪一格捲幾行 |
| `pageRatio` | `0.5` | `PgUp` / `PgDn` 一次捲可見內容高度（不含標題與快捷鍵列）的幾倍；`0.25` 是四分之一頁，`1` 是一整頁 |
| `summaryModel` | 目前模型 | 整理摘要用的模型，可換成較快的；對話內容會送往指定的供應商。`providerID` 和 `id` 都要填，格式不對時使用目前模型。`variant`（思考強度）不填就用該模型的預設，不會自動降低 |

捲動設定必須是大於 0 的數字，填錯時使用預設值。

```json
{
  "plugins": [
    {
      "package": "file:///C:/tools/opencode-show-me",
      "options": {
        "wheelLines": 3,
        "pageRatio": 0.5,
        "summaryModel": { "providerID": "供應商", "id": "模型", "variant": "low" }
      }
    }
  ]
}
```

更新外掛的程式檔後，請關閉並重新開啟 OpenCode。執行中的 TUI 可能沿用舊的 `summary.ts`，`/reload` 不一定會載入新版。

## 圖解渲染器

`vendor/merman.js` 是 OpenCode v2.6.6 `packages/merman` 的打包檔，授權見 `vendor/merman.LICENSE`。該套件沒有發布到 npm，外掛 API 也沒有提供取用方式，因此隨外掛附上。更新時：

1. 取得對應版本的 OpenCode 原始碼，把 `packages/merman/src` 複製到空資料夾，安裝 `entities`、`string-width`、`@opentui/core`（版本依 OpenCode 的設定）。
2. 新增 `entry.ts`，匯出 `./src/markdown.js` 的 `createMermaidMarkdownRenderer` 與 `./src/palette.js` 的 `resolveOpenCodeDiagramPalette`。
3. 執行 `bun build entry.ts --target=node --format=esm --minify --external @opentui/core --outfile merman.js`，保留檔案開頭的來源註記並更新版本。
4. 把檔案裡所有的 `from"@opentui/core"` 改成 `from "@opentui/core"`（補一個空白）。OpenCode 靠這個空白辨認匯入；少了它，滑鼠停在圖上時滾輪會沒反應。

## 開發驗證

執行 `node test-api.mjs` 需要 OpenCode v2.6.6、Node 22.24+ 和 Bruno CLI。可用 `SHOW_ME_CLI` 指定 OpenCode 執行檔。測試在本機啟動臨時模型與隔離服務（127.0.0.1:43189），測試資料存放在系統暫存目錄。初次查詢可能回覆 404 ModelNotFoundError；重試必須得到 200 SIDE_OK。

OpenCode v2.6.6，Windows 隔離設定，150 × 40 終端。在已開啟的對話輸入 `/show-me` 可開啟工作階段面板。`/sm-ask` 的獨立輸入框接收 `side-draft`，按 Esc 取消後主輸入框只收到 `main-draft`。首頁沒有可綁定的主對話。

使用本機固定回應的測試模型驗證：主對話保持原文，右側連續兩次提問沿用紀錄，模型收到的工具數皆為 0。這項測試檢查資料流與工具隔離，沒有評估模型摘要品質。右側只顯示最近 30 筆訊息中的問答；首次提問才建立對話，已建立的對話會保留在 OpenCode。請使用 `npm test` 與 `npm run check` 檢查摘要規則及型別。

2026-12-22：Bruno 11 個請求通過。建立、讀取、模型目錄、技能、追問、訊息及生成為 200；切換模型與等待為 204；查無對話為 404。首次生成出現 404 `ModelNotFoundError`，同一模型重試得到 200 `SIDE_OK`。使用全域 CLI 設定副本與隔離資料驗證兩個主對話各自保留追問歷史、主工作執行期間可追問，以及 54 欄的中文換行。

2026-12-22：用 OpenTUI 測試終端渲染面板。90 × 46 終端（面板 46 欄）中，快捷鍵與模擬的主輸入框狀態列同一列；130 × 46 全螢幕中，流程圖完整顯示。此項以模擬的主畫面檢查版面，未涵蓋實際 OpenCode 視窗。

2026-12-22：在實際 OpenCode v2.6.6（WezTerm，120 × 32）驗證。滑鼠停在圖表上，滾輪一格捲 3 行；`pageRatio` 設為 `0.15` 時，`PgUp` / `PgDn` 各捲 3 行。設定值填錯、`summaryModel` 與切換主題只以自動測試驗證，未在實際視窗操作。

2026-12-22：用虛構對話與實際模型（Opus，low）各執行一次，比較修改前後的摘要。決定由 8 條條列減為 3 句短句；追問的結論與問懂的重點寫在「討論結論」，沒有混入其他欄位；再次收錄時保留先前結論。追問頁以 46 × 24 的 OpenTUI 測試終端渲染，確認問題色條、清單、圖表、等待狀態與捲到最底。以上未涵蓋實際 OpenCode 視窗與真實長對話。
