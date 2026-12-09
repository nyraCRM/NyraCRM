import { getIntegrationCredential } from "@/lib/integrations/credentials";

type MoneyAmount = { value: number; currency: string };
type Total = {
  value: number | null;
  rateTimestamp: string | null;
  conversionError: "unconfigured" | "unavailable" | null;
};

export async function totalInCurrency(amounts: MoneyAmount[], currency: string): Promise<Total> {
  const foreign = [...new Set(amounts.filter((amount) => amount.currency !== currency && amount.value !== 0).map((amount) => amount.currency))];
  if (!foreign.length) {
    return { value: amounts.reduce((sum, amount) => sum + amount.value, 0), rateTimestamp: null, conversionError: null };
  }

  const key = await getIntegrationCredential("XE_API_KEY");
  if (!key) return { value: null, rateTimestamp: null, conversionError: "unconfigured" };

  try {
    const url = new URL("https://xecdapi.xe.com/v1/convert_from.json/");
    url.search = new URLSearchParams({ from: currency, to: foreign.join(","), amount: "1" }).toString();
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error("Xe request failed");
    const result = await response.json() as {
      from: string;
      timestamp: string;
      to: { quotecurrency: string; mid: number }[];
    };
    const timestamp = new Date(result.timestamp);
    if (result.from !== currency || !Number.isFinite(timestamp.getTime())) throw new Error("Invalid Xe response");
    const rates = new Map(result.to.map((rate) => [rate.quotecurrency, rate.mid]));
    let total = 0;
    for (const amount of amounts) {
      if (!amount.value) continue;
      const rate = amount.currency === currency ? 1 : rates.get(amount.currency);
      if (rate === undefined || !Number.isFinite(rate) || rate <= 0) throw new Error("Missing Xe rate");
      total += amount.value / rate;
    }
    return { value: total, rateTimestamp: timestamp.toISOString(), conversionError: null };
  } catch {
    return { value: null, rateTimestamp: null, conversionError: "unavailable" };
  }
}

export function xeRateLabel(total: Total): string | null {
  if (total.conversionError === "unconfigured") return "Connect Xe to convert mixed currencies.";
  if (total.conversionError === "unavailable") return "Xe exchange rates are unavailable.";
  if (total.rateTimestamp) return `Xe rate as of ${total.rateTimestamp.slice(0, 16).replace("T", " ")} UTC`;
  return null;
}
