import { LemlistRecordsPage } from "@/components/crm/lemlist/RecordsPage";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lemlist companies — Nyra" };

export default async function LemlistCompaniesPage({ searchParams }: { searchParams: Promise<{ q?: string; list?: string; offset?: string }> }) {
  return <LemlistRecordsPage entity="companies" sp={await searchParams} />;
}
