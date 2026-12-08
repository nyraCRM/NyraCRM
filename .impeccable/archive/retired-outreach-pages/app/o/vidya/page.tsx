import { Hero, Sep } from "@/components/crm/primitives";
import LiveDiscovery from "@/components/coach/LiveDiscovery";

export const metadata = { title: "Vidya · Live discovery — Nyra" };

export default function VidyaPage() {
  return (
    <div className="fill-page">
      <Hero
        eyebrow={<>Vidya <Sep /> live discovery coach</>}
        lead="Coach the call."
        res="Close the gaps."
        stats="A live transcript, scored against your discovery framework in real time. Gaps are flagged before you wrap."
      />
      <div style={{ height: 20 }} />
      <LiveDiscovery />
    </div>
  );
}
