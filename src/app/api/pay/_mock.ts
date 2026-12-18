// 沒有雲端資料庫時（本機開發）：繳費頁用的示範報價。進場 1 小時 25 分、每 30 分鐘 20 元。
// 只打數字 → 回 3 台示範候選車（沒有照片），方便看「選車」畫面。
const g = globalThis as unknown as { __pdMockQuotes?: Map<string, { plate: string; amount: number; expiresAt: number }> };
g.__pdMockQuotes ??= new Map();

const MOCK_SITE = "台中南屯停車場";

export function mockQuote(plate: string) {
  const minutes = 85;
  const amount = Math.ceil(minutes / 30) * 20;
  const quoteId = crypto.randomUUID();
  const expiresAt = Date.now() + 10 * 60_000;
  g.__pdMockQuotes!.set(quoteId, { plate, amount, expiresAt });
  return { kind: "pay" as const, quoteId, plate, siteName: MOCK_SITE, entryAt: new Date(Date.now() - minutes * 60_000).toISOString(), minutes, amount,
    expiresAt: new Date(expiresAt).toISOString(), overstay: false, mock: true, photo: null };
}

export function mockSearch(input: string) {
  const q = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^\d{3,4}$/.test(q)) return mockQuote(q.replace(/^([A-Z]+)(\d+)$/, "$1-$2"));
  const now = Date.now();
  const candidates = ["A**", "X**", "A**"].map((p, i) => ({
    ref: `mock-${i + 1}`, plate: `${p}-${q}`, entryAt: new Date(now - (85 + i * 40) * 60_000).toISOString(), minutes: 85 + i * 40, photo: null,
  }));
  return { kind: "choose" as const, siteName: "", mode: "digits" as const, candidates };
}

export const mockQuoteValid = (id: string) => (g.__pdMockQuotes!.get(id)?.expiresAt ?? 0) > Date.now();
