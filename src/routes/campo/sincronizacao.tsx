import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, Trash2, Wifi, WifiOff } from "lucide-react";
import { clearFailedOutboxItems, clearOutboxItem, flushOutbox, listOutbox, retryOutboxItem, subscribeOutbox, type OutboxItem } from "@/lib/offline/queue";
import { prepareFieldOfflineData } from "@/lib/offline/prepare-field-data";
import { FieldCard } from "@/components/vertex/field/step-header";
import { toast } from "sonner";

export const Route = createFileRoute("/campo/sincronizacao")({ component: SyncPage });

function SyncPage() {
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [running, setRunning] = useState(false);
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [lastSync, setLastSync] = useState<string>("—");
  const [preparing, setPreparing] = useState(false);
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [clearingFailed, setClearingFailed] = useState(false);
  const [prepared, setPrepared] = useState<{ farms: number; tappers: number; plots: number; errors: string[] } | null>(null);

  const refresh = async () => setItems(await listOutbox());

  async function clearFailed() {
    if (!window.confirm(`Apagar ${failedCount} item(ns) com falha? Esses registros não voltam para a fila.`)) return;
    setClearingFailed(true);
    try {
      const removed = await clearFailedOutboxItems();
      toast.success(`${removed} item(ns) com falha apagado(s).`);
      await refresh();
    } catch (error) {
      toast.error("Não foi possível apagar os itens com falha.", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setClearingFailed(false);
    }
  }

  async function retryItem(item: OutboxItem) {
    if (item.id == null || retryingId != null) return;
    setRetryingId(item.id);
    try {
      const result = await retryOutboxItem(item.id);
      if (result.ok) {
        toast.success("Item sincronizado com sucesso.");
      } else {
        toast.error("Falha ao sincronizar item.", { description: result.error ?? "erro desconhecido" });
      }
      await refresh();
    } finally {
      setRetryingId(null);
    }
  }

  async function prepareOffline() {
    setPreparing(true);
    setPrepared(null);
    try {
      const result = await prepareFieldOfflineData();
      setPrepared(result);
      setLastSync(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
      if (result.errors.length) {
        toast.warning(`Dados baixados parcialmente (${result.errors.length} falha(s)).`, {
          description: result.errors[0],
        });
      } else {
        toast.success("Dados de campo preparados para uso offline.");
      }
    } catch (error) {
      toast.error("Não foi possível preparar os dados offline.", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setPreparing(false);
    }
  }

  useEffect(() => {
    if (typeof navigator !== "undefined") setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const un = subscribeOutbox((s) => {
      setPending(s.pending); setRunning(s.running); setFailedCount(s.failedCount);
      if (!s.running) { refresh(); if (s.pending === 0) setLastSync(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })); }
    });
    refresh();
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); un(); };
  }, []);

  const pendingItems = items.filter((it) => !it.permanentlyFailed);
  const failedItems = items.filter((it) => it.permanentlyFailed);
  // A fila guarda epoch ms. Itens antigos podem não ter `lastFailedAt`, porque
  // o campo passou a existir depois que a falha aconteceu: não inventamos data.
  const formatWhen = (value?: number) =>
    typeof value === "number" && Number.isFinite(value)
      ? new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
      : "não registrada";

  return (
    <div className="space-y-4">
      <h1 className="text-center text-base font-semibold">Sincronização</h1>

      <div className="flex items-center justify-between rounded-2xl border border-border/60 bg-card p-4">
        <div>
          <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">Estado</div>
          <div className={`text-2xl font-bold ${online ? "text-primary" : "text-warning"}`}>{online ? "Atualizado" : "Offline"}</div>
        </div>
        <div className={`grid h-12 w-12 place-items-center rounded-full ${online ? "bg-primary/15 text-primary" : "bg-warning/15 text-warning"}`}>
          {online ? <Wifi className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
        </div>
      </div>

      <FieldCard className="space-y-3">
        <Row label="Última sincronização" value={`Hoje, ${lastSync}`} />
        <Row label="Registros pendentes" value={String(pending - failedCount)} />
        {failedCount > 0 && <Row label="Com falha (precisam de ação)" value={String(failedCount)} danger />}
      </FieldCard>

      <FieldCard className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold">Preparar para trabalhar offline</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            A agenda de hoje e amanhã, sangradores, talhões, tarefas e tabelas são baixados automaticamente. Use este botão para atualizar os dados e baixar também os dados de frota.
          </p>
        </div>
        <button
          disabled={!online || preparing}
          onClick={prepareOffline}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 py-3 text-sm font-semibold text-primary disabled:opacity-60"
        >
          {preparing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {preparing ? "Baixando dados..." : "Baixar dados para uso offline"}
        </button>
        {!online && <p className="text-xs text-warning">Conecte-se à internet para atualizar os dados locais.</p>}
        {prepared && (
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>{prepared.farms} fazenda(s), {prepared.tappers} sangrador(es) e {prepared.plots} talhão(ões) preparados.</p>
            {prepared.errors.length > 0 && (
              <p className="text-destructive">
                {prepared.errors.length} item(ns) não foram baixados. Primeiro erro: {prepared.errors[0]}
              </p>
            )}
          </div>
        )}
      </FieldCard>

      <button
        disabled={!online || running}
        onClick={() => flushOutbox()}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground disabled:opacity-60"
      >
        {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        Sincronizar agora
      </button>

      {failedItems.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-destructive">
              <AlertTriangle className="h-4 w-4" /> Itens com falha
            </h2>
            <button
              type="button"
              onClick={clearFailed}
              disabled={!online || clearingFailed || running}
              className="flex items-center gap-1 rounded-lg border border-destructive/40 px-2 py-1 text-[11px] font-medium text-destructive disabled:opacity-50"
            >
              {clearingFailed ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
              Apagar todos
            </button>
          </div>
          <ul className="space-y-2">
            {failedItems.map((it) => (
              <li key={it.id} className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/5 p-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-destructive/15 text-destructive">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{it.label ?? it.path}</div>
                  <div className="truncate text-[11px] text-destructive">{it.lastError ?? "Falha ao enviar"}</div>
                  <div className="text-[10px] text-muted-foreground">
                    Lançado em {formatWhen(it.createdAt)} · Última falha {formatWhen(it.lastFailedAt)}
                  </div>
                  <div className="text-[10px] text-muted-foreground">Este registro não será reenviado automaticamente.</div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    onClick={() => retryItem(it)}
                    disabled={!online || running || retryingId != null}
                    className="rounded-lg p-2 text-primary hover:bg-primary/10 disabled:opacity-40"
                    title="Tentar sincronizar novamente"
                    aria-label="Tentar sincronizar novamente"
                  >
                    {retryingId === it.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                  </button>
                  <button
                    onClick={() => clearOutboxItem(it.id!)}
                    className="rounded-lg p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    title="Descartar"
                    aria-label="Descartar"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold">Itens pendentes</h2>
        {pendingItems.length === 0 ? (
          <p className="rounded-2xl border border-border/60 bg-card p-4 text-center text-sm text-muted-foreground">Fila vazia.</p>
        ) : (
          <ul className="space-y-2">
            {pendingItems.map((it) => (
              <li key={it.id} className="flex items-start gap-3 rounded-2xl border border-border/60 bg-card p-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                  <RefreshCw className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{it.label ?? it.path}</div>
                  <div className="text-[11px] text-muted-foreground">Aguardando envio</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Row({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className={`text-sm font-semibold ${danger ? "text-destructive" : ""}`}>{value}</span>
    </div>
  );
}
