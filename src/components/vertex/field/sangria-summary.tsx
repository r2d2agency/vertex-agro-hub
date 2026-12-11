import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Loader2, ChevronRight, ChevronLeft, Search, UserRound } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { type FieldMe, type FieldTapper, listFieldTappers, listFieldTappingTables, type FieldTappingTable, listFieldTapperTables, type FieldTapperTable } from "@/lib/field.functions";
import { toast } from "sonner";
import { END_PERIODS, listTappingRecords, listTappingTasks, type TappingRecord, type TappingTask } from "@/lib/sangrias.functions";
import { getLocalIsoDate, monthLabel } from "@/lib/date-utils";
import { listOccurrences, type Occurrence } from "@/lib/ocorrencias.functions";

// Resumo de sangrias compartilhado entre o app do monitor (todas as fazendas
// atribuídas) e o painel do consultor (fazenda selecionada).

type SangriaCategory = "possible" | "remaining" | "done" | "overdue" | "rain" | "early" | "replacement";
// Um "dia-sangrador": a mesma pessoa pode aparecer em mais de um balde
// no mesmo período, com um item por dia trabalhado. No modo diário o
// período tem 1 dia, então o comportamento é idêntico ao anterior.
type SangriaDay = {
  tapper: FieldTapper;
  farmId: string;
  companyId: string;
  date: string;
  records: TappingRecord[];
};
type SangriaSummary = Record<SangriaCategory, SangriaDay[]>;

const CATEGORY_LABEL: Record<SangriaCategory, string> = {
  possible: "Sangrias previstas",
  remaining: "Saldo a realizar",
  done: "Sangrias realizadas",
  overdue: "Atrasadas",
  rain: "Justificada por chuva",
  early: "Adiantamento",
  replacement: "Reposição",
};

// Nomes das tarefas (catálogo por empresa). Uma sangria é classificada pelo
// NOME da tarefa, nunca pelo código: o código varia por empresa e pode nem
// existir. Sem o catálogo carregado, cai no rótulo genérico.
const TASK_LABEL: Record<string, string> = {
  X: "Tabela completa",
  M: "Meia tabela",
  "/": "Tabela adiantada",
  "1": "Reposição",
};

// Rótulo dos cards de prevista que ainda não têm registro. Precisa ser o
// mesmo valor usado no filtro de tarefa, senão o select os esconderia.
const TO_DO_LABEL = "A fazer";

export const PERIOD_OPTIONS = [
  { value: "hoje", label: "Hoje", days: 1 },
  { value: "semana", label: "Últimos 7 dias", days: 7 },
  { value: "quinzena", label: "Últimos 15 dias", days: 15 },
  { value: "mes", label: "Últimos 30 dias", days: 30 },
] as const;

// Períodos do resumo de sangrias. "Ontem" termina no dia anterior e
// "Personalizado" usa as datas escolhidas. Padrão: Hoje.
const SUMMARY_PERIODS = [
  { value: "hoje", label: "Hoje" },
  { value: "ontem", label: "Ontem" },
  { value: "semana", label: "7 dias" },
  { value: "quinzena", label: "15 dias" },
  { value: "mes", label: "30 dias" },
  { value: "custom", label: "Personalizado" },
] as const;
type SummaryPeriod = (typeof SUMMARY_PERIODS)[number]["value"];

function shiftIsoDate(iso: string, days: number) {
  return getLocalIsoDate(new Date(new Date(`${iso}T00:00:00`).getTime() + days * 86400000));
}

function summaryRange(period: SummaryPeriod, customFrom: string, customTo: string) {
  const today = getLocalIsoDate();
  switch (period) {
    case "ontem": { const d = shiftIsoDate(today, -1); return { from: d, to: d, label: "Ontem" }; }
    case "semana": return { from: shiftIsoDate(today, -6), to: today, label: "Últimos 7 dias" };
    case "quinzena": return { from: shiftIsoDate(today, -14), to: today, label: "Últimos 15 dias" };
    case "mes": return { from: shiftIsoDate(today, -29), to: today, label: "Últimos 30 dias" };
    case "custom": {
      const from = customFrom && customTo && customFrom > customTo ? customTo : customFrom || today;
      const to = customFrom && customTo && customFrom > customTo ? customFrom : customTo || today;
      return { from, to, label: `${formatDayDate(from)} a ${formatDayDate(to)}` };
    }
    default: return { from: today, to: today, label: "Hoje" };
  }
}

// Data segura: se o valor for inválido, retorna "" em vez de "Invalid Date".
function safeDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Formata data ISO (YYYY-MM-DD) para exibição, com fallback seguro.
function formatDayDate(date: string | null | undefined): string {
  const d = safeDate(`${date}T00:00:00`);
  return d ? d.toLocaleDateString("pt-BR", { timeZone: "UTC" }) : "";
}


export type SangriaSummaryContext = {
  from: string;
  to: string;
  periodLabel: string;
  /** Sangradores ativos nas fazendas do resumo. */
  tapperCount: number;
};

export function SangriaSummarySection({
  farms,
  title = "Resumo de sangrias",
  children,
}: {
  farms: FieldMe["assignments"];
  title?: string;
  /** Conteúdo extra abaixo dos cards, com o mesmo período selecionado. */
  children?: (ctx: SangriaSummaryContext) => ReactNode;
}) {
  const [sangriaSummary, setSangriaSummary] = useState<SangriaSummary>({ possible: [], remaining: [], done: [], overdue: [], rain: [], early: [], replacement: [] });
  const [rainDaysCount, setRainDaysCount] = useState(0);
  const [tapperCount, setTapperCount] = useState(0);
  // `${companyId}:${code}` → nome da tarefa, para exibir rótulo em vez de código.
  const [taskNames, setTaskNames] = useState<Map<string, string>>(new Map());
  // companyId → (tableId → nome), para mostrar o nome da tabela no detalhe.
  const [tableNames, setTableNames] = useState<Map<string, Map<string, string>>>(new Map());
  // Código da tarefa "adiantada" (para colorir nos diálogos).
  const [earlyCode, setEarlyCode] = useState("/");
  const monthOffset = 0;
  // Padrão: mostrar o dia atual.
  const [period, setPeriod] = useState<SummaryPeriod>("hoje");
  const [customFrom, setCustomFrom] = useState(() => shiftIsoDate(getLocalIsoDate(), -6));
  const [customTo, setCustomTo] = useState(() => getLocalIsoDate());
  const [sangriaDetail, setSangriaDetail] = useState<SangriaCategory | null>(null);
  const [selectedTapper, setSelectedTapper] = useState<SangriaDay | null>(null);
  const farmsKey = farms.map((a) => a.farm.id).join(",");

  const range = summaryRange(period, customFrom, customTo);
  const periodTo = range.to;
  const periodFrom = range.from;

  // Resumo de sangrias do período selecionado (hoje, 7 dias, 15 dias, 30 dias).
  // "Previstas" = sangradores ativos × dias do período (cada sangrador faz 1 sangria/dia).
  // "Realizadas" = dias com registro.
  // "Atrasadas" = previstas que passaram e não foram realizadas.
  // "Justificadas por chuva" = atrasadas com ocorrência de chuva no dia.
  // "Adiantamento" = realizadas com a tarefa de adiantamento do catálogo.
  // "Reposição" = atrasadas que foram realizadas depois (tarefa de reposição).
  // A tarefa vem do catálogo da empresa, nunca do código.
  useEffect(() => {
    if (farms.length === 0) { setTapperCount(0); return; }

    const { from, to } = summaryRange(period, customFrom, customTo);
    const today = getLocalIsoDate();

    let cancelled = false;
    setSangriaSummary({ possible: [], remaining: [], done: [], overdue: [], rain: [], early: [], replacement: [] });
    (async () => {
      try {
        const cids = Array.from(new Set(farms.map((a) => a.farm.companyId)));
        const [recordLists, taskLists, tableLists, tapperLists, occurrenceLists] = await Promise.all([
          // .catch por chamada: uma falha isolada zera só a parte dela, sem
          // derrubar o resumo inteiro. O erro é logado, não escondido.
          Promise.all(farms.map((a) => listTappingRecords(a.farm.companyId, { farmId: a.farm.id, from, to })
            .catch((e) => { console.error("[resumo] sangrias", a.farm.id, e); return [] as TappingRecord[]; }))),
          Promise.all(cids.map((cid) => listTappingTasks(cid)
            .catch((e) => { console.error("[resumo] tarefas", cid, e); return [] as TappingTask[]; }))),
          Promise.all(cids.map((cid) => listFieldTappingTables(cid)
            .catch((e) => { console.error("[resumo] tabelas", cid, e); return [] as FieldTappingTable[]; }))),
          Promise.all(farms.map((a) => listFieldTappers(a.farm.companyId, a.farm.id)
            .catch((e) => { console.error("[resumo] sangradores", a.farm.id, e); return [] as FieldTapper[]; }))),
          // Ocorrências de clima da fazenda no período: uma chuva no dia justifica
          // a sangria não realizada, sem tirá-la do saldo.
          Promise.all(farms.map((a) => listOccurrences(a.farm.companyId, { farmId: a.farm.id, from, to })
            .catch((e) => { console.error("[resumo] ocorrências", a.farm.id, e); return [] as Occurrence[]; }))),
        ]);
        if (cancelled) return;
        // A API pode devolver algo que não é lista (null num 204, ou objeto
        // paginado). Sem isto, um for...of estoura e o resumo inteiro cai.
        const asList = <T,>(value: T[] | unknown): T[] => (Array.isArray(value) ? value : []);
        // Cada etapa degrada em vez de estourar: só os registros alimentam a
        // contagem, então um catálogo malformado não pode zerar a tela. O
        // nome da etapa vai no log, porque "is not iterable" sozinho não diz
        // qual das três respostas quebrou.
        const safe = <T,>(name: string, run: () => T, fallback: T): T => {
          try { return run(); } catch (e) {
            console.error(`[resumo] falha ao montar ${name}:`, e);
            return fallback;
          }
        };
        const records = safe("as sangrias", () => recordLists.flatMap(asList<TappingRecord>), [] as TappingRecord[]);
        const rainDaysByFarm = safe("as chuvas", () => {
          const map = new Map<string, Set<string>>();
          farms.forEach((assignment, index) => {
            const days = new Set<string>();
            for (const occurrence of asList<Occurrence>(occurrenceLists[index])) {
              if (occurrence?.type !== "clima" || !/chuva/i.test(`${occurrence.title ?? ""} ${occurrence.description ?? ""}`)) continue;
              days.add(String(occurrence.date ?? "").slice(0, 10));
            }
            map.set(assignment.farm.id, days);
          });
          return map;
        }, new Map<string, Set<string>>());
        const totalRainDays = safe("os dias de chuva", () => {
          let total = 0;
          for (const days of rainDaysByFarm.values()) total += days.size;
          return total;
        }, 0);
        // Código → nome, do catálogo de cada empresa. É o nome que a UI
        // mostra; o código serve só de chave de junção.
        const catalog = safe("o catalogo de tarefas", () => {
          const map = new Map<string, string>();
          // flatMap já achata: o que sobra é a própria lista de tarefas, não
          // listas de tarefas. Iterar por cima disso quebrava com
          // "is not iterable".
          for (const task of taskLists.flatMap(asList<TappingTask>)) {
            if (task?.code) map.set(`${task.companyId}:${task.code}`, task.label);
          }
          return map;
        }, new Map<string, string>());
        setTaskNames(catalog);
        // Nome → código, só para tarefas ativas. É o que permite classificar
        // "antecipada" pelo nome exibido sem perder o código gravado em
        // `taskExtent` (que a alocação de metade de árvores ainda usa).
        const codeByName = safe("o reverso do catalogo de tarefas", () => {
          const map = new Map<string, string>();
          for (const task of taskLists.flatMap(asList<TappingTask>)) {
            if (task?.active && task?.label) map.set(task.label, task.code);
          }
          return map;
        }, new Map<string, string>());
        // Código da tarefa "adiantada" — o que o monitor chama de
        // "Adiantamento" no resumo. Sem catálogo, cai no código legado.
        const resolvedEarlyCode = safe("o codigo da tarefa de adiantamento", () => {
          const preferred = codeByName.get("Tabela adiantada");
          if (preferred) return preferred;
          // Fallback: qualquer tarefa ativa cujo nome mencione "adiant".
          for (const [label, code] of codeByName) {
            if (/adiant/i.test(label)) return code;
          }
          return "/";
        }, "/");
        setEarlyCode(resolvedEarlyCode);
        // Reposição também é identificada pelo nome da tarefa no catálogo.
        const resolvedReplacementCode = safe("o codigo da tarefa de reposicao", () => {
          const preferred = codeByName.get("Reposição");
          if (preferred) return preferred;
          for (const [label, code] of codeByName) {
            if (/reposi/i.test(label)) return code;
          }
          return "1";
        }, "1");
        // Um dia é de adiantamento/reposição se algum registro tem o código da
        // tarefa na lista `taskExtent` (separada por vírgula).
        const taskCodes = (day: SangriaDay) => (day.records ?? []).flatMap((record) =>
          String(record.taskExtent ?? "")
            .split(",")
            .map((code) => code.trim()),
        );
        const hasEarlyTask = (day: SangriaDay) => taskCodes(day).includes(resolvedEarlyCode);
        const hasReplacementTask = (day: SangriaDay) => taskCodes(day).includes(resolvedReplacementCode);
        // Tabelas por empresa: cada chamada já vem escopada a uma empresa,
        // então o zip com cids é seguro.
        const tables = safe("o catalogo de tabelas", () => {
          const map = new Map<string, Map<string, string>>();
          cids.forEach((cid, i) => {
            const inner = new Map<string, string>();
            for (const table of asList<FieldTappingTable>(tableLists[i])) {
              if (table?.id) inner.set(table.id, table.name);
            }
            map.set(cid, inner);
          });
          return map;
        }, new Map<string, Map<string, string>>());
        setTableNames(tables);
        const summary: SangriaSummary = { possible: [], remaining: [], done: [], overdue: [], rain: [], early: [], replacement: [] };
        // Chave: sangrador + fazenda + data. Nomes gravados sem acento ou
        // com caixa diferente ainda casam, porque a comparação ignora ambos.
        const byTapperDay = safe("o agrupamento por dia", () => {
          const map = new Map<string, SangriaDay>();
          for (const record of records) {
            if (!record || typeof record !== "object") continue;
            const farmId = record.farmId ?? "";
            const rawName = typeof record.sangradorName === "string" ? record.sangradorName.trim() : "";
            const name = rawName.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
            const date = String(record.date ?? "").slice(0, 10);
            // Sem data não dá para localizar o dia; sem nome não dá para
            // identificar quem. Descartar o registro é melhor que quebrar.
            if (!date || !name) continue;
            const key = `${farmId}:${name}:${date}`;
            const existing = map.get(key);
            if (existing) {
              existing.records.push(record);
            } else {
              map.set(key, {
                tapper: { id: record.tapperId ?? name, fullName: rawName || "Sem nome" },
                farmId,
                companyId: record.companyId,
                date,
                records: [record],
              });
            }
          }
          return map;
        }, new Map<string, SangriaDay>());
        // "Previstas" = sangradores ativos × dias do período. Cada sangrador faz
        // 1 sangria por dia. "Realizadas" = dias com registro.
        const daysInPeriod = Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86400000) + 1;
        // tapperLists vem na mesma ordem de farms (uma chamada por fazenda),
        // então o zip é seguro e cada sangrador só prevê dia na sua fazenda.
        const tappersByFarm = farms.map((farm, index) => ({
          farm,
          tappers: asList<FieldTapper>(tapperLists[index]),
        }));
        // A chave tem que casar com a do agrupamento: fazenda + nome sem
        // acento/caixa + data. Sem a fazenda, o nome de um sangrador que
        // trabalha em duas fazendas casava com o registro errado e o dia
        // aparecia como realizado (ou atrasado) na fazenda errada.
        const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
        // Um item por (fazenda, sangrador, dia) — inclusive os já realizados.
        // Antes os realizados entravam só em "done" e os vazios só em
        // "overdue", então a aba "Previstas" mostrava uma lista de cards
        // vazios e o total não fechava com a soma das outras abas.
        const possibleDays: SangriaDay[] = [];
        for (const { farm, tappers } of tappersByFarm) {
          for (const tapper of tappers) {
            for (let dayIndex = 0; dayIndex < daysInPeriod; dayIndex++) {
              const date = getLocalIsoDate(new Date(new Date(`${from}T00:00:00`).getTime() + dayIndex * 86400000));
              const key = `${farm.farm.id}:${normalize(tapper.fullName)}:${date}`;
              const realized = byTapperDay.get(key);
              possibleDays.push({
                tapper,
                farmId: farm.farm.id,
                companyId: farm.farm.companyId,
                date,
                records: realized ? realized.records : [],
              });
            }
          }
        }
        for (const day of possibleDays) {
          // A previsão é fixa no período: dias realizados continuam no total.
          // O saldo separa somente os dias ainda sem registro.
          summary.possible.push(day);
          const isReplacement = hasReplacementTask(day);
          if (day.records.length > 0) {
            summary.done.push(day);
            if (isReplacement) summary.replacement.push(day);
          } else {
            summary.remaining.push(day);
            if (day.date < today) {
              // Atrasada: passou e não foi realizada. Com chuva no dia, fica
              // em "Justificada por chuva" e sai da lista de atrasadas.
              const rainDays = rainDaysByFarm.get(day.farmId);
              if (rainDays?.has(day.date)) {
                summary.rain.push(day);
              } else {
                summary.overdue.push(day);
              }
            }
          }
          if (hasEarlyTask(day)) {
            summary.early.push(day);
          }
        }
        if (!cancelled) {
          setSangriaSummary(summary);
          setRainDaysCount(totalRainDays);
          setTapperCount(tappersByFarm.reduce((sum, item) => sum + item.tappers.length, 0));
        }
      } catch (error) {
        // A mensagem real importa: sem ela, qualquer falha vira o mesmo
        // "não foi possível carregar", sem pista de onde veio.
        console.error("[resumo de sangrias]", error);
        if (!cancelled) toast.error(`Não foi possível carregar o resumo: ${error instanceof Error ? error.message : "erro desconhecido"}`);
      }
    })();
    return () => { cancelled = true; };
  }, [farmsKey, period, period === "custom" ? `${customFrom}|${customTo}` : ""]);

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      </div>
      <div className="mb-3 grid grid-cols-3 gap-1">
        {SUMMARY_PERIODS.map((item) => (
          <button
            key={item.value}
            type="button"
            onClick={() => setPeriod(item.value)}
            className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${
              period === item.value
                ? "border-primary bg-primary/10 text-primary"
                : "border-border/60 text-muted-foreground hover:border-primary/60 hover:text-primary"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {period === "custom" && (
        <div className="mb-3 grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            De
            <Input type="date" className="h-9 rounded-lg text-xs" value={customFrom} max={getLocalIsoDate()} onChange={(e) => e.target.value && setCustomFrom(e.target.value)} />
          </label>
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            Até
            <Input type="date" className="h-9 rounded-lg text-xs" value={customTo} max={getLocalIsoDate()} onChange={(e) => e.target.value && setCustomTo(e.target.value)} />
          </label>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <SummaryCell value={sangriaSummary.possible.length} label="Previstas" tone="muted" onClick={() => setSangriaDetail("possible")} />
        <SummaryCell value={sangriaSummary.done.length} label="Realizadas" tone="primary" onClick={() => setSangriaDetail("done")} />
        <SummaryCell value={sangriaSummary.remaining.length} label="Saldo" tone="warning" onClick={() => setSangriaDetail("remaining")} />
        <SummaryCell value={sangriaSummary.overdue.length} label="Atrasadas" tone="destructive" onClick={() => setSangriaDetail("overdue")} />
        <SummaryCell value={sangriaSummary.rain.length} label="Justificada por chuva" tone="warning" onClick={() => setSangriaDetail("rain")} />
        <SummaryCell value={rainDaysCount} label="Dias de chuva" tone="warning" onClick={() => setSangriaDetail("rain")} />
        <SummaryCell value={sangriaSummary.early.length} label="Adiantamento" tone="warning" onClick={() => setSangriaDetail("early")} />
        <SummaryCell value={sangriaSummary.replacement.length} label="Reposição" tone="primary" onClick={() => setSangriaDetail("replacement")} />
      </div>
      {sangriaSummary.possible.length > 0 && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          {sangriaSummary.done.length} sangria(s) realizada(s) no período.
        </p>
      )}
      {children?.({ from: periodFrom, to: periodTo, periodLabel: range.label, tapperCount })}
      <DailySangriaDialog
        category={sangriaDetail}
        summary={sangriaSummary}
        monthOffset={monthOffset}
        periodLabel={range.label}
        taskNames={taskNames}
        tableNames={tableNames}
        earlyCode={earlyCode}
        onClose={() => setSangriaDetail(null)}
        onSelectTapper={(day) => { setSangriaDetail(null); setSelectedTapper(day); }}
      />
      <TapperStatsDialog day={selectedTapper} earlyCode={earlyCode} onClose={() => setSelectedTapper(null)} />
    </section>
  );
}

function SummaryCell({ value, label, tone, onClick }: { value: number; label: string; tone: "muted" | "primary" | "warning" | "destructive"; onClick: () => void }) {
  const cls =
    tone === "primary" ? "text-primary" :
    tone === "warning" ? "text-warning" :
    tone === "destructive" ? "text-destructive" :
    "text-foreground";
  return (
    <button type="button" onClick={onClick} className="rounded-2xl border border-border/60 bg-card px-2 py-3 text-center transition hover:border-primary/60 hover:bg-primary/5">
      <div className={`text-2xl font-bold ${cls}`}>{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
    </button>
  );
}

function DailySangriaDialog({
  category, summary, monthOffset, periodLabel, taskNames, tableNames, earlyCode, onClose, onSelectTapper,
}: {
  category: SangriaCategory | null;
  summary: SangriaSummary;
  monthOffset: number;
  /** Período escolhido no resumo (ex.: "Hoje"). */
  periodLabel?: string;
  taskNames: Map<string, string>;
  tableNames: Map<string, Map<string, string>>;
  earlyCode: string;
  onClose: () => void;
  onSelectTapper: (day: SangriaDay) => void;
}) {
  const [search, setSearch] = useState("");
  const [tapperFilter, setTapperFilter] = useState("all");
  const [taskFilter, setTaskFilter] = useState("all");
  const list = category ? summary[category] : [];
  // Nome da tarefa de um registro: catálogo da empresa, com o rótulo
  // genérico como reserva quando o código não está no catálogo.
  const labelFor = (record: TappingRecord) =>
    taskNames.get(`${record.companyId}:${record.taskExtent ?? ""}`) ?? TASK_LABEL[record.taskExtent ?? ""] ?? "Sem tarefa";
  const periodFor = (record: TappingRecord) =>
    END_PERIODS.find((period) => period.value === record.endPeriod)?.label ?? "";
  // Nome da tabela, quando a tela de campo carregou o catálogo. Sem ele,
  // mostra só o id curto em vez de omitir a informação.
  const tableName = (record: TappingRecord) => {
    const tables = tableNames.get(record.companyId);
    const name = tables?.get(record.tappingTableId ?? "");
    return name ?? (record.tappingTableId ? `#${record.tappingTableId.slice(0, 6)}` : "");
  };
  // Verifica se um registro é de adiantamento
  const isEarly = (record: TappingRecord) =>
    String(record.taskExtent ?? "").split(",").map((c) => c.trim()).includes(earlyCode);
  const hasRain = (day: SangriaDay) => category === "rain";
  // Hora do registro — fica logo abaixo do nome, na mesma linha da data.
  // Vem de recordedAt (quando o monitor gravou); sem ele, não há hora pra
  // mostrar, e a linha mostra só a data em vez de um "--:--" inventado.
  const timeFor = (day: SangriaDay) => {
    const stamp = day.records?.find((record) => record.recordedAt)?.recordedAt;
    if (!stamp) return "";
    const at = new Date(stamp);
    if (Number.isNaN(at.getTime())) return "";
    return at.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  };
  // Tarefas oferecidas no filtro: as que aparecem no balde aberto. Cards sem
  // registro ("a fazer") entram como "A fazer", senão o filtro por tarefa
  // os esconderia — não há tarefa realizada neles para casar.
  const taskOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const day of list) {
      if ((day.records ?? []).length === 0) {
        seen.add(TO_DO_LABEL);
      } else {
        for (const record of day.records ?? []) seen.add(labelFor(record));
      }
    }
    return [...seen].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [list, taskNames]);
  // Opções do select: só quem aparece no balde aberto, deduplicado.
  const tapperOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const day of list) {
      const key = day.tapper?.fullName?.trim().toLowerCase();
      if (key && !seen.has(key)) seen.set(key, day.tapper!.fullName.trim());
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [list]);
  const filtered = list.filter((day) => {
    if (tapperFilter !== "all" && day.tapper?.fullName?.trim().toLowerCase() !== tapperFilter) return false;
    // Um dia aparece se ao menos um dos registros casar com a tarefa. Cards
    // sem registro só casam com "A fazer" — não há tarefa realizada neles.
    if (taskFilter !== "all") {
      const isToDo = (day.records ?? []).length === 0;
      const matches = isToDo
        ? taskFilter === TO_DO_LABEL
        : (day.records ?? []).some((record) => labelFor(record) === taskFilter);
      if (!matches) return false;
    }
    return day.tapper?.fullName?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) ?? false;
  });
  // Data decrescente: o mais recente do período primeiro.
  const sorted = [...filtered].sort((a, b) => b.date.localeCompare(a.date));

  // Precisa ser "all", não "": o filtro compara por desigualdade exata, e
  // uma string vazia não casa com nenhum nome, zerando a lista inteira.
  useEffect(() => { setSearch(""); setTapperFilter("all"); setTaskFilter("all"); }, [category]);

  return (
    <Dialog open={!!category} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{category ? CATEGORY_LABEL[category] : "Sangrias"}</DialogTitle>
          {category === "rain" && (
            <p className="text-[11px] text-muted-foreground">Não realizadas no dia em que houve apontamento de chuva na fazenda.</p>
          )}
          <p className="text-xs text-muted-foreground">{periodLabel ?? monthLabel(monthOffset)}</p>
        </DialogHeader>
        <div className="space-y-2">
          <Select value={tapperFilter} onValueChange={setTapperFilter}>
            <SelectTrigger className="w-full" aria-label="Filtrar por sangrador">
              <SelectValue placeholder="Todos os sangradores" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os sangradores</SelectItem>
              {tapperOptions.map((name) => (
                <SelectItem key={name} value={name.toLowerCase()}>{name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={taskFilter} onValueChange={setTaskFilter}>
            <SelectTrigger className="w-full" aria-label="Filtrar por tarefa">
              <SelectValue placeholder="Todas as tarefas" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as tarefas</SelectItem>
              {taskOptions.map((label) => (
                <SelectItem key={label} value={label}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Pesquisar por sangrador..." value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
        </div>
        {sorted.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Nenhum sangrador encontrado.</p> : (
          <div className="space-y-2">
            {sorted.map((day, index) => {
              const tapperName = day.tapper?.fullName?.trim() || "Sangrador não identificado";
              const dayHasEarly = (day.records ?? []).some(isEarly);
              const highlighted = dayHasEarly || hasRain(day);
              return (
              <button key={`${day.tapper?.id ?? "unknown"}:${day.farmId ?? ""}:${day.date ?? ""}:${index}`} type="button" onClick={() => onSelectTapper(day)} className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition ${highlighted ? "border-warning/40 bg-warning/5 hover:border-warning/60 hover:bg-warning/10" : "border-border/60 bg-card hover:border-primary/60 hover:bg-primary/5"}`}>
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${highlighted ? "bg-warning/15 text-warning" : "bg-primary/10 text-primary"}`}><UserRound className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{tapperName}</span>
                  {/* Uma linha por registro: a tarefa vem do catálogo, pelo nome. */}
                  {(day.records ?? []).map((record) => (
                    <span key={record.id} className={`mt-0.5 block truncate text-[11px] ${isEarly(record) ? "text-warning" : "text-primary"}`}>
                      {labelFor(record)}
                      {record.tappingTableId ? ` · ${tableName(record)}` : ""}
                      {periodFor(record) ? ` · ${periodFor(record)}` : ""}
                    </span>
                  ))}
                  {/* Sem registro não há tabela feita: mostra a pendência. */}
                  {(day.records ?? []).length === 0 && (
                    <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                      {hasRain(day) ? "Justificada por chuva" : TO_DO_LABEL}
                    </span>
                  )}
                </span>
                {/* Data/hora empilhadas acima do chevron: o nome fica sozinho à
                    esquerda, sem a data competindo com ele por espaço. */}
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-right text-[11px] leading-tight text-muted-foreground">
                    <span className="block">{formatDayDate(day.date)}</span>
                    {timeFor(day) ? <span className="block">{timeFor(day)}</span> : null}
                  </span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </span>
              </button>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TapperStatsDialog({ day, earlyCode, onClose }: { day: SangriaDay | null; earlyCode: string; onClose: () => void }) {
  const [period, setPeriod] = useState<(typeof PERIOD_OPTIONS)[number]["value"]>("hoje");
  const [monthOffset, setMonthOffset] = useState(0);
  const [records, setRecords] = useState<TappingRecord[]>([]);
  const [tasks, setTasks] = useState<TappingTask[]>([]);
  const [tables, setTables] = useState<FieldTapperTable[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!day) return;
    const option = PERIOD_OPTIONS.find((item) => item.value === period)!;
    const to = getLocalIsoDate();
    // "Últimos 7 dias" = hoje + 6 dias atrás. Subtrair 7 em vez de 6 fazia o
    // período começar um dia antes e puxar registro de fora da seleção.
    const from = getLocalIsoDate(new Date(new Date(`${to}T00:00:00`).getTime() - (option.days - 1) * 86400000));
    setLoading(true);

    // Buscar sangrias do período
    const recordsPromise = listTappingRecords(day.companyId, { farmId: day.farmId, from, to })
      .then((items) => items.filter((record) => (record.tapperId && record.tapperId === day.tapper.id) || record.sangradorName.trim().toLowerCase() === day.tapper.fullName.trim().toLowerCase()))
      .catch(() => [] as TappingRecord[]);

    // Buscar tarefas do período. O endpoint é só por empresa (não filtra por
    // fazenda nem por data), então o recorte pelo período é feito abaixo.
    const tasksPromise = listTappingTasks(day.companyId)
      .catch(() => [] as TappingTask[]);

    // Buscar tabelas previstas do sangrador. O endpoint é por empresa; o
    // treeCount vem do vínculo e pode não existir ainda — isso não é obrigatório.
    const tablesPromise = listFieldTapperTables(day.companyId, day.tapper.id)
      .catch(() => [] as FieldTapperTable[]);

    Promise.all([recordsPromise, tasksPromise, tablesPromise])
      .then(([recs, tsk, tbl]) => {
        setRecords(recs);
        setTasks(tsk);
        setTables(tbl);
      })
      .finally(() => setLoading(false));
  }, [day, period]);

  // Filtrar tarefas realizadas no período. O registro não guarda o id da
  // tarefa — guarda o "extent" (X, /, 1), que é o código dela no catálogo.
  const performedTasks = useMemo(() => {
    const extents = new Set(records.map((r) => r.taskExtent).filter(Boolean));
    return tasks.filter((task) => extents.has(task.code));
  }, [records, tasks]);

  const performedTables = useMemo(() => {
    const performedTableIds = new Set(records.map((r) => r.tappingTableId).filter(Boolean));
    return tables.filter((table) => performedTableIds.has(table.id));
  }, [records, tables]);

  // Uma tarefa/tabela é "adiantada" quando algum registro realizado carrega
  // o código da tarefa adiantada. Usado só para cor de destaque.
  const isEarlyTask = useMemo(
    () => (taskExtent?: string | null) => !!taskExtent && String(taskExtent).split(",").map((c) => c.trim()).includes(earlyCode),
    [earlyCode],
  );
  const isEarlyTable = useMemo(
    () => (tableId?: string | null) => records.some((r) => r.tappingTableId === tableId && isEarlyTask(r.taskExtent)),
    [records, isEarlyTask],
  );

  // treeCount vive no vínculo (tapper-tables). Sem vínculo não há total — mostra "—" em vez de 0.
  const treeCountByTable = useMemo(() => {
    const map: Record<string, number> = {};
    for (const link of tables) {
      if (link.treeCount != null) map[link.id] = link.treeCount;
    }
    return map;
  }, [tables]);

  const totalTrees = useMemo(() => {
    const values = performedTables
      .map((table) => treeCountByTable[table.id])
      .filter((value): value is number => value != null);
    return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) : null;
  }, [performedTables, treeCountByTable]);

  return (
    <Dialog open={!!day} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg max-h-[80dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{day?.tapper.fullName ?? "Sangrador"}</DialogTitle>
          {day && <p className="text-xs text-muted-foreground">Tocado em {formatDayDate(day.date)}{(() => { const stamp = day.records.find((r) => r.recordedAt)?.recordedAt; if (!stamp) return ""; const at = new Date(stamp); return Number.isNaN(at.getTime()) ? "" : ` · ${at.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`; })()}</p>}
        </DialogHeader>
        <div className="grid grid-cols-4 gap-2">
          {PERIOD_OPTIONS.map((option) => <button key={option.value} type="button" onClick={() => setPeriod(option.value)} className={`rounded-lg border px-2 py-2 text-xs font-medium ${period === option.value ? "border-primary bg-primary/10 text-primary" : "border-border/60 text-muted-foreground"}`}>{option.label}</button>)}
        </div>
        {/* Navegação por mês: permite ver o histórico de sangrias do sangrador em meses anteriores. */}
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => setMonthOffset((v) => v - 1)} className="rounded-lg border border-border/60 p-2 text-muted-foreground hover:border-primary/60 hover:text-primary" aria-label="Mês anterior">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-xs font-medium text-muted-foreground">{monthLabel(monthOffset)}</span>
          <button type="button" onClick={() => setMonthOffset((v) => v + 1)} className="rounded-lg border border-border/60 p-2 text-muted-foreground hover:border-primary/60 hover:text-primary" aria-label="Próximo mês">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <div className="rounded-lg border border-border/60 bg-card px-3 py-2 text-xs text-muted-foreground">
          Total de árvores previstas: <span className="font-semibold text-foreground">{totalTrees ?? "—"}</span>
          {totalTrees === null && <span className="ml-1 text-[10px]">(vincule o sangrador às tabelas)</span>}
        </div>
        {loading ? <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div> : (
          <div className="space-y-4">
            {/* Tarefas Realizadas */}
            <div>
              <h3 className="text-sm font-semibold mb-2">Tarefas Realizadas ({performedTasks.length})</h3>
              {performedTasks.length === 0 ? (
                <p className="text-xs text-muted-foreground py-2">Nenhuma tarefa realizada no período.</p>
              ) : (
                <div className="space-y-1">
                  {performedTasks.map((task) => {
                    const taskRecords = records.filter((r) => r.taskExtent === task.code);
                    const lastRecord = taskRecords[taskRecords.length - 1];
                    return (
                      <div key={task.id} className="rounded-lg border border-border/60 bg-card p-2">
                        <div className="text-xs font-medium">{task.label}</div>
                        {lastRecord && (
                          <div className="text-[10px] text-muted-foreground mt-0.5">
                            {formatDayDate(lastRecord.date)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Tabelas Realizadas */}
            <div>
              <h3 className="text-sm font-semibold mb-2">Tabelas Realizadas ({performedTables.length})</h3>
              {performedTables.length === 0 ? (
                <p className="text-xs text-muted-foreground py-2">Nenhuma tabela realizada no período.</p>
              ) : (
                <div className="space-y-1">
                  {performedTables.map((table) => {
                    const tableRecords = records.filter((r) => r.tappingTableId === table.id);
                    const lastRecord = tableRecords[tableRecords.length - 1];
                    return (
                      <div key={table.id} className="rounded-lg border border-border/60 bg-card p-2">
                        <div className="text-xs font-medium">{table.name}</div>
                        {treeCountByTable[table.id] != null && (
                          <div className="text-[10px] text-muted-foreground mt-0.5">{treeCountByTable[table.id]} árvores</div>
                        )}
                        {lastRecord && (
                          <div className="text-[10px] text-muted-foreground mt-0.5">
                            {formatDayDate(lastRecord.date)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
