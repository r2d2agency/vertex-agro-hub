import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { getFieldMe, listFieldTappers, listFieldTapperTables, listFieldTapperPlots, type FieldMe, type FieldTapper, type FieldTapperTable, type FieldTapperPlot } from "@/lib/field.functions";
import { getTapperRotation, upsertTapperRotation, type TapperRotationState } from "@/lib/tappers.functions";
import { getLocalIsoDate } from "@/lib/date-utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Wifi,
  WifiOff,
  RefreshCw,
  Moon,
  Sun,
  KeyRound,
  ChevronRight,
  ShieldCheck,
  Smartphone,
  Info,
  AlertTriangle,
  DownloadCloud,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { subscribeOutbox, flushOutbox } from "@/lib/offline/queue";
import { APP_VERSION, checkForUpdate, applyUpdate, emergencyReset } from "@/lib/app-update";
import { applyFontSize, readFontSize, writeFontSize, type FieldFontSize } from "@/lib/field-preferences";

export const Route = createFileRoute("/campo/mais")({ component: PreferenciasPage });

function PreferenciasPage() {
  const navigate = useNavigate();
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [running, setRunning] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("light");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [fontSize, setFontSize] = useState<FieldFontSize>("normal");
  const [me, setMe] = useState<FieldMe | null>(null);
  const [rotationFarmId, setRotationFarmId] = useState("");
  const [rotationTapperId, setRotationTapperId] = useState("");
  const [rotationTappers, setRotationTappers] = useState<FieldTapper[]>([]);
  const [rotationPlots, setRotationPlots] = useState<FieldTapperPlot[]>([]);
  const [rotationPlotId, setRotationPlotId] = useState("");
  const [rotationTables, setRotationTables] = useState<FieldTapperTable[]>([]);
  const [rotationState, setRotationState] = useState<TapperRotationState | null>(null);
  const [rotationAnchor, setRotationAnchor] = useState("");
  const [rotationSaving, setRotationSaving] = useState(false);

  useEffect(() => {
    if (typeof navigator !== "undefined") setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    
    const un = subscribeOutbox((s) => {
      setPending(s.pending);
      setRunning(s.running);
      setFailedCount(s.failedCount);
    });

    // Detect initial theme from document class
    const storedTheme = localStorage.getItem("vertex-field-theme");
    setFontSize(readFontSize());
    getFieldMe().then((fieldMe) => {
      setMe(fieldMe);
      if (fieldMe.assignments.length === 1) setRotationFarmId(fieldMe.assignments[0].farm.id);
    }).catch(() => undefined);
    const isDark = storedTheme === "dark";
    setTheme(isDark ? "dark" : "light");

    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      un();
    };
  }, []);

  const rotationFarm = useMemo(() => me?.assignments.find((assignment) => assignment.farm.id === rotationFarmId)?.farm, [me, rotationFarmId]);

  useEffect(() => {
    setRotationTappers([]); setRotationTapperId(""); setRotationPlots([]); setRotationPlotId(""); setRotationTables([]); setRotationState(null); setRotationAnchor("");
    if (!rotationFarm) return;
    listFieldTappers(rotationFarm.companyId, rotationFarm.id).then((items) => {
      setRotationTappers(items);
      if (items.length === 1) setRotationTapperId(items[0].id);
    }).catch((error: any) => toast.error(error?.message ?? "Não foi possível carregar os sangradores"));
  }, [rotationFarm]);

  // Talhões do sangrador: a sequência é por talhão, então o ponto de partida
  // também é definido por talhão.
  useEffect(() => {
    setRotationPlots([]); setRotationPlotId(""); setRotationTables([]); setRotationState(null); setRotationAnchor("");
    if (!rotationFarm || !rotationTapperId) return;
    listFieldTapperPlots(rotationFarm.companyId, rotationTapperId, rotationFarm.id)
      .then((items) => {
        setRotationPlots(items);
        if (items.length === 1) setRotationPlotId(items[0].id);
      })
      .catch((error: any) => toast.error(error?.message ?? "Não foi possível carregar os talhões do sangrador"));
  }, [rotationFarm, rotationTapperId]);

  useEffect(() => {
    setRotationTables([]); setRotationState(null); setRotationAnchor("");
    if (!rotationFarm || !rotationTapperId || !rotationPlotId) return;
    Promise.all([
      listFieldTapperTables(rotationFarm.companyId, rotationTapperId, rotationPlotId),
      getTapperRotation(rotationFarm.companyId, rotationTapperId, rotationPlotId),
    ]).then(([tables, state]) => {
      setRotationTables(tables);
      setRotationState(state);
      setRotationAnchor(state.rotation?.anchorTableId ?? state.suggestedTableId ?? tables[0]?.id ?? "");
    }).catch((error: any) => toast.error(error?.message ?? "Não foi possível carregar a sequência"));
  }, [rotationFarm, rotationTapperId, rotationPlotId]);

  async function saveRotationAnchor() {
    if (!rotationFarm || !rotationTapperId || !rotationPlotId || !rotationAnchor) return;
    setRotationSaving(true);
    try {
      await upsertTapperRotation({ companyId: rotationFarm.companyId, tapperKey: rotationTapperId, plotId: rotationPlotId, anchorTableId: rotationAnchor, anchorDate: getLocalIsoDate(new Date(), rotationFarm.timezone ?? "America/Sao_Paulo") });
      const state = await getTapperRotation(rotationFarm.companyId, rotationTapperId, rotationPlotId);
      setRotationState(state);
      if (state.rotation?.offlineQueued) {
        toast.warning("Sequência salva no aparelho e aguardando sincronização.");
      } else {
        toast.success("Ponto de partida da sequência atualizado");
      }
    } catch (error: any) {
      toast.error(error?.message ?? "Não foi possível ajustar o ponto de partida");
    } finally {
      setRotationSaving(false);
    }
  }

  const changeFontSize = (value: FieldFontSize) => {
    writeFontSize(value);
    applyFontSize(value);
    setFontSize(value);
    toast.success(`Tamanho da fonte: ${value === "small" ? "pequeno" : value === "large" ? "maior" : value === "auto" ? "automático" : "normal"}`);
  };

  const toggleTheme = () => {
    const newTheme = theme === "dark" ? "light" : "dark";
    if (newTheme === "dark") {
      document.documentElement.classList.add("dark");
      document.body.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
      document.body.classList.remove("dark");
    }
    localStorage.setItem("vertex-field-theme", newTheme);
    setTheme(newTheme);
    toast.success(`Tema ${newTheme === 'dark' ? 'escuro' : 'claro'} ativado`);
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const hasUpdate = await checkForUpdate();
      if (hasUpdate) {
        toast.info("Nova versão encontrada, atualizando...");
        if (!(await applyUpdate())) toast.error("Sinal fraco para atualizar. O app continua na versão atual.");
      } else {
        toast.success("Você já está na versão mais recente");
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleEmergencyReset = async () => {
    const ok = window.confirm(
      "Isso vai limpar todo o cache do app e recarregar a versão atual do servidor. " +
      "Registros ainda não enviados serão mantidos e sincronizados depois. Continuar?"
    );
    if (!ok) return;
    setResetting(true);
    toast.info("Limpando cache, aguarde...");
    try {
      await emergencyReset();
    } catch {
      setResetting(false);
      toast.error("Não foi possível limpar o cache. Tente novamente.");
    }
  };

  const handleManualSync = async () => {
    if (!online) {
      toast.error("Você está offline. Conecte-se para sincronizar.");
      return;
    }
    try {
      const res = await flushOutbox();
      if (res.sent > 0) {
        toast.success(`${res.sent} registro(s) sincronizado(s)`);
      } else if (pending === 0) {
        toast.info("Tudo sincronizado");
      }
    } catch (e) {
      toast.error("Erro na sincronização manual");
    }
  };

  return (
    <div className="space-y-6">
      <header className="text-center">
        <h1 className="text-base font-semibold">Preferências do Aplicativo</h1>
        <p className="text-xs text-muted-foreground mt-1">Gerencie seu app e sincronização</p>
      </header>

      <div className="space-y-2">
        <h2 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground ml-1">Sincronismo e Rede</h2>
        
        <div className="grid gap-2">
          {/* Status Offline/Online */}
          <div className="flex items-center justify-between rounded-2xl border border-border/60 bg-card p-4 transition-colors">
            <div className="flex items-center gap-3">
              <div className={`grid h-10 w-10 place-items-center rounded-xl ${online ? "bg-primary/15 text-primary" : "bg-warning/15 text-warning"}`}>
                {online ? <Wifi className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
              </div>
              <div>
                <div className="text-sm font-semibold">Modo Offline</div>
                <div className="text-[11px] text-muted-foreground">
                  {online ? "Conectado à rede" : "Operando sem internet"}
                </div>
              </div>
            </div>
            <div className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${online ? "border-primary/30 text-primary" : "border-warning/30 text-warning"}`}>
              {online ? "Online" : "Offline"}
            </div>
          </div>

          {/* Sincronismo */}
          <button
            onClick={handleManualSync}
            disabled={running}
            className="flex w-full items-center justify-between rounded-2xl border border-border/60 bg-card p-4 text-left transition active:scale-[0.98]"
          >
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-muted text-muted-foreground">
                <RefreshCw className={`h-5 w-5 ${running ? "animate-spin text-primary" : ""}`} />
              </div>
              <div>
                <div className="text-sm font-semibold">Forçar sincronismo</div>
                <div className="text-[11px] text-muted-foreground">
                  {pending - failedCount > 0
                    ? `${pending - failedCount} registro(s) aguardando envio`
                    : "Todos os dados estão na nuvem"}
                </div>
              </div>
            </div>
            {pending - failedCount > 0 && (
              <div className="h-5 w-5 rounded-full bg-primary flex items-center justify-center text-[10px] font-bold text-primary-foreground animate-pulse">
                {pending - failedCount}
              </div>
            )}
          </button>

          {failedCount > 0 && (
            <button
              onClick={() => navigate({ to: "/campo/sincronizacao" })}
              className="flex w-full items-center justify-between rounded-2xl border border-destructive/40 bg-destructive/5 p-4 text-left transition active:scale-[0.98]"
            >
              <div className="flex items-center gap-3">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-destructive/15 text-destructive">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-destructive">Falha ao sincronizar</div>
                  <div className="text-[11px] text-muted-foreground">
                    {failedCount} registro(s) não foram salvos — toque para ver detalhes
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-destructive" />
            </button>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <h2 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground ml-1">Aparência e Segurança</h2>
        
        <div className="grid gap-2">
          {/* Tema Claro/Escuro */}
          <button
            onClick={toggleTheme}
            className="flex w-full items-center justify-between rounded-2xl border border-border/60 bg-card p-4 text-left transition active:scale-[0.98]"
          >
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-muted text-muted-foreground">
                {theme === "dark" ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
              </div>
              <div>
                <div className="text-sm font-semibold">Tema do App</div>
                <div className="text-[11px] text-muted-foreground">
                  Mudar para modo {theme === "dark" ? "claro" : "escuro"}
                </div>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </button>

          {/* Trocar Senha */}
          <button
            onClick={() => navigate({ to: "/campo/perfil" })}
            className="flex w-full items-center justify-between rounded-2xl border border-border/60 bg-card p-4 text-left transition active:scale-[0.98]"
          >
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-muted text-muted-foreground">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold">Trocar senha</div>
                <div className="text-[11px] text-muted-foreground">Atualizar suas credenciais</div>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <h2 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground ml-1">Acessibilidade</h2>
        <div className="rounded-2xl border border-border/60 bg-card p-4">
          <div className="mb-3"><div className="text-sm font-semibold">Tamanho da fonte</div><div className="text-[11px] text-muted-foreground">Escolha como os textos aparecem no app.</div></div>
          <div className="grid grid-cols-4 gap-2">
            {([['small', 'Pequena'], ['normal', 'Normal'], ['large', 'Maior'], ['auto', 'Automática']] as const).map(([value, label]) => (
              <button key={value} type="button" onClick={() => changeFontSize(value)} className={`rounded-xl border px-2 py-2 text-xs font-semibold transition ${fontSize === value ? "border-primary bg-primary/15 text-primary" : "border-border/60 bg-background/40 text-muted-foreground"}`} aria-pressed={fontSize === value}>{label}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground ml-1">Sequência de tabelas</h2>
        <div className="space-y-3 rounded-2xl border border-border/60 bg-card p-4">
          <p className="text-xs text-muted-foreground">Ajuste o ponto de partida quando precisar corrigir a tabela inicial do sangrador.</p>
          {!me?.assignments.length ? (
            <p className="text-sm text-muted-foreground">Carregando fazendas...</p>
          ) : (
            <>
              {me.assignments.length > 1 && (
                <Select value={rotationFarmId} onValueChange={setRotationFarmId}>
                  <SelectTrigger className="h-10 rounded-xl"><SelectValue placeholder="Selecione a fazenda" /></SelectTrigger>
                  <SelectContent>{me.assignments.map((assignment) => <SelectItem key={assignment.farm.id} value={assignment.farm.id}>{assignment.farm.name}</SelectItem>)}</SelectContent>
                </Select>
              )}
              {rotationFarm && (
                <Select value={rotationTapperId} onValueChange={setRotationTapperId}>
                  <SelectTrigger className="h-10 rounded-xl"><SelectValue placeholder={rotationTappers.length ? "Selecione o sangrador" : "Nenhum sangrador disponível"} /></SelectTrigger>
                  <SelectContent>{rotationTappers.map((tapper) => <SelectItem key={tapper.id} value={tapper.id}>{tapper.fullName}</SelectItem>)}</SelectContent>
                </Select>
              )}
              {rotationTapperId && (
                <Select value={rotationPlotId} onValueChange={setRotationPlotId}>
                  <SelectTrigger className="h-10 rounded-xl"><SelectValue placeholder={rotationPlots.length ? "Selecione o talhão" : "Nenhum talhão para este sangrador"} /></SelectTrigger>
                  <SelectContent>{rotationPlots.map((plot) => <SelectItem key={plot.id} value={plot.id}>{plot.name}</SelectItem>)}</SelectContent>
                </Select>
              )}
              {rotationPlotId && (
                <>
                  {rotationState && <p className="text-xs text-muted-foreground">{rotationState.needsReset ? "Sequência sem ponto de partida ou desatualizada." : `Sequência ativa · próxima: ${rotationTables.find((table) => table.id === rotationState.suggestedTableId)?.name ?? "—"}`}</p>}
                  <Select value={rotationAnchor} onValueChange={setRotationAnchor}>
                    <SelectTrigger className="h-10 rounded-xl"><SelectValue placeholder="Escolha a tabela inicial" /></SelectTrigger>
                    <SelectContent>{rotationTables.map((table) => <SelectItem key={table.id} value={table.id}>{table.name}{table.notation ? ` — ${table.notation}` : ""}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button className="w-full" onClick={saveRotationAnchor} disabled={!rotationAnchor || rotationSaving || !rotationTables.length}>
                    {rotationSaving && <RefreshCw className="mr-2 h-4 w-4 animate-spin" />} Atualizar ponto de partida
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <h2 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground ml-1">Sistema</h2>
        <button
          onClick={handleCheckUpdate}
          disabled={checkingUpdate}
          className="flex w-full items-center justify-between rounded-2xl border border-border/60 bg-card p-4 text-left transition active:scale-[0.98]"
        >
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-muted text-muted-foreground">
              <DownloadCloud className={`h-5 w-5 ${checkingUpdate ? "animate-pulse text-primary" : ""}`} />
            </div>
            <div>
              <div className="text-sm font-semibold">Verificar atualizações</div>
              <div className="text-[11px] text-muted-foreground">
                {checkingUpdate ? "Verificando..." : "O app atualiza sozinho, mas você pode forçar agora"}
              </div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        </button>

        {/* Reset de emergência: para quando o app não atualiza sozinho
            (comum no iPhone, onde o PWA instalado segura o bundle antigo). */}
        <button
          onClick={handleEmergencyReset}
          disabled={resetting}
          className="flex w-full items-center justify-between rounded-2xl border border-destructive/40 bg-destructive/5 p-4 text-left transition active:scale-[0.98]"
        >
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-destructive/15 text-destructive">
              <RotateCcw className={`h-5 w-5 ${resetting ? "animate-spin" : ""}`} />
            </div>
            <div>
              <div className="text-sm font-semibold text-destructive">Limpar cache e reiniciar</div>
              <div className="text-[11px] text-muted-foreground">
                {resetting ? "Limpando..." : "Se o app não atualiza sozinho, use este botão"}
              </div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-destructive" />
        </button>
      </div>

      <div className="pt-4 flex flex-col items-center gap-4">
        <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-muted/30 border border-border/40 text-[10px] text-muted-foreground">
          <Info className="h-3 w-3" />
          Vertex Agro Field · build {APP_VERSION.slice(0, 10)}
        </div>

        <button
          onClick={() => navigate({ to: "/campo/sincronizacao" })}
          className="text-xs text-primary font-medium hover:underline underline-offset-4"
        >
          Ver fila técnica de sincronização
        </button>
      </div>
    </div>
  );
}
