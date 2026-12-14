import { OfflinePreparation } from "@/components/vertex/field/offline-preparation";
import { createFileRoute, Outlet, useNavigate, redirect, useLocation } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  LogOut, LayoutDashboard, WifiOff, Wifi, Download, Loader2, Bell,
  MapPin, MapPinOff, ShieldCheck, Crosshair,
} from "lucide-react";
import { checkinKey, hasAuthTokens, logout } from "@/lib/api";
import { getFieldMe, type FieldMe, type Coords } from "@/lib/field.functions";
import { useIsMobile } from "@/hooks/use-mobile";
import { subscribeOutbox, flushOutbox } from "@/lib/offline/queue";
import { installFieldPresence } from "@/lib/field-presence";
import { FieldBottomNav, FieldDesktopNav } from "@/components/vertex/field/bottom-nav";
import { CheckinSheet } from "@/components/vertex/field/checkin-sheet";
import { Button } from "@/components/ui/button";
import vertexLogo from "@/assets/vertex-logo.png";
import { applyFontSize, readFontSize } from "@/lib/field-preferences";
import { requestOpenFieldAlerts, useFieldAlertCount } from "@/lib/field-notifications";

export const Route = createFileRoute("/campo")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    if (typeof window !== "undefined" && !hasAuthTokens()) {
      throw redirect({ to: "/auth" });
    }
    
    // Server-side check or early check for roles
    if (typeof window !== "undefined") {
      // getFieldMe() pode falhar (offline, token expirado); nesse caso o
      // FieldShell trata o loading/error. Mas um `redirect()` lançado abaixo
      // não pode cair nesse mesmo catch, senão ele é engolido silenciosamente
      // em vez de navegar — por isso a busca fica isolada num try/catch próprio.
      let me: Awaited<ReturnType<typeof getFieldMe>> | null = null;
      try {
        me = await getFieldMe();
      } catch {
        me = null;
      }

      if (me) {
        // Senha temporária: bloqueia o resto do app até trocar.
        if (me.user.mustChangePassword) {
          throw redirect({ to: "/definir-senha" });
        }

        const isConsultant = me.primaryRole === "consultor" && !me.isAdmin;

        // Se for consultor e tentar acessar a raiz do campo, manda pro app dele
        // (funciona tanto no celular quanto no computador — o layout se adapta).
        if (isConsultant && location.pathname === "/campo") {
          throw redirect({ to: "/campo/consultor" });
        }
      }
    }
  },
  component: FieldShell,
});

function useInstallPrompt() {
  const [prompt, setPrompt] = useState<any>(null);
  useEffect(() => {
    const h = (e: any) => { e.preventDefault(); setPrompt(e); };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);
  return prompt ? { show: async () => { await prompt.prompt(); setPrompt(null); } } : null;
}

type GpsState =
  | { status: "unknown" }
  | { status: "denied" }
  | { status: "unsupported" }
  | { status: "locating" }
  | { status: "active"; coords: Coords; at: number };

function useGps() {
  const [state, setState] = useState<GpsState>({ status: "unknown" });

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setState({ status: "unsupported" });
      return;
    }
    let watchId: number | null = null;
    let cancelled = false;
    setState({ status: "locating" });
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (cancelled) return;
        setState({
          status: "active",
          at: Date.now(),
          coords: {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyM: pos.coords.accuracy,
          },
        });
      },
      (err) => {
        if (cancelled) return;
        if (err.code === err.PERMISSION_DENIED) setState({ status: "denied" });
        else setState((s) => (s.status === "active" ? s : { status: "locating" }));
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
    );
    return () => {
      cancelled = true;
      if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
    };
  }, []);

  return state;
}


function readCheckin(): { farmId?: string; at: number } | null {
  try {
    const raw = localStorage.getItem(checkinKey());
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (typeof v?.at !== "number") return null;
    // Expira em 12h
    if (Date.now() - v.at > 12 * 3600 * 1000) return null;
    return v;
  } catch { return null; }
}

function FieldShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useIsMobile() ?? true;
  const [me, setMe] = useState<FieldMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  const [flushing, setFlushing] = useState(false);
  const alertCount = useFieldAlertCount();
  const install = useInstallPrompt();
  const gps = useGps();
  const [checkin, setCheckin] = useState<{ farmId?: string; at: number } | null>(null);

  useEffect(() => {
    applyFontSize(readFontSize());
    const stored = localStorage.getItem("vertex-field-theme");
    const isConsultor = me?.roles?.includes("consultor") || me?.primaryRole === "consultor";
    const dark = !isConsultor && stored === "dark";
    document.documentElement.classList.toggle("dark", dark);
    document.body.classList.toggle("dark", dark);
  }, [me, location.pathname]);

  useEffect(() => { setCheckin(readCheckin()); }, []);
  useEffect(() => { getFieldMe().then(setMe).catch((e) => setError(e?.message ?? "Falha ao carregar")); }, []);

  useEffect(() => { installFieldPresence(); }, []);

  useEffect(() => {
    if (typeof navigator !== "undefined") setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  useEffect(() => {
    const un = subscribeOutbox((s) => { setPending(s.pending); setFlushing(s.running); });
    return () => { un(); };
  }, []);

  async function signOut() { await logout(); navigate({ to: "/auth", replace: true }); }

  const gpsBadge = useMemo(() => {
    switch (gps.status) {
      case "active": {
        const acc = gps.coords.accuracyM ?? 0;
        const good = acc && acc <= 30;
        return {
          icon: MapPin,
          label: `GPS ${acc ? `${Math.round(acc)}m` : "ok"}`,
          textClassName: good ? "text-primary" : "text-warning",
          title: `Localização ativa · precisão ${acc ? Math.round(acc) + " m" : "—"}`,
        };
      }
      case "locating":
        return { icon: Crosshair, textClassName: "text-muted-foreground animate-pulse", title: "Obtendo localização" };
      case "denied":
        return { icon: MapPinOff, textClassName: "text-destructive", title: "Permissão negada" };
      case "unsupported":
        return { icon: MapPinOff, textClassName: "text-destructive", title: "Sem suporte" };
      default:
        return { icon: Crosshair, textClassName: "text-muted-foreground", title: "GPS" };
    }
  }, [gps]);

  const content = (() => {
    if (error) {
      return (
        <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" onClick={() => window.location.reload()}>Tentar novamente</Button>
        </div>
      );
    }
    if (!me) {
      return (
        <div className="flex min-h-screen items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      );
    }
    const role = me.primaryRole;
    // O relógio do topo saiu junto com o nome e a data — agora é a home que
    // mostra a saudação com horário, então nada de relógio aqui.
    const GpsIcon = gpsBadge.icon;
    const isConsultantRoute = location.pathname.includes("/consultor");
    return (
      <div className={`min-h-screen bg-background text-foreground ${isMobile ? "pb-24" : "pb-10"}`}>
        <header className="sticky top-0 z-30 border-b border-border/60 bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
          <div className={`mx-auto flex items-center justify-between gap-3 px-4 py-3 ${isMobile ? "max-w-lg" : "max-w-5xl"}`}>
            <div className="flex min-w-0 items-center gap-3">
              {/* Só a marca no topo: nome e data ficam na home, abaixo do menu. */}
              <img src={vertexLogo} alt="Vertex" className="h-10 w-auto shrink-0 object-contain" />
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <span className={`p-1.5 ${gpsBadge.textClassName}`} title={gpsBadge.title}>
                <GpsIcon className="h-4 w-4" />
              </span>
              <button
                onClick={() => { setFlushing(true); flushOutbox().finally(() => setFlushing(false)); }}
                className={`relative p-1.5 ${online ? "text-primary" : "text-warning"}`}
                title={online ? "Online" : "Offline"}
              >
                {flushing ? <Loader2 className="h-4 w-4 animate-spin" /> : online ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
                {pending > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 min-w-[15px] rounded-full bg-warning px-1 text-[9px] font-semibold leading-[15px] text-warning-foreground">
                    {pending}
                  </span>
                )}
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="relative h-9 w-9 text-foreground"
                title={alertCount > 0 ? `${alertCount} alerta(s)` : "Notificações"}
                onClick={() => {
                  // Os alertas ficam no painel do consultor: fora dele, navega
                  // até lá e a tela abre a lista de alertas ao montar.
                  if (isConsultantRoute) requestOpenFieldAlerts();
                  else if (role === "consultor" || me.roles?.includes("consultor")) {
                    sessionStorage.setItem("vertex.field.selectedFarm.v1", "__alertas__");
                    navigate({ to: "/campo/consultor" });
                  }
                }}
              >
                <Bell className="h-4 w-4" />
                {alertCount > 0 && (
                  <span className="absolute right-0.5 top-0.5 min-w-[15px] rounded-full bg-destructive px-1 text-[9px] font-semibold leading-[15px] text-destructive-foreground">
                    {alertCount > 99 ? "99+" : alertCount}
                  </span>
                )}
              </Button>
              {install && (
                <Button variant="ghost" size="icon" className="h-9 w-9 text-foreground" onClick={install.show} title="Instalar">
                  <Download className="h-4 w-4" />
                </Button>
              )}
              {me.isAdmin && (
                <Button variant="ghost" size="icon" className="h-9 w-9 text-foreground" onClick={() => navigate({ to: "/dashboard" })} title="Admin">
                  <LayoutDashboard className="h-4 w-4" />
                </Button>
              )}
              <Button variant="ghost" size="icon" className="h-9 w-9 text-foreground" onClick={signOut} title="Sair">
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </header>

        {!isMobile && !isConsultantRoute && <FieldDesktopNav role={role} />}

        <main className={`mx-auto px-4 py-4 ${isMobile ? "max-w-lg" : "max-w-2xl"}`}>
          {me.assignments.length > 0 && <OfflinePreparation userId={me.user.id} />}
          {checkin || isConsultantRoute ? (
            <Outlet />
          ) : (
            <CheckinGate
              me={me}
              gps={gps}
              onDone={(c) => setCheckin(c)}
            />
          )}
        </main>

        {isMobile && !isConsultantRoute && <FieldBottomNav role={role} />}
      </div>
    );
  })();

  return content;
}

function CheckinGate({
  me, gps, onDone,
}: {
  me: FieldMe;
  gps: GpsState;
  onDone: (v: { farmId?: string; at: number }) => void;
}) {
  const [farmId, setFarmId] = useState<string>(me.assignments?.[0]?.farm?.id ?? "");
  const [sheetOpen, setSheetOpen] = useState(false);
  const isMonitor = me.primaryRole === "monitor";

  const farm = (me.assignments || []).find((a) => a.farm?.id === farmId)?.farm;
  const companyId = farm?.companyId ?? (me.companies && me.companies.length > 0 ? me.companies[0].id : (me.assignments && me.assignments.length > 0 ? me.assignments[0].farm?.companyId : undefined));
  const gpsReady = gps.status === "active";
  const requireGeolocation = me.companies?.find((c) => c.id === companyId)?.requireGeolocation ?? true;
  const canOpen = !!companyId && !!farmId && (isMonitor || gpsReady || !requireGeolocation);

  function startMonitor() {
    if (!farmId) return;
    const stamp = { farmId, at: Date.now() };
    localStorage.setItem(checkinKey(), JSON.stringify(stamp));
    onDone(stamp);
  }

  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-5 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/15 text-primary">
        <ShieldCheck className="h-8 w-8" />
      </div>
      <div className="space-y-1">
        <h1 className="text-lg font-semibold text-foreground">{isMonitor ? "Escolha a propriedade" : "Check-in obrigatório"}</h1>
        <p className="max-w-xs text-sm text-muted-foreground">
          {isMonitor ? "Selecione a propriedade onde você vai trabalhar para começar." : "Confirme sua localização para liberar registros de sangria, produção, ocorrências e agenda."}
        </p>
      </div>

      {(me.assignments || []).length > 0 && (
        <div className="w-full max-w-xs space-y-3 text-left">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Fazenda</label>
            <select
              value={farmId}
              onChange={(e) => setFarmId(e.target.value)}
              className="w-full rounded-xl border border-border/60 bg-card px-3 py-2.5 text-sm text-foreground"
            >
              {(me.assignments || []).filter(a => a?.farm?.id).map((a) => (
                <option key={a.id} value={a.farm.id}>{a.farm.name}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {!isMonitor && <div className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${
        gpsReady
          ? "border-primary/40 bg-primary/10 text-primary"
          : gps.status === "denied" || gps.status === "unsupported"
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "border-muted-foreground/30 bg-muted text-muted-foreground"
      }`}>
        {gpsReady ? <MapPin className="h-3.5 w-3.5" /> : gps.status === "denied" ? <MapPinOff className="h-3.5 w-3.5" /> : <Crosshair className="h-3.5 w-3.5 animate-pulse" />}
        {gpsReady
          ? `GPS ativo · ${gps.coords.accuracyM ? Math.round(gps.coords.accuracyM) + " m" : "ok"}`
          : gps.status === "denied"
          ? "Permissão de localização negada"
          : gps.status === "unsupported"
          ? "Dispositivo sem GPS"
          : "Obtendo localização…"}
      </div>}

      {!isMonitor && !requireGeolocation && (
        <p className="max-w-xs text-[11px] font-medium text-warning">
          Validação de geolocalização desligada em Configurações — não é preciso esperar o GPS.
        </p>
      )}

      <Button className="h-12 w-full max-w-xs rounded-xl text-base font-semibold" disabled={!canOpen} onClick={() => isMonitor ? startMonitor() : setSheetOpen(true)}>
        {isMonitor ? "Começar nesta propriedade" : "Fazer check-in"}
      </Button>

      <p className="max-w-xs text-[11px] text-muted-foreground/80">
        {isMonitor ? "Você poderá trocar de propriedade pelo botão no topo." : "Sem check-in, apenas visualização básica está disponível. O check-in expira em 12h."}
      </p>

      {companyId && !isMonitor && (
        <CheckinSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          companyId={companyId}
          farmId={farmId || undefined}
          farmName={farm?.name}
          farmLat={farm?.latitude}
          farmLng={farm?.longitude}
          checkinRadiusM={farm?.checkinRadiusM}
          coords={gpsReady ? gps.coords : null}
          requireGeolocation={requireGeolocation}
          onDone={onDone}
        />
      )}
    </div>
  );
}
