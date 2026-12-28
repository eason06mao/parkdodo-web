# ParkDodo V2：專案需求與目前狀態（每次工作前先讀）

> 這份是唯一的「目前狀態總表」。對話很長時會忘記細節，**以這份為準**；有變動就更新這份。
> 最後更新：2026-12-25 23:45（沙鹿進度見「十三」「十四」，12/24 在「十五」，12/25 晚在「十六」）

## 一、溝通與工作規則
- **一律用繁體中文回覆**，用詞以業主看得懂為準（業主不是工程師）。
- **一次只做一件事**。給指令前說清楚驗證程度：本機實際跑過／只檢查語法／未驗證。
  Google Cloud、IPC 上的腳本我無法先實跑，請業主先用「只讀取、不改東西」的指令確認，再執行會改東西的。
- **有官方文件先查文件**：統一金流文件在對話附件（UPP Ver 2.0 等 PDF），測試方式整理在 `docs/payuni-testing.md`。
- 改程式一律開 PR，不直接改 main。commit／PR 結尾加 Claude 署名。
  **部署流程（12/17 業主決定）**：Claude 開 PR → 等「自動檢查」全綠 → **Claude 自己合併**（`gh pr merge <N> --merge`）→
  Claude 啟動「部署正式站」（`gh workflow run deploy-prod.yml`）→ **業主只在 GitHub 通知按 Approve**（production 環境核准保留）。
  **合併後要等 main 的自動檢查全部跑完才啟動部署**（12/18 太快啟動導致部署失敗）；有舊的部署卡在 waiting 時先取消它，新的才會往下跑。
  工控機程式：合併後 Claude 確認 Actions「工控機程式」綠勾，再告訴業主（或在 IPC 上直接）下載。
  **推送任何修正前，先用 `gh api repos/eason06mao/parkdodo-web/pulls/<N> --jq .merged` 確認 PR 還沒合併**；已合併就另開新 PR
  （12/16 兩次把修正推到已合併的 PR，導致修正沒進 main、工控機建置失敗）。
- **南屯 IPC 已裝 Claude 桌面版（12/17）**：在 IPC 上開的對話，Claude 直接操作這台電腦（PowerShell、相機網頁、換 exe、看日誌），
  不用業主來回貼。密碼仍由業主輸入；**開閘測試前先確認現場有人或後台看得到車道**；改相機設定前先截圖說明再按。
- 說「做好了／在哪裡」之前先實際核對（看程式、gh、瀏覽器），核對不了就說不確定。後台很多頁仍是示範資料，要先講清楚。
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
- 設備：ICE 車牌辨識攝影機（**12/17 起程式改 32 位元 win-x86，配 ICE 中文版 V1.1.1 的 32 位元 DLL**，見 `edge/ParkDodo.Edge/README.md`；英文版收不到辨識結果）、FK 顯示語音卡（經攝影機 RS-485）、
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
    南屯 IPC 已裝 ICE 客戶端（12/16 另裝廠商給的 V2.0.25.325）；防火牆封鎖規則「ICE客戶端禁止連外 - *」共 5 條，
    **12/16 改成只擋 1.0.0.0–192.168.55.255、192.168.58.0–223.255.255.255、2000::/3**（相機 56.x／57.x 放行，客戶端才能登錄；外網與 55.x 仍擋）。
    Npcap 已安裝（業主 12/16），WinPcap 不裝。
    沙鹿比照同一套（入口 57.100、出口 56.100），尚未到現場設定。**沙鹿 IPC 尚未裝到現場，預計 12/22（週二）**，後台顯示離線是正常的。
  - 柵欄控制板 H02（直流無刷）：攝影機 OUT1 → UP＋12V；雷達 → VEHICLE DETECTOR。H02 沒有「到位」輸出，
    「已通過」只能從雷達取（雷達能否同時接攝影機 IN1 待廠商確認）。
  - FK 語音編號尚未寫進 settings.json 的 voices（目前只顯示文字）；Demo 工具預設：1 歡迎光臨、2 一路平安、11 請繳費、10 車位已滿，需實機確認。
  - **LED 顯示板（12/16 南屯實測）**：4 行 × 4 個中文字；第 1 行是顯示板自己的時鐘（輪播日期時間、時間不準，原廠對時方法待問廠商），
    第 2–4 行出廠字「壹車壹杆／減速慢行／車牌識別」。**相機 RS485-1 必須設「透傳」**（原本「字幕控制」時送不到）；兩台已改，
    `ParkDodo.Edge.exe display <相機IP> 2 測試成功` 兩台都顯示成功（繁體正常）。
    後台「場站 › 顯示板文字」設定第 2–4 行（{車牌}{金額}{剩餘}）、月租保留（業主：17:30–隔天 08:00，保留格數待定）、
    滿位不開閘（業主要不開；**預設關**，等出口雷達「已通過」實車確認場內車數準確後再開）。PR #59 已合併、正式站已部署。
  - 出口相機日誌（12/16 業主提供，型號 ECV87-V5001C-TW、韌體 20260911）：車停在相機前約**每 20 秒重報同一車牌**（工控機改用 30 秒滑動視窗，PR #60 已合併）；
    相機「雲端連線（WebRTC）」網頁沒有關閉選項，但相機閘道是 IPC、IPC 不轉送，實際連不出去，**不用處理**；12/15 下午調整角度前曾辨識到遠處路過車輛（車牌寬度約 60），調整後正常。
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
- **即時影像改用 RTSP（12/16，PR #61＋#63 已合併）**：工控機用 FFmpeg 取相機 RTSP 畫面（不觸發辨識）；`rtsp-password` 存密碼（DPAPI 加密，本機）、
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

## 十、目前進度與下一步（12/17 01:30 交接）
### 南屯現況
- **IPC 程式**：目前是 12/16 02:33 的版本（含 LED 顯示板 #59），仍是**模擬模式**（simulate=true），後台「即時監控」顯示 SIM CAMERA。
  最新可下載版本：Actions「工控機程式」12/16 17:25（UTC）綠勾那次（含 #60 重複辨識、#61 RTSP、#63）。業主已下載、尚未換上。
- **入口相機 57.100 辨識已調好（12/16 晚）**：觸發方式「視頻觸發」、方向「從上到下」；藍色「識別區域」已拉大到畫面底部，
  實測車開過來會自動「視頻觸發」，車牌寬度約 185。高級參數（車牌寬度 60–600、相同車牌間隔 20 秒）不用改。
- ⚠️ **暫時設定，正式模式前必須改回**：57.100 黑白名單「白名單」與「其他車」都設成「自動開閘 OUT1」，白名單裡有 1 筆業主自己的車。
  切正式模式前：兩項改回「不開閘」、刪除白名單；56.100 出口也要檢查。
- ⚠️ **柵欄能否被相機打開未確認**：業主 12/16 晚車在入口開不了。H02 照片疑似相機藍線接在「STOP」（第 3 孔）而非「12V」（第 4 孔），
  已建議問廠商；另有一條咖啡＋黑色線未接。之前相機日誌顯示 12/15 有送出開閘訊號（ioOut），但沒確認柵欄有動。
- ⚠️ **雷達只接 H02 的 VEHICLE DETECTOR，沒接相機 ALARM IN**：工控機收不到「已通過」，場內車數不準（滿位不開閘維持關）。
  方案 A：雷達訊號也接相機 IN1＋G（可能要加 12V 繼電器，待廠商確認）；方案 B：程式以「出口開閘後同車未再出現」推定離場。
- **RTSP**：兩台相機 RTSP 已啟用並改密碼。待做：下載 FFmpeg（gyan.dev release essentials，只放 bin\ffmpeg.exe 到 D:\Parkdodo\Edge）、
  `rtsp-password`、`rtsp-test 192.168.56.100`（回報結果；路徑未知）。
- 南屯總車位 15 格：PR #62 已合併；業主要在後台「顯示板文字」頁改總車位 15、填月租保留格數（正式站需部署 #62 之後的版本，部署狀態待確認）。
- 沙鹿 IPC 預計 12/22（週二）到現場。

### 下一步（照順序，一次一件）
1. IPC 換新 exe（D:\Parkdodo\Edge，只換 ParkDodo.Edge.exe；先 Stop-ScheduledTask、備份舊檔、Copy、Start-ScheduledTask，同 12/16 凌晨）。
2. 確認柵欄能開：相機網頁按「開門」看柵欄是否升起；不行就請廠商修接線（藍線）。
3. 相機黑白名單改回「不開閘」、刪白名單；客戶端工具用完按「退出」。
4. settings.json 改 simulate=false（先唯讀查看，再修改），重啟，看日誌確認兩台相機連上，相機客戶端狀態由「脫機」變連線。
5. 實車測試：進場開閘＋顯示板 → 掃碼付款 → 出場開閘；後台紀錄、照片。
6. RTSP 測試（FFmpeg、rtsp-password、rtsp-test）。
7. 雷達「已通過」接線（問廠商）→ 之後才開滿位不開閘。
- 其他未完：TapPay 付款「確認中」問題（需 Cloud Run 日誌 `tappay query`）、TapPay 正式商家、Apple/Google Pay 商家 ID、
  後台帳號＋兩步驟驗證啟用、電子發票（TapPay 下光貿手動開立？待業主決定）、FK 顯示板時鐘對時（問廠商）。


## 十一、12/21 交接（12/17 之後的變動）
### 繳費頁（pay.parkdodo.tw）
- **單一入口、不分南屯沙鹿**（12/17 業主決定）：輸入車牌一次查兩站；完整車牌唯一→直接付款；只打數字→看照片選車（車牌部分遮蔽）。
- 新設計（設計稿 https://claude.ai/artifact/M8ETG4bPRACGmKryg41sXd）：金額保留倒數、入場時間、電子發票四分頁（手機條碼／統編／愛心捐贈／Email）、完成頁大字離場時間＋客服電話。
- 認車照片用**整張入場照片**（業主 12/18 決定，縮 720px）。工控機另會送車牌位置 plateRect，雲端可裁車頭照（備用）。
- 付款步驟（PR #78）：付款金額卡、LINE Pay／街口整列按鈕、信用卡欄位同款樣式。
### 金流 TapPay（目前仍是**測試環境**，不會真的扣款）
- 「確認中」的原因已修（PR #73）：Record API 回 status 2「End of list」時仍有交易紀錄。
- **固定對外 IP `35.185.169.211`**（Cloud NAT，`scripts/gcp-static-egress.sh`，12/19 已套用）：TapPay 後台 IP 限制、光貿允許 IP 都填這個。TapPay 正式環境應只留 `35.185.169.211/32`。
- LINE Pay、街口已串好（PR #74、#77）：測試環境自動用 TapPay 測試商家 62171653_LINEPAY／62171653_JKOPAY（PR #75）。12/21 LINE Pay 測試付款成功。
  街口測試環境用正式版街口 App 會「查無訂單」（測試訂單在街口 UAT），屬正常。
- **正式收款還差**：①TapPay 信用卡正式商家（收單銀行）②LINE Pay：現有帳號 4HIT_62171653.PS 是 POS／收款碼，後台沒有「開發者工具」，要請 LINE Pay 加開線上付款，才能拿 Channel ID／Secret 填到 TapPay
  ③街口：線上店舖 Store ID 填到 TapPay 正式環境測試回「Store not found」，待街口確認啟用並設定由 TapPay 串接 ④正式金鑰、Merchant ID 設進系統（GitHub Variables：PROD_TAPPAY_*，見 docs/tappay.md）⑤真卡小額付款＋退款。
### 電子發票（光貿 amego）
- TapPay 付款入帳後自動呼叫光貿 F0401 開立（PR #72，`src/lib/einvoice/`），失敗每分鐘重試、重試前先查詢不重複開。
- 測試付款開在**光貿測試公司**（12345678）：12/19 已實測開出 AE30071654（捐贈 919、停車費 520）。
- 光貿沙鹿（61082892）已開通、字軌 11–12 月 HZ、1–2 月 KZ 已匯入；**南屯（61079159）光貿尚未啟用**。
- 正式開立：`bash scripts/gcp-amego-keys.sh parkdodo-prod-tw`（業主自己輸入兩站 App Key）→ GitHub Variables `PROD_AMEGO_SECRETS=on` → 部署。
### 已知問題（正式上線前要修）
- 付款完成頁「請在幾點前離場」只給 **10 分鐘**（規定 15 分鐘）：資料庫費率版本的 exitGraceMinutes 可能還是舊值。
- 後台「人工補登入場」的金額試算顯示 30 元，實際收費 20 元（試算用錯費率）。
- 後台登入 12 小時到期；Mac Chrome 曾出現 404（伺服器沒有紀錄，是瀏覽器暫存/舊網址），手機正常。
### 測試車（後台補登，可刪）
- TST-0030（LINE Pay 付款完成）、TST-0031（街口測試、未付）、TEST-1122、TST-0001。

## 十二、沙鹿裝機清單（12/22，裝完要上線）
⚠️ **金流仍是 TapPay 測試環境**：車主付款不會真的扣款，但柵欄會照開。正式收款前，場內**不要貼繳費 QR Code**，或由業主決定上線初期怎麼收費。
**出發前（業主）**
1. Actions「工控機程式」最新綠勾（f01a087，12/18 17:24）下載 `ParkDodo.Edge-win-x64`，連同 ffmpeg.exe 放 USB。
2. 維護筆電帶 ICE 客戶端（相機設定工具），IPC 不裝。
**現場（一次一件，比照南屯 §三）**
1. 網路：入口相機 → IPC 一個網孔、出口相機 → 另一個網孔（直接插，不用交換器），**在網孔貼標籤**。
   IPC：入口網卡 192.168.57.200、出口網卡 192.168.56.200（只設 IP／遮罩 255.255.255.0，不設閘道）；上網那張 DHCP。
   若現場路由器也是 57.x／56.x 網段要改相機網段，**IPC 上不可留暫時號碼**。
2. 相機 IP（相機網頁 `http://<IP>:8000`，右下 IP 旁「修改」）：入口 192.168.57.100（閘道 57.200）、出口 192.168.56.100（閘道 56.200）。從 IPC `ping` 兩台都通。
3. 相機設定（`docs/ice-camera-checklist.md`）：觸發方式「視頻觸發」、方向「從上到下」（只辨識駛近的車）、藍色識別區域拉到畫面底部；
   **黑白名單：白名單與其他車都「不開閘」**（由 IPC 控制，不要像南屯暫時設自動開閘）；關閉相機自動送字／自動語音；**RS485-1 設「透傳」**；「OUT2 映射 OUT1」關閉。
4. 柵欄：先在相機網頁按「開門」確認柵欄會升起（**現場要有人看著**）；H02 接線：相機 O1+ → UP、O1- → **12V（第 4 孔）**；雷達 → VEHICLE DETECTOR。關閘、雷達「已通過」先問廠商。
5. LED 顯示板：`ParkDodo.Edge.exe display 192.168.57.100 2 測試成功`、出口 56.100 同樣，看到繁體字即成功。
6. 換 exe：`Stop-ScheduledTask "ParkDodo Edge"` → 備份舊 `D:\Parkdodo\Edge\ParkDodo.Edge.exe` → 複製新檔 → `Start-ScheduledTask "ParkDodo Edge"`。
7. settings.json（`D:\Parkdodo\Edge`）：先唯讀看站代號 TXG002、兩台相機 IP；確認後 `simulate` 改 false，重啟排程，看 `C:\ProgramData\ParkDodo\Edge\logs` 兩台相機都連上。
8. 後台：「即時監控」沙鹿工控機在線；「場站 › 顯示板文字」總車位（沙鹿約 30，業主確認）、月租保留。
9. 實車：入口辨識→開閘＋顯示板 → 手機 pay.parkdodo.tw 付款（測試環境）→ 出口辨識→開閘；後台「車輛進出紀錄」有照片。
10. RTSP（可之後再做）：`rtsp-password`、`rtsp-test 192.168.56.100`。

## 十三、沙鹿裝機進度（12/23 晚，業主回去後繼續）
- 網路（已完成、實測 ping 通）：Ethernet 4＝上網（DHCP 192.168.0.227，現場路由器 192.168.0.x）；
  **Ethernet 2＝入口相機**（IPC 192.168.57.200 → 相機 57.100，原出廠 55.100）；**Ethernet 3＝出口相機**（IPC 56.200 → 相機 56.100，原為 192.168.7.20，IPC 偵測不到，改用 Mac 加暫時號碼進網頁改）。
  ⚠️ 待確認 IPC 上已清掉暫時號碼（55.201/55.202/1.201/1.202/7.201）。Mac en8 的 7.201 也要移除。
- 兩台相機設定已做（視頻觸發、從上到下、黑白名單不開閘、RS485-1 透傳、關自動送字/語音、OUT2 映射關）。
- **沙鹿是兩部柵欄機**（入口、出口各一）。相機接線：藍 O1+→H02 12V、白 O1-→UP、棕 O2+→12V、黑 O2-→DOWN。
  相機網頁「開門」實測：入口只開入口、出口只開出口（12/23 22:50）。遙控器也可升降。
- LED 顯示板：兩台 `display <IP> 2 測試成功` 正常。
- **IPC 程式仍是 11/13 舊版（64 位元）、simulate=true**。下一步：換 12/18 f01a087 的 win-x86 exe（業主 Mac 已從 GitHub 下載 zip）
  ＋換 32 位元中文版 ICE DLL 7 個（ice_ipcsdk.dll、ice_decode.dll、avutil-52.dll、swscale-2.dll、zlibwapi.dll、draw.dll、draw.ini；
  從南屯 IPC 或中文版客戶端安裝資料夾複製）→ settings.json 確認 TXG002／相機 IP → simulate=false → 實車測試。
- 本對話連的是業主 Mac，不是沙鹿 IPC；沙鹿 IPC 若裝 Claude 桌面版可直接操作。

## 十四、12/24 凌晨補充（沙鹿換裝與 LED 排查）
- **沙鹿 IPC 已換 12/18 win-x86 程式＋ICE 中文版 32 位元 DLL（1.1.1.101）**，與南屯檔案 MD5 完全相同；舊 64 位元檔備份在 `D:\Parkdodo\Edge\backup-x64-20261224`。
  程式執行中、後台兩車道「工控機在線」、settings 站點 TXG002、相機 57.100／56.100、費率 rolling_12h、離場寬限 15 分、總車位 30。仍 **simulate=true**。
- **RTSP**：沙鹿 ffmpeg.exe 已放、rtsp-test 兩台成功（rtspPath=""）；南屯 rtsp-test 兩台也成功，**南屯後台即時畫面已出現真畫面**。
  沙鹿相機 RTSP 仍是出廠密碼，要改並重跑 `rtsp-password`。模擬模式下後台只顯示 SIM CAMERA（程式設計如此），改正式模式才會出真畫面。
- **LED（未解決）**：`display` 回報「已送出」但顯示板沒變（以入口相機 RTSP 畫面右側可見的顯示板確認）。
  已發現並修正：沙鹿兩台相機 RS485-1 原為「字幕控制」，**12/24 01:14 改為「透傳控制」**（9600、無校驗、1 停止位）；改後仍未出字（未重開相機、未重新確認儲存）。
  ⚠️ 12/17 換中文版 DLL 後，**兩站都沒驗證過送字**（南屯 12/16 出字成功用的是英文 64 位元 DLL）。下一步：重開相機網頁確認透傳已存；試 `--addr`；
  南屯出口相機畫面左側拍得到顯示板，可用南屯比對中文版 vs `backup-x64-20261217` 英文版送字，判斷是 DLL 還是沙鹿現場。
  昨晚 22:53「顯示正常」那次是 11/13 舊程式（沒有 display 指令），**不算成功**。
- **操作方式教訓**：本對話綁在業主 Mac，從 IPC 送訊息也不會改綁；透過 Mac 遠端桌面（Windows App）操作 IPC 不穩（打字變亂碼、剪貼簿時有時無、點擊被拒）。
  **要直接操作 IPC，請在該 IPC 的 Claude 桌面版開新對話**（南屯即如此）。
- 安全：沙鹿兩部柵欄各自獨立（相機網頁開門實測正常）；未切正式模式。業主同意開閘測試（會自動關），但要先看得到車道畫面。

## 十五、12/24 白天～晚上（PR #84–#93）
### 金流 TapPay（正式環境已上線：信用卡商家 tppf_62171653_5808001）
- **街口正式商家 62171653_00001**（TW_JKO_PAY，業主 12/24 建立；街口 Store ID 已更新）：deploy-prod.yml 預設 TAPPAY_WALLETS=jkopay、TAPPAY_MERCHANT_ID_JKOPAY=62171653_00001（PR #85）。尚未做真實 20 元街口測試。
- **每日對帳＋退款連動發票（PR #84，部署 #32）**：每天台北 13:30 後 cron 比對 TapPay 近 3 天交易，偵測退款 → 訂單改 refunded／partially_refunded → 發票全額同期作廢（f0501）或折讓（g0401），寄報告到 service@；後台「電子發票」頁有「TapPay 每日對帳」與「立即對帳」。⚠️ f0501／g0401 尚未對真光貿實送過（g0401 欄位依文件推定）。
- **LINE Pay 線上付款**：業主 12/24 申請中；開通後把 TapPay 正式 LINE Pay 商家 ID 設 PROD_TAPPAY_MERCHANT_ID_LINEPAY、PROD_TAPPAY_WALLETS 加 linepay，部署即出現（官方圖示已放好）。
- **Apple Pay（走 TapPay 代申請，不需 Apple 開發者帳號）**：12/24 TapPay Portal「支付管理 → Apple Pay On The Web」已登記 pay.parkdodo.tw，取得 TapPay 商家識別碼（非 merchant. 開頭，Portal 可查）；
  驗證檔在 public/.well-known/apple-developer-merchantid-domain-association（PR #92，部署 #38）；middleware 開放 /.well-known/（PR #91）；程式接受 TapPay 識別碼（PR #93，**尚未部署**）。
  **正式環境待辦**：業主聯絡 TapPay 客服 →「開通設置 → Apple Pay on The Web」送審（**先問費用，勾收費聲明即開始計費**）→ 通過後設 PROD_TAPPAY_APPLE_MERCHANT_ID、PROD_TAPPAY_WALLETS=jkopay,applepay → 部署。審核通過前不要開（按鈕會出現但付不了）。
- 測試付款 TST-0032（南屯 20 元真卡）刻意不退款；其發票待南屯光貿開通後補開，不要標「不開立」。
### 電子發票（光貿）
- **沙鹿正式開立已啟用**：Secret Manager amego-keys 已存沙鹿 61082892 的 App Key（業主 Cloud Shell 執行 gcp-amego-keys.sh）、GitHub Variable PROD_AMEGO_SECRETS=on、部署 #34；
  12/24 20:35 `/api/einvoice/check`：沙鹿「正常」（光貿接受金鑰與 IP 35.185.169.211）、南屯「未啟用」。
- ⚠️ gcp-amego-keys.sh 每次會**整組取代**：南屯開通後要重跑並**兩站金鑰一起輸入**。
### 繳費頁 pay.parkdodo.tw（部署 #35–#37）
- 移除「收費方式」卡片（兩站日後可能不同費率）；免費結果頁不再列「免費時段」。
- **品牌版（業主 12/24「OK 上線」，PR #90）**：深色品牌色塊＋標語「輸入車牌，手機付款，出場不用停／30 秒完成繳費，柵欄自動開啟」、白卡浮起、車牌樣式輸入框、按鈕「查詢停車費」、三步驟、「多元支付」方塊圖示。
- 付款方式圖示：有官方標誌檔就用（public/pay-logos/<key>.svg|png），沒有用品牌色字樣。已放：jkopay.svg（街口官方紅方塊，取自 img.jkos.com.tw）、linepay.png（LINE Pay 官方直式，取自 developers-pay.line.me）。
  只顯示「已開通」的付款方式（provider.methodLabels()），LINE Pay 未開通不會出現。
- 費率聯動（PR #87）：補登試算、繳費頁、官網價目都讀資料庫目前費率（src/lib/billing/publicRate.ts）。
### 後台
- 「場站與設備」頁仍是示範資料（顯示沙鹿「待配對」、南屯 52 格都是假的）；工控機真實狀態看「即時監控」（12/24 20:47 兩站四車道都在線）。改成真實資料列入待辦。
### 其他
- 英文公司名建議：ParkDodo Co., Ltd.（業主未定案）。Google Workspace 不申請（會動到 Gandi 信箱 MX）。
- 繳費 QR Code 圖檔（pay.parkdodo.tw/pay，標示可用付款方式）已做；LINE Pay、街口正式可用前不要印。

## 十六、12/25 晚
- **出場照片**：後台原本一律顯示「沒有照片」，因為結束停車紀錄的是「柵欄打開」事件，照片卻掛在出口「讀到車牌」事件。
  改成找同站同車牌、出場前 30 分鐘內最後一筆有照片的出口讀牌（`exitPhotoUidSql`，排除場內迴轉 just_entered）。不改資料，舊紀錄 90 天內有上傳照片的也會出現。
- **沙鹿 IPC**：`minConfidence` 0.7 → 0.2（備份 settings.json.bak-20261225-2045）；兩台相機讀對的車牌信心值只有 24～27%，原本出口全被擋。
  入口、出口 LED 出字與車牌顯示已由業主現場確認。相機「字幕機模式」仍是「離線啟用」：網頁存檔跳「只允許數字」，待問廠商。
  出口相機 12/25 斷線 23 次（入口 0 次），待廠商查網路線、接頭、供電。收費車輛的完整進出流程尚未實測。

## 十七、12/28 晚（南屯光貿開通）
- **南屯（61079159）光貿 12/28 開通**：GitHub Variable `PROD_EINVOICE_SITES=TXG001,TXG002`；12/28 22:49 `/api/einvoice/check` 兩站都「正常」。光貿目前**不限制 IP**（之後建議請光貿限制為 35.185.169.211）。
- 南屯第一次存的 App Key 混進多餘字元（長度 30，應為 20），12/24 起待開的發票試滿 8 次變成「開立失敗」（光貿 16 簽名錯誤）。
  ⚠️ `gcp-amego-keys.sh` 不檢查對錯；業主 Cloud Shell 有 `~/amego_fix.py`（先向光貿查詢驗證、正確才存），之後換金鑰用它。
- **後台「發票待開」加「重新開立」**（單筆／整批）：失敗 → 改回待開，由每分鐘排程送出（每分鐘 10 筆）；重送前先查光貿，只有回 71「查無資料」才開新的。
- 11–12 月字軌只到 12/31，失敗的要在那之前補開。TST-0032 已不在待開清單（業主表示標過「不開立」）；若維持不開立，20 元要退款。
