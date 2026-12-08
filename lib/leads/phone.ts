/* Phone normalization — every phone number we store (CSV import, Lemlist import, manual entry)
   goes through this so the dialer/SMS drawer always has a dialable E.164 number (+14155551234,
   +442071838750, ...). Twilio's Voice/Messaging APIs require E.164; a malformed number just fails
   silently at call time, so normalizing on write is cheaper than debugging it on dial. */
import { parsePhoneNumberWithError, type CountryCode } from "libphonenumber-js";

/** Default country to assume for a bare national number with no + / country code (e.g. lemlist
 *  or a CSV exported from a US-run tool often drops the leading "1"). Adjust if the team's lead
 *  base skews to a different country. */
const DEFAULT_COUNTRY: CountryCode = "US";

/** Normalize a raw phone string to E.164 (+<countrycode><number>). Returns null for empty/
 *  unparseable input rather than throwing — callers treat "couldn't normalize" as "no phone",
 *  not an import failure. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = parsePhoneNumberWithError(trimmed, DEFAULT_COUNTRY);
    return parsed.isValid() ? parsed.number : null;
  } catch {
    return null;
  }
}

/** Human-friendly display format, e.g. "+1 415 555 1234". Falls back to the raw E.164 string if
 *  it can't be re-parsed (should be rare since it's normalized on write). */
export function formatPhoneDisplay(e164: string | null | undefined): string | null {
  if (!e164) return null;
  try {
    return parsePhoneNumberWithError(e164).formatInternational();
  } catch {
    return e164;
  }
}
