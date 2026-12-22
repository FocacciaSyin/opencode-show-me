# opencode-show-me
OpenCode sidebar for conversation summaries, visual explanations, and follow-up questions.

## TUI 操作

### 安裝與移除

使用 OpenCode V2。在本機保留此外掛目錄，備份 `~/.config/opencode/cli.json`，在既有 `plugins` 陣列追加此外掛目錄的絕對 `file:///` URI。Windows 範例：`"file:///C:/tools/opencode-show-me"`。保留其他項目，儲存後可用 `/reload` 重新載入。移除時只刪除這一項，原有對話及本機摘要快取會保留。

在已有對話中執行 `/show-me`。面板取得焦點後可用以下按鍵：

| 按鍵 | 功能 |
| --- | --- |
| `1` / `2` / `3` | 摘要、圖解、追問 |
| `A` | 提問；主輸入框也可用 `/sm-ask` |
| `R` | 重新生成摘要與圖解 |
| `T` | 切換 Nerd Fonts 圖示與純文字 |
| `F` / `Q` | 切換全螢幕、關閉面板 |

Smart 在面板開啟時觀察主對話，略過重複回合及單純致謝。更新會使用當前模型，可能產生額外費用。`show-me` Skill 可用時會提供圖解指引；未安裝時使用內建文字說明。摘要和追問可能把最近 16,000 字元的可見對話及上一份摘要送給模型。長對話可能遺漏較早內容。常見金鑰會遮蔽，仍請避免在敏感對話使用。

## 開發驗證

執行 `node test-api.mjs` 需要 OpenCode v2.6.6、Node 22.24+ 和 Bruno CLI。可用 `SHOW_ME_CLI` 指定 OpenCode 執行檔。測試在本機啟動臨時模型與隔離服務（127.0.0.1:43189），測試資料存放在系統暫存目錄。初次查詢可能回覆 404 ModelNotFoundError；重試必須得到 200 SIDE_OK。

OpenCode v2.6.6，Windows 隔離設定，150 × 40 終端。在已開啟的對話輸入 `/show-me` 可開啟工作階段面板。`/sm-ask` 的獨立輸入框接收 `side-draft`，按 Esc 取消後主輸入框只收到 `main-draft`。首頁沒有可綁定的主對話。

使用本機固定回應的測試模型驗證：主對話保持原文，右側連續兩次提問沿用紀錄，模型收到的工具數皆為 0。這項測試檢查資料流與工具隔離，沒有評估模型摘要品質。右側只顯示最近 30 筆訊息中的問答；首次提問才建立對話，已建立的對話會保留在 OpenCode。請使用 `npm test` 與 `npm run check` 檢查摘要規則及型別。

2026-12-22：Bruno 11 個請求通過。建立、讀取、模型目錄、技能、追問、訊息及生成為 200；切換模型與等待為 204；查無對話為 404。首次生成出現 404 `ModelNotFoundError`，同一模型重試得到 200 `SIDE_OK`。使用全域 CLI 設定副本與隔離資料驗證兩個主對話各自保留追問歷史、主工作執行期間可追問，以及 54 欄的中文換行。
