import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { listDeliveries, type Delivery } from "@/lib/producao.functions";
import { listPlotTappingSummary, type PlotTappingSummary } from "@/lib/talhoes.functions";

// Produtividade da fazenda em kg por árvore no período escolhido no resumo.
// - Árvores: soma das árvores previstas para sangria nos talhões da fazenda
//   (vínculos sangrador × tabela, mais as árvores ainda sem sangrador).
// - Realizado: peso líquido (kg) das entregas de produção do período.
// - Previsto: valor "Prevista: N kg" que o app grava na observação da entrega.

const PREVISTA_RE = /Prevista:\s*([\d.,]+)\s*kg/i;

function parseKg(value: string) {
  // "1.234,5" → 1234.5 ; "32,5" → 32.5 ; "32.5" → 32.5
  const normalized = value.includes(",") ? value.replace(/\./g, "").replace(",", ".") : value;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : 0;
}

function plannedKg(delivery: Delivery) {
  const match = PREVISTA_RE.exec(delivery.notes ?? "");
  return match ? parseKg(match[1]) : 0;
}

const fmtPerTree = (v: number | null) =>
  v == null ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const fmtKg = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

export function FarmProductivityCard({
  companyId, farmId, from, to, periodLabel,
}: {
  companyId: string;
  farmId: string;
  from: string;
  to: string;
  periodLabel: string;
}) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<{ trees: number; plannedKg: number; realizedKg: number; deliveries: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      listDeliveries(companyId, { farmId, from, to }).catch(() => [] as Delivery[]),
      listPlotTappingSummary(companyId, farmId).catch(() => [] as PlotTappingSummary[]),
    ])
      .then(([deliveries, plots]) => {
        if (cancelled) return;
        const list = Array.isArray(deliveries) ? deliveries : [];
        const inPeriod = list.filter((d) => {
          const day = String(d.deliveryDate ?? "").slice(0, 10);
          return day >= from && day <= to;
        });
        setData({
          trees: (Array.isArray(plots) ? plots : []).reduce((sum, p) => sum + (p.plannedTreeCount ?? 0), 0),
          plannedKg: inPeriod.reduce((sum, d) => sum + plannedKg(d), 0),
          realizedKg: inPeriod.reduce((sum, d) => sum + (Number(d.netWeightKg) || 0), 0),
          deliveries: inPeriod.length,
        });
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [companyId, farmId, from, to]);

  const trees = data?.trees ?? 0;
  const plannedPerTree = data && trees > 0 ? data.plannedKg / trees : null;
  const realizedPerTree = data && trees > 0 ? data.realizedKg / trees : null;
  const pct = data && data.plannedKg > 0 ? Math.round((data.realizedKg / data.plannedKg) * 100) : null;

  return (
    <div className="rounded-2xl border border-border/60 bg-card px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[10px] font-bold uppercase text-muted-foreground">Produtividade média kg/árvore</div>
          <div className="text-[10px] text-muted-foreground">{periodLabel}</div>
        </div>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
      </div>
      <div className="mt-1 text-2xl font-bold text-primary">{fmtPerTree(realizedPerTree)}</div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-secondary/60 px-3 py-2">
          <div className="text-[10px] uppercase text-muted-foreground">Previsto kg/árvore</div>
          <div className="text-base font-semibold">{fmtPerTree(plannedPerTree)}</div>
          <div className="text-[10px] text-muted-foreground">{data ? `${fmtKg(data.plannedKg)} kg` : "—"}</div>
        </div>
        <div className="rounded-xl bg-secondary/60 px-3 py-2">
          <div className="text-[10px] uppercase text-muted-foreground">Realizado kg/árvore</div>
          <div className="text-base font-semibold text-primary">{fmtPerTree(realizedPerTree)}</div>
          <div className="text-[10px] text-muted-foreground">
            {data ? `${fmtKg(data.realizedKg)} kg${pct != null ? ` · ${pct}% do previsto` : ""}` : "—"}
          </div>
        </div>
      </div>
      <p className="mt-2 text-[10px] text-muted-foreground">
        {data
          ? trees > 0
            ? `${trees.toLocaleString("pt-BR")} árvores em sangria · ${data.deliveries} entrega(s) no período`
            : "Sem árvores vinculadas às tabelas dos sangradores desta fazenda."
          : ""}
      </p>
    </div>
  );
}
