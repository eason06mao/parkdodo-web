# ParkDodo V2：專案需求與目前狀態（每次工作前先讀）

> 這份是唯一的「目前狀態總表」。對話很長時會忘記細節，**以這份為準**；有變動就更新這份。
> 最後更新：2026-12-16（LED 顯示板）

## 一、溝通與工作規則
- **一律用繁體中文回覆**，用詞以業主看得懂為準（業主不是工程師）。
- **一次只做一件事**。給指令前說清楚驗證程度：本機實際跑過／只檢查語法／未驗證。
  Google Cloud、IPC 上的腳本我無法先實跑，請業主先用「只讀取、不改東西」的指令確認，再執行會改東西的。
- **有官方文件先查文件**：統一金流文件在對話附件（UPP Ver 2.0 等 PDF），測試方式整理在 `docs/payuni-testing.md`。
- 改程式一律開 PR，不直接改 main；合併由業主按。commit／PR 結尾加 Claude 署名。
- 不代為登入、不輸入密碼、不貼金鑰；金鑰只放 Secret Manager，由業主用腳本輸入（畫面不顯示）。
  曾外流的密碼要立即更換。不重述業主貼過的金鑰或產品序號。
- 政府、金流平台上的「送出」動作（例如電子發票取號）要業主明確同意；我只查看。
- 不自動送 FK 參數指令（0x45、0x56、0xF0、0xF2–0xF4、0xF8），只送顯示指令。車牌只用範例。
- 不推薦 Windows 破解、KMS 工具；廠商 DLL 不放進 Git。

## 二、公司與場站
- 公司：車格跳動有限公司（統編 62171653，臺中市西區大昌街216號1樓，中區國稅局）。
- 兩個營運站（同公司、各自統編開發票）：
  - 台中南屯停車場：統編 61079159，代號 **TXG001**
  - 台中沙鹿停車場：統編 61082892，代號 **TXG002**
  - 南屯：408臺中市南屯區惠中里大墩十二街458號；沙鹿：433臺中市沙鹿區竹林里中山路128-33號。
    兩站 24 小時。**南屯總車位 15 格（12/16 業主）**，沙鹿約 30 格；總車位在後台「場站 › 顯示板文字」修改。「中航站」只是早期示範資料。
- 電子發票字軌：兩站 2026 年 11–12 月已配號（各 50 本）。加值中心：**決定用統一金流＋光貿**（11/25；會計同意，關貿申請擱置，字軌只授權給光貿）。
  流程：統一金流後台註冊光貿（兩站各自統編）→ 財政部平台授權光貿下載配號 → 統一金流綁 APP KEY → 系統付款帶 TradeInvoice=1。
  月租、現場人工收款等不經統一金流的收入，在光貿網頁後台手動開立。統一金流文件只有 TradeInvoice 參數，載具欄位待確認（先在測試商店測）。
- 時程：IPC 11/13 到貨；**攝影機、柵欄、車牌辨識延到 11/20 到貨**（原訂 11/15）；月底正式上線。
- 工控機：南屯 IPC（Tailscale 100.79.246.13）TXG001；沙鹿 IPC（Tailscale txg002-shalu、100.71.204.77）TXG002。
  **12/10 兩台都已改配對正式站**（`pair <碼> --url https://admin.parkdodo.tw`，配對碼與 --url 之間要空格），目前仍是模擬模式（simulate=true）。
  兩台都已設定：開機自動執行、Tailscale（Run unattended、關金鑰到期）、遠端桌面、Administrator 密碼、Defender、
  **Windows 改每月手動更新**（AUOptions=2；業主醒著時遠端手動更新，更新後確認後台「工控機在線」）。
  兩台出廠電腦名稱相同（CHINAMI-48III4P），沙鹿已改名；IPC 不登入 GitHub。
  出廠預裝 hao123 綁架只在 Edge／Chrome 設定檔：用瀏覽器「重設設定」清除。
  安裝方式：從已運作的 IPC 用檔案總管複製整個 D:\parkdodo\Edge（含 ICE DLL、settings.json），注意不要套兩層資料夾。
- 網域：**parkdodo.tw**（Gandi 註冊）；公司信箱 **service@parkdodo.tw**（Gandi 信箱）。
- 公司網站（統一金流審核需要）：首頁＋隱私權／退款與申訴／服務條款，內容只改 `src/lib/siteContent.ts`。
  **維護方式：業主口頭告訴 Claude 要改什麼 → Claude 開 PR → 業主合併並部署正式站**（11/15 決定）。
  之後有正式後台登入再考慮做「官網內容」管理頁。**客服電話 0963308206 已公開**（12/14 業主同意，與場內看板一致）；LINE 官方帳號「候補」。
  品牌（場內看板）：車格多多 PARKDODO；「本場無現金交易」。

## 三、系統組成
- 雲端：Next.js 15＋PostgreSQL 16（Cloud SQL），部署在 Google Cloud Run（台灣 asia-east1）。
- 工控機（IPC）：Windows 11 IoT Enterprise LTSC，C# .NET 8 程式 `ParkDodo.Edge`（`edge/`），
  裝在 `D:\parkdodo\Edge`，資料與日誌在 `C:\ProgramData\ParkDodo\Edge`（logs 保留 30 天）。
  IPC 本機不用資料庫（斷電安全）：設定副本 config.json、待上傳事件 outbox、日誌。
- 設備：ICE 車牌辨識攝影機（64 位元 SDK DLL 已放進 Edge 資料夾）、FK 顯示語音卡（經攝影機 RS-485）、
  柵欄由攝影機繼電器控制、雷達「已通過」接攝影機 IO。
  - 12/12 業主確認：現場是 **ICE** 相機，沿用現有 ICE SDK。廠商 12/11 給的兩個檔案**都不放進程式**：
    ICE 客戶端只當「現場相機設定工具」；臻識（Vzenith）設定工具與現場無關，可能是廠商給錯。廠商的 yard/third HTTP 接口文件也不使用。
    ICE 客戶端裝在維護筆電、不裝 IPC（32 位元 SDK 不可混用、會自動更新）；逐台檢查清單見 `docs/ice-camera-checklist.md`。
  - 相機內建的白名單自動開閘、辨識後自動送字（顯示屏出現簡體亂碼）、自動語音，要用 ICE 設定工具關掉，改由 IPC 控制。
  - **南屯（12/12 業主確認）：進出共用一條車道、一支柵欄**；一支柱子正面入口、背面出口各一台相機，兩台 OUT1 都接同一台 H02 的 UP；
    相機要設「只辨識駛近的車」（出口相機已設「入口方向：從上到下」）。**不用交換器，兩台直接插 IPC**。
    **12/15 南屯完成並實測（兩台 IPC 都 ping 得到）**：現場上網路由器 TP-Link 也用 192.168.55.x，所以相機不能用 55 網段。
    | Windows 名稱 | 接什麼 | IPC 號碼 | 相機號碼 |
    |---|---|---|---|
    | Ethernet | 上網（TP-Link，DHCP 192.168.55.197） | 自動取得 | — |
    | Ethernet 2 | 入口相機 | 192.168.57.200 | 192.168.57.100（閘道 57.200） |
    | Ethernet 4 | 出口相機 | 192.168.56.200 | 192.168.56.100（閘道 56.200） |
    | Ethernet 3 | 不接 | — | — |
    （出口原規劃接 Ethernet 3，現場實際插在 Ethernet 4，遠端把號碼搬過去；下次到現場在孔上貼標籤。）
    相機 IP 用相機網頁 `http://<IP>:8000` 改（右下 IP 旁「修改」）；不要按「開門」。IPC 上不可留 55.x 的暫時號碼（會讓上網走錯孔）。
    南屯 IPC 已裝 ICE 客戶端（V2.0.26.1116，曾自動更新），已用防火牆擋住安裝資料夾內所有程式連外；WinPcap／Npcap 未安裝。
    沙鹿比照同一套（入口 57.100、出口 56.100），尚未到現場設定。**沙鹿 IPC 尚未裝到現場，預計 12/22（週二）**，後台顯示離線是正常的。
  - 柵欄控制板 H02（直流無刷）：攝影機 OUT1 → UP＋12V；雷達 → VEHICLE DETECTOR。H02 沒有「到位」輸出，
    「已通過」只能從雷達取（雷達能否同時接攝影機 IN1 待廠商確認）。
  - FK 語音編號尚未寫進 settings.json 的 voices（目前只顯示文字）；Demo 工具預設：1 歡迎光臨、2 一路平安、11 請繳費、10 車位已滿，需實機確認。
  - **LED 顯示板（12/16 南屯實測）**：4 行 × 4 個中文字；第 1 行是顯示板自己的時鐘（輪播日期時間、時間不準，原廠對時方法待問廠商），
    第 2–4 行出廠字「壹車壹杆／減速慢行／車牌識別」。**相機 RS485-1 必須設「透傳」**（原本「字幕控制」時送不到）；兩台已改，
    `ParkDodo.Edge.exe display <相機IP> 2 測試成功` 兩台都顯示成功（繁體正常）。
    後台「場站 › 顯示板文字」設定第 2–4 行（{車牌}{金額}{剩餘}）、月租保留（業主：17:30–隔天 08:00，保留格數待定）、
    滿位不開閘（業主要不開；**預設關**，等出口雷達「已通過」實車確認場內車數準確後再開）。PR 待合併、工控機要更新。
  - 出口相機日誌（12/16 業主提供，型號 ECV87-V5001C-TW、韌體 20260911）：車停在相機前約**每 20 秒重報同一車牌**（工控機改用 30 秒滑動視窗，PR #59）；
    相機「雲端連線（WebRTC）」仍開著、每 3 分鐘嘗試連廠商雲端（要在相機網頁關掉）；12/15 下午調整角度前曾辨識到遠處路過車輛（車牌寬度約 60），調整後正常。
  - 沙鹿 IPC：12/11 時 Ethernet 4 設 192.168.1.200/24（倉庫 Wi-Fi 也是 192.168.1.x），在 192.168.1.100 找不到相機；
    之後比照南屯改成 57.200／56.200，相機改 57.100／56.100。
  - 待辦：四個網卡關閉「允許電腦關閉這個裝置以節省電源」；TP-Link 幫 IPC（MAC 8C-C5-8C-04-AF-95）保留 192.168.55.197；換 Wi-Fi 與路由器管理密碼（業主自己改）。
- 金流：統一金流 PAYUNi UPP。測試商店 S036124799（測試區）。正式商店尚未開通（統一金流人工審核慢，約 1 月中）。
  **12/14 決定先用 TapPay（喬睿科技）上線**：程式改成「付款介面＋各家實作」（`src/lib/payments/provider.ts`，PR #46），
  `PAYMENT_PROVIDER=tappay|payuni` 切換；TapPay 串接見 `docs/tappay.md`。TapPay 帳號已開（車格跳動），測試環境 41 個測試商家可用，
  正式環境商家 0（收單銀行待申請）；後台 IP 限制必須綁定伺服器固定對外 IP；付款頁必須顯示 TapPay 告知文字（業務要求）。
  藍新：沙鹿店 MS3851691155 申請中待補件、南屯未開；ezPay 電子發票 API 文件已讀（字軌目前授權光貿）。
- IPC 硬體：AMI Aptio BIOS、IT8786 Super IO、4 個 Intel I226-V 網路孔。

## 四、環境
| | 測試站（已上線） | 正式站（已建置，尚未對外） |
|---|---|---|
| 專案 | parkdodo-staging | parkdodo-prod-tw（11/15 建立，資料庫高可用） |
| 網址 | staging.parkdodo.tw（原 parkdodo-staging-617659344056.asia-east1.run.app） | parkdodo.tw／www（官網）、pay.parkdodo.tw（繳費）、admin.parkdodo.tw（後台）；run.app 網址不對外使用 |
| 部署 | main 合併、自動檢查通過後自動部署 | Actions「部署正式站」手動 |
| 說明 | | `docs/production.md` |

正式站目前：統一金流仍為測試區（sandbox）、尚未設定正式金鑰。**離線通知 12/11 已啟用**（PROD_ALERTS=on，部署 #6），正式站尚未實測收信。
兩台 IPC 12/10 已改接正式站：測試站會顯示工控機離線，可暫停測試站排程 `gcloud scheduler jobs pause edge-offline-check --location asia-east1 --project parkdodo-staging`。
（12/3 曾停掉測試站資料庫導致 IPC 收到 500；現在 IPC 不再依賴測試站。）
service@parkdodo.tw 已在 Gandi 網頁信箱設定轉寄給兩個 Gmail（12/9），轉寄是否送達待確認。
網域（11/15）：Google 已驗證 parkdodo.tw；Cloud Run 網址對應已建；Gandi DNS：A @ 216.239.32.21（Gandi 介面一筆只能一個值，
其餘 3 個 A 與 AAAA 暫不加，不影響使用）、CNAME www/pay/admin/staging → ghs.googlehosted.com.；
信箱相關記錄（MX、SPF、DMARC、gm1–3、mailsa、webmail、SRV、google-site-verification）不可動。
11/15 17:36 DomainRoutable=True，HTTPS 憑證發放中。
GitHub Variables（正式站）：PROD_GCP_PROJECT_ID、PROD_GCP_WIF_PROVIDER、PROD_GCP_DEPLOY_SA、PROD_CLOUDSQL_INSTANCE、PROD_EDGE_IMAGE_BUCKET；
GitHub Environment「production」需業主核准、只允許 main。
GitHub Variables（測試站）：GCP_*、CLOUDSQL_INSTANCE、EDGE_IMAGE_BUCKET、PAYUNI_SECRETS=on、
PAYUNI_METHODS=Credit,ApplePay,GooglePay,SamsungPay,LinePay,JKoPay、ALERTS=on。

## 五、已完成且實測過
- 車主繳費頁：完整車牌（可省略 -）／只打數字選車、免費提示「請盡速離場」、付款失敗可換卡、只列已開通的付款方式。
- 統一金流測試區：信用卡付款成功（測試卡 4147 6310 0000 0001）、授權失敗頁、LINE Pay／街口／Samsung Pay 已開通。
- IPC：配對 TXG001、開機自動執行（排程「ParkDodo Edge」）、兩層軟體 watchdog、停電後自動開機（BIOS）、
  開機時沒網路先用本機模式並自動補傳、日誌主控台不阻塞。
- 工控機離線 2 分鐘寄信到 service@parkdodo.tw（已實測收到）。
- 後台「車輛進出紀錄」讀真實資料。
- 後台進出紀錄照片（12/13）：點車牌看入場／出場的整張照與車牌特寫；照片保存 **90 天**（後台不再列出＋Cloud Storage 生命週期規則
  `scripts/gcp-photo-retention.sh`，正式站與測試站各跑一次）。

## 六、還沒驗證（上線前必做）
1. 付款成功 → 出口**自動開閘**（KB-7788，模擬器）
2. 11/20 設備到貨後實車：進場、付款、出場；量測辨識到開閘、付款速度
3. 離線通知的「已恢復連線」那封信
4. BIOS 硬體 watchdog：曾因沒有程式「餵」它，IPC 每 4 分鐘重開；已請業主關閉，需確認開機時間不再變動。
   之後找原廠工具再開。
5. 車頭照片裁切（需實際攝影機照片）
6. 正式站：真卡小額付款＋退款
7. 網域憑證 Ready=True 後：確認統一金流導回／通知網址指向 pay.parkdodo.tw；之後才印場內 QR Code

## 七、已知缺口（上線前要補）
- 正式站建置腳本：後台密碼太短時直接結束，應改成重新輸入（小修）。
- **後台個人帳號＋兩步驟驗證（第一階段，PR 待合併）**：登入、驗證碼、第一個管理員建立頁 /setup-admin；啟用步驟見 `docs/admin-accounts.md`
  （`PROD_AUTH_SECRETS`、`PROD_AUTH_ACCOUNTS`）。第二階段：「帳號權限」頁新增員工、停用、重設驗證。
- **後台即時影像（近即時快照，PR 待合併）**：即時監控頁開著時每 2 秒一張；工控機要更新新版程式。ICE 相機抓拍函式參數待對照廠商 `ice_ipcsdk.h`，
  確認前 settings.json 的 `liveSnapshot` 維持 false（參數不符可能讓工控機程式當掉）；模擬模式已實測。
  12/15 業主實測：相機網頁「手動抓拍」＝ POST `/cgi-bin/set.cgi` body `key=capture`，結果經 ws://相機:9998 推回（cmd plateresultupload、
  triger_type swtriger），沒車時車牌回「Unlicensed」。⚠️ 這是「觸發一次辨識」，不適合當每 2 秒的即時影像；SDK 的 Capture 若也是觸發辨識，要改用其他取圖方式。
  工控機已加防護：「Unlicensed／无牌／unknown」及沒有數字的字串不當車牌。
- **即時影像改用 RTSP（12/16，PR 待合併）**：工控機用 FFmpeg 取相機 RTSP 畫面（不觸發辨識）；`rtsp-password` 存密碼（DPAPI 加密，本機）、
  `rtsp-test <IP>` 找路徑並寫入 settings.json（liveSource=rtsp）；ffmpeg.exe 由業主自行下載放 Edge 資料夾。南屯兩台 RTSP 已啟用並改密碼（12/16）。
  模擬模式的「SIM CAMERA」畫面已證明 工控機→雲端→後台 整條通。ICE 相機 RTSP 路徑未知，待 rtsp-test 結果。
- 後台仍是示範資料的頁面：營運總覽、營收戰情板、例外處理、月租管理、帳號權限、場站與設備。
- 遠端開閘（後台「即時監控」與手機版 /m/gate）已接真實車道與工控機（PR #34）；尚無兩步驟驗證，
  正式站共用帳密時稽核一律記為 service@parkdodo.tw。
- 電子發票只建立待開立紀錄，尚未串接加值中心實際開立。
- 統一金流付款頁客服信箱仍是打錯的 gmail.cmm，要改成 service@parkdodo.tw（業主在統一金流後台改）。
- 網路建議改有線（IPC 目前用 Wi-Fi）。遠端工具：建議 RDP＋Tailscale，Chrome 遠端桌面備用；AnyDesk 免費版不能商用。

## 八、暫緩（等看過現場）
- **兩站沒有螢幕（12/10 業主確認）**：全線上繳費，只靠柱子／告示上的固定 QR Code；觸控螢幕（Kiosk）之後再規劃。
  出口顯示卡不會顯示 QR Code（種子資料裡的 qr 能力不使用）。
- 構想：出口車道旁貼「該車道專用」QR Code（例 /pay?site=TXG001&lane=OUT-1），掃了自動帶出剛在該出口辨識到的車牌。等看過現場。
- 後台改版（設計稿已有：Main／Vehicle／Mobile／Monitor）。

## 九、計費規則
**兩站費率（業主 2026-12-14，與場內看板一致）**：免費 10 分鐘；超過從入場起算，**每 30 分鐘 20 元**、未滿以 30 分鐘計；
**入場起每 12 小時最高 180 元**（停 4.5 小時到 180；12 小時 01 分起進入下一輪重新累計：停 20 小時 360 元、24 小時 360 元）。
月租每月 2,500 元。付款後 15 分鐘內離場。上限期間 `capWindow`：calendar_day／rolling_24h／**rolling_12h**。
規則在 `src/lib/billing/fee.ts`，工控機 `FeeEngine.cs` 同一套（`scripts/gen-fee-vectors.ts` 產生測試向量比對）。
資料庫費率版本由 db/seed 寫入（只改仍是最早預設值的站）；網站價目表在 `src/lib/siteContent.ts` 的 `SITE_PLAN`，後台改費率時要一起改。
⚠️ 工控機要更新成支援 rolling_12h 的新版程式（舊版會當成每 24 小時一輪，斷網時會多收）。
