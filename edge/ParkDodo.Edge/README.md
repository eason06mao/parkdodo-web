# ParkDodo Edge（場站工控機程式）

場站工控機只要用網路線接 ICE 車牌辨識攝影機：

```
ICE 相機 ──繼電器 IO1──▶ 柵欄機（開閘）
   │ ◀──IO 輸入 1───── 雷達「車輛已通過」
   │ ──RS-485──────▶ FK 顯示語音卡
   └──網路線──▶ 工控機（本程式）──網際網路──▶ ParkDodo 雲端
```

## 需要準備

1. Windows 10／11（64 位元，本程式以 32 位元執行），建議 IoT Enterprise LTSC
2. 工控機與相機在同一個網段（例：工控機 192.168.1.10，相機 192.168.1.100／101）
3. ICE SDK 的 DLL（廠商提供，**不放在 Git**）：用 **中文版 V1.1.1（32 位元）**，從 ICE「車牌識別一體機客戶端」安裝資料夾
   （`C:\Program Files (x86)\車牌識別壹體機客戶端`）複製 `ice_ipcsdk.dll`、`ice_decode.dll`、`avutil-52.dll`、`swscale-2.dll`、`zlibwapi.dll`、`draw.dll`、`draw.ini` 到本程式資料夾。
   **不要用英文版 V1.3.1.72**：2026-12-17 南屯實測，英文版（64／32 位元都一樣）連得上相機、能開閘，但收不到辨識結果

## 第一次安裝（約 10 分鐘）

1. 把 `ParkDodo.Edge-win-x86.zip` 解壓縮到 `C:\ParkDodo\Edge`，放入上面的 ICE DLL
2. 複製 `settings.example.json` 為 `settings.json`，把 `cloudUrl` 改成雲端網址
3. 後台「場站與設備 → 站點 → 配對工控機」，取得 8 位數配對碼（10 分鐘內有效）
4. 在 `C:\ParkDodo\Edge` 開啟「命令提示字元（系統管理員）」：
   ```
   ParkDodo.Edge.exe pair 12345678
   ```
   看到「✅ 已配對」就完成
5. 先手動試跑，確認相機連線、顯示卡有字：`ParkDodo.Edge.exe run`（Ctrl+C 結束）
6. 設定開機自動執行：`powershell -ExecutionPolicy Bypass -File .\install-service.ps1`

相機 IP、繼電器、雷達接哪個 IO，都在雲端後台的「車道與設備」設定（預設：開閘 IO1、雷達 IO 輸入 1、顯示卡位址 100），工控機會自動下載。

## 沒有設備時先測試（模擬模式）

`settings.json` 設 `"simulate": true`，執行 `run` 後用瀏覽器開 http://localhost:8787 ，輸入車牌模擬入場、出場、雷達通過。

## 後台即時影像（RTSP）
1. 相機網頁 › 網路參數 › RTSP：先改密碼，再勾「Rtsp」按確認（兩台相機用同一組密碼）。
2. 下載 FFmpeg：https://www.gyan.dev/ffmpeg/builds/ 的 `ffmpeg-release-essentials.zip`（FFmpeg 官網 ffmpeg.org 列出的 Windows 版），
   解壓後只把 `bin\ffmpeg.exe` 放進 `D:\Parkdodo\Edge`。
3. 輸入密碼（畫面只顯示 *，加密存在本機，只有這台電腦解得開）：`.\ParkDodo.Edge.exe rtsp-password`
4. 測試：`.\ParkDodo.Edge.exe rtsp-test 192.168.56.100`（會自動試常見路徑，成功就寫進 settings.json，並存一張 rtsp-test-<IP>.jpg）
5. 重新啟動 ParkDodo Edge。正式模式（simulate=false）時，後台「即時監控」開著才會取畫面，關掉 30 秒後自動停止。

## 斷網時

- 入場照常開閘；紀錄存在本機，網路恢復後自動補傳（不會重複）
- 出口：已付款（15 分鐘內）、月租車照常放行；免費時間內放行
- 斷網且未付款：預設不開閘並顯示「網路異常 請按對講」（`offlineUnpaidExit` 可改成 `open`＝放行並記錄待補收）
- 相機本身也可設定「斷網時比對月租白名單自行開閘」

## 常見問題

- **啟動時說找不到 ice_ipcsdk.dll 或載入失敗**：確認放的是客戶端資料夾裡的 32 位元 DLL，上面列的相依檔都在；若仍失敗，安裝 Microsoft Visual C++ 可轉散發套件（x86）。
- **相機一直離線**：工控機能不能 ping 到相機 IP；相機和工控機要在同一網段；防火牆允許程式連線。
- **顯示卡沒有字**：確認後台的顯示卡位址（出廠 100）與相機 RS-485 接線（A/B 是否接反）。
- **辨識時顯示卡不顯示或亂掉**：相機網頁「字幕機參數 → 字幕機模式」要設「離線啟用」，設「強制啟用」時相機和本程式會同時送字而互相干擾。
- **相機有辨識、日誌卻沒有「辨識」**：確認用的是中文版 V1.1.1 DLL；程式連上相機時會連相機的 8200 埠（辨識推送）。
- **後台顯示「待配對」**：配對碼 10 分鐘內有效，過期請重新產生。

## 檔案位置

- 資料與日誌：`C:\ProgramData\ParkDodo\Edge`（`logs\` 每天一個檔，保留 30 天）
- 裝置金鑰：`device.key`（Windows DPAPI 加密，只有 SYSTEM 與系統管理員能讀）
- 待上傳：`outbox\events`（每筆一個檔）、`outbox\images`（照片，最多 2GB）

## 安全

- 只送 FK 顯示卡的顯示類指令；改地址、改波特率、音量、加解密等參數指令不會自動發送（廠商註明可能損壞硬體）
- 遠端開閘指令 30 秒內有效，逾時作廢，不會延遲開閘
- 更換工控機：後台重新產生配對碼並在新機器 pair，舊機器的金鑰立即失效
