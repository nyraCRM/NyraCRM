import Link from "next/link";
import { Icon } from "@/components/crm/icons";

export const metadata = {
  title: "Not found — Nyra",
};

export default function NotFound() {
  return (
    <div className="soonwrap">
      <span className="badge-soon">404 · Off the map</span>
      <div className="ic">
        <Icon name="target" />
      </div>
      <h1>Nothing lives here.</h1>
      <p>
        That page is not part of Nyra CRM — it may have moved, or it belongs to a mode that
        is not built yet.
      </p>
      <Link href="/o" className="backlink">
        <Icon name="arrowleft" />
        Back to Outreach
      </Link>
    </div>
  );
}
