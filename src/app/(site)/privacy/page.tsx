import type { Metadata } from "next";
import { activeProvider } from "@/lib/payments/provider";
import { COMPANY } from "@/lib/siteContent";

export const metadata: Metadata = { title: "隱私權政策" };
// 金流服務商依環境設定（PAYMENT_PROVIDER）顯示，所以每次讀取時產生
export const dynamic = "force-dynamic";

export default function PrivacyPage() {
  return (
    <article className="site-wrap site-doc">
      <h1>隱私權政策</h1>
      <p className="date">公告日期：{COMPANY.policyDate}</p>
      <p>
        {COMPANY.name}（以下稱「本公司」）依個人資料保護法，說明本公司經營之停車場、網站與繳費服務（以下稱「本服務」）
        如何蒐集、處理及利用你的個人資料。
      </p>

      <h2>一、蒐集的資料</h2>
      <ul>
        <li>車輛資料：車牌號碼、進出場時間、出入口攝影機拍攝的車牌與車頭照片。</li>
        <li>付款資料：付款金額、付款方式、交易編號。信用卡卡號由{activeProvider().label}處理，本公司不會取得或保存。</li>
        <li>發票資料：手機條碼載具、捐贈碼、公司統一編號與抬頭、收件 Email。</li>
        <li>會員資料：你選擇加入會員時提供的手機號碼、Email，或 LINE、Google 帳號的名稱與識別碼，以及你登記的車牌。</li>
        <li>聯絡資料：你來信或登記月租時提供的姓名、電話、Email 與內容。</li>
        <li>技術資料：為維護系統安全與運作所需的連線紀錄（例如 IP 位址、時間）。</li>
      </ul>

      <h2>二、蒐集目的</h2>
      <p>停車場管理與計費、收款與開立電子發票、出場放行、會員與月租服務、客服與爭議處理、系統安全與維護，以及依法令保存紀錄。</p>

      <h2>三、利用期間、地區、對象與方式</h2>
      <ul>
        <li>期間：車牌照片保存 90 天後自動刪除；交易與發票紀錄依稅法及商業會計法規定保存；會員資料保存至你申請刪除或停止服務為止。</li>
        <li>地區：資料存放於 Google Cloud 台灣機房（asia-east1）。</li>
        <li>對象：本公司；為完成服務所需的受託廠商，包括金流服務商（{activeProvider().label}）、電子發票加值服務中心、雲端服務商；以及依法令要求的主管機關。</li>
        <li>方式：以電腦與網路處理，並採取存取控管、加密傳輸等保護措施。</li>
      </ul>

      <h2>四、你的權利</h2>
      <p>
        你可以就你的個人資料向本公司請求查詢或閱覽、製給複製本、補充或更正、停止蒐集處理或利用、刪除。
        請寄信至 {COMPANY.email}，本公司確認身分後依法處理。依法令或為履行契約必須保存的資料（例如交易與發票紀錄），在保存期間內無法刪除。
      </p>

      <h2>五、不提供資料的影響</h2>
      <p>不提供車牌與付款資料，將無法完成停車計費與出場；不提供發票資料，本公司將依法開立一般電子發票。</p>

      <h2>六、Cookie</h2>
      <p>本服務僅使用維持登入與記住你的發票選擇所需的 Cookie 或瀏覽器儲存，不用於廣告追蹤。</p>

      <h2>七、政策修訂</h2>
      <p>本政策修訂時會公告於本網站。聯絡窗口：{COMPANY.name}，{COMPANY.address}，{COMPANY.email}。</p>
    </article>
  );
}
