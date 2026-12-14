import { useEffect, useState } from "react";
import { getLocalIsoDate } from "@/lib/date-utils";
import { offlineUserId } from "@/lib/api";
import { idbGet } from "@/lib/offline/idb";
import { prepareFieldOfflineData, readinessKey } from "@/lib/offline/prepare-field-data";
import { flushOutbox } from "@/lib/offline/queue";

type Snapshot = { today: string; tomorrow: string; at: number };

async function hasAppShell() {
  if (!navigator.serviceWorker?.controller || !window.caches) return false;
  const pages = await Promise.all(["/campo", "/campo/sangria", "/campo/agenda", "/auth"]
    .map(path => caches.match(path)));
  return pages.every(page => page?.ok);
}

export function OfflinePreparation({ userId }: { userId: string }) {
  const [status, setStatus] = useState("Verificando dados offline…");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let disposed = false;
    let busy = false;
    let lastAttempt = 0;
    let failed = false;
    const show = (message: string) => { if (!disposed) setStatus(message); };

    async function check(force = false) {
      if (disposed || busy || userId !== offlineUserId()) return;
      busy = true;
      try {
        const today = getLocalIsoDate();
        const saved = await idbGet<Snapshot>("cache", readinessKey(userId));
        const current = saved?.today === today;
        const stale = failed || !current || Date.now() - saved.at > 30 * 60_000;
        if (navigator.onLine && (force || (stale && Date.now() - lastAttempt > 5 * 60_000))) {
          failed = true;
          lastAttempt = Date.now();
          show("Baixando dados de hoje e amanhã…");
          await flushOutbox();
          const result = await prepareFieldOfflineData(true);
          if (result.errors.length) {
            show("Download incompleto. Toque para tentar novamente.");
            return;
          }
          failed = false;
        } else if (failed || !current) {
          show(saved?.tomorrow === today
            ? "Dados salvos até hoje. Conecte-se para baixar amanhã."
            : "Dados incompletos. Conecte-se e toque para baixar.");
          return;
        }
        const confirmed = await idbGet<Snapshot>("cache", readinessKey(userId));
        if (confirmed?.today !== getLocalIsoDate()) throw new Error("Data alterada");
        show(await hasAppShell()
          ? "Pronto para trabalhar offline · hoje e amanhã"
          : "Dados salvos. Aguardando instalação offline do app.");
      } catch {
        show("Não foi possível atualizar. Toque para tentar novamente.");
      } finally {
        busy = false;
      }
    }
    const refresh = () => void check(true);
    const inspect = () => void check();
    void check(true);
    const timer = window.setInterval(inspect, 60_000);
    window.addEventListener("online", refresh);
    window.addEventListener("vertex-field-prepared", inspect);
    navigator.serviceWorker?.addEventListener("controllerchange", inspect);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("vertex-field-prepared", inspect);
      navigator.serviceWorker?.removeEventListener("controllerchange", inspect);
    };
  }, [userId, retry]);

  return (
    <button type="button" aria-live="polite" disabled={status.startsWith("Baixando")}
      onClick={() => setRetry(value => value + 1)}
      className={`mb-3 w-full rounded-lg px-3 py-2 text-sm ${status.startsWith("Pronto") ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
      {status}
    </button>
  );
}
