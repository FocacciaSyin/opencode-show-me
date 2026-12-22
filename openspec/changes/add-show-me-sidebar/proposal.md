# Proposal

## Why

長對話中，使用者要回頭找出當時的決策、這一輪改了什麼，以及哪些結果已驗證。希望能在主工作進行時追問細節，讓主對話保留原本的工作脈絡。

## What Changes

提供可全域安裝的 OpenCode 右側面板。使用者可瀏覽摘要、切換流程圖或差異，再針對當前內容連續提問。標題圖示採 Nerd Fonts，操作一律附文字名稱。

## Capabilities

### New Capabilities

- `conversation-summary`：整理整體目標、決策與本輪差異，支援智慧更新及手動刷新。
- `visual-explanation`：依 show-me Skill 選擇流程圖或前後對照。
- `side-chat`：每個主對話首次追問時建立專屬對話，提問時同步並跟隨主模型。

### Modified Capabilities

## Impact

涉及 OpenCode 終端介面、對話讀取、模型用量及本機狀態。需驗證鍵盤焦點、權限及跨專案隔離。公開套件不得包含個人設定、真實對話或憑證。
