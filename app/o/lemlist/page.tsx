import { LemlistRecordsPage, type SP } from "@/components/crm/lemlist/RecordsPage";

/* Lemlist CRM — contacts (Phase 7 of docs/lemlist-parity.md). */

export const dynamic = "force-dynamic";
export const metadata = { title: "Lemlist contacts — Nyra" };

export default async function LemlistContactsPage({ searchParams }: { searchParams: Promise<SP> }) {
  return <LemlistRecordsPage entity="contacts" sp={await searchParams} />;
}
