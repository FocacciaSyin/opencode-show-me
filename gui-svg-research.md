# OpenCode Desktop 內嵌 SVG 動畫圖解

**建議：先畫出完整流程，再用動畫提示方向。** 即使只顯示靜態圖，讀者仍能靠編號、箭頭與標籤看懂順序；訊息正文另附一句流程摘要，供圖片未載入時閱讀。

## 規格與支援範圍

- [SVG 1.1 第 19 章](https://www.w3.org/TR/SVG11/animate.html)：`<animate>` 可改變可動畫化的屬性值，`<animateMotion>` 讓元素沿路徑移動，`<animateTransform>` 可做平移、旋轉或縮放。
- [SVG 2 §2.2–2.3](https://www.w3.org/TR/SVG2/conform.html)：以 HTML `<img>` 引用 SVG 時，安全動畫模式允許宣告式動畫，禁用腳本、外部參照與互動；安全靜態模式連宣告式動畫也停用。這些限制取決於嵌入方式。
- [OpenCode V2 官方簡介](https://opencode.ai/docs/)列出 Desktop、CLI 與 Web 用戶端，未說明 Desktop 對話中 Markdown 圖片的 SVG 動畫支援。能顯示圖片與能播放動畫須分開驗證。

## 安全設計建議

1. 需要暫停、重播時，在隔離頁面內使用外掛自帶的 SVG 模板和播放控制。模型只提供有限長度的步驟文字，以 `textContent` 填入；拒收任意標記、網址和腳本。單純展示圖片時才考慮 `<img>`。[處理模式依據](https://www.w3.org/TR/SVG2/conform.html)
2. 圖形、文字與路徑都寫在檔內，省去腳本、事件處理器、`foreignObject`、外部字型與遠端圖片。不要把圖片模式的限制推及獨立開啟的 SVG。[SVG 2 §2.2](https://www.w3.org/TR/SVG2/conform.html)
3. 例如「請求 → 處理 → 回應」的箭頭常駐，只讓圓點沿箭頭移動一次。將動畫套在裝飾元素上，避免關鍵資訊依賴播放或點擊。[SVG 動畫元素](https://www.w3.org/TR/SVG11/animate.html)

## 本機試播（2026-12-24）

Windows、OpenCode Desktop 內建瀏覽器分頁（Chromium 158）。在空白頁用固定三步流程，讓 SVG 的 `<animate>` 在 4 秒內把圓環 `cy` 從 36 移到 256，同步改變連線的 `stroke-dashoffset`。讀取 `cy.animVal.value`：

| 操作 | 實測位置 |
|---|---|
| 播完後重播 | 256 → 36，約 300 ms 後為 52.96 |
| 暫停約 300 ms | 維持 52.96 |
| 繼續約 300 ms | 前進到 70.37 |
| 跳到第 2 秒並暫停 | 146，對準第二步 |

## 接入 Show Me

- [官方 GUI 文件](https://opencode.ai/docs/build/plugins/gui)與本機 `@opencode/plugin` 2.6.6 的 `gui-experimental/opencode.d.ts:13498–13539`（契約 1.22）均有 Desktop 嵌入介面。以 `./gui-experimental` 指向 `gui/plugin.toml`，只為試播申請 `embeds`，用 `AddPanel` 註冊面板。先檢查 `Embeds.Available()`，再以 `CreateAsync({html})` 建立固定頁面，交給 `ui.embed` 顯示；關閉時 `Close` 釋放資源。
- [目前摘要](summary.ts#L12)只解析四個文字欄位，[提示詞](tui.tsx#L64)要求 ASCII。保留 `visual`，新增選填的 `steps` 字串陣列，與摘要同一次生成。只有明確的線性流程才播放；差異對照、無法判斷的分支、舊資料或引擎不可用時顯示 `visual`。先不解析 ASCII 猜測流程。
- 下一步用固定資料在真正的 `ui.embed` 重做上述測試，再驗證切換對話後不會顯示上一個對話的資料。內建瀏覽器試播無法證明外掛權限、生命週期或 Markdown 圖片播放正常。
