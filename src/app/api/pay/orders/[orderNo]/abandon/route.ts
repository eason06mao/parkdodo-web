import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/db";
import { abandonWalletAttempt } from "@/lib/payments/parking";

// POST：車主放棄沒付完的街口／LINE Pay，改用其他方式付款。
// 回傳 result：released（可以重新付款）、paid（其實已付款）、not_wallet（信用卡驗證中，不能放棄）、check_failed（暫時查不到，請稍候）
export async function POST(_req: Request, { params }: { params: Promise<{ orderNo: string }> }) {
  const { orderNo } = await params;
  if (!dbConfigured()) return NextResponse.json({ result: "released" });
  try {
    const result = await abandonWalletAttempt(orderNo);
    if (result === "not_found") return NextResponse.json({ result }, { status: 404 });
    return NextResponse.json({ result }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[pay abandon]", e);
    return NextResponse.json({ result: "check_failed" }, { status: 500 });
  }
}
