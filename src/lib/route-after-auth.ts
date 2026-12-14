import type { useNavigate } from "@tanstack/react-router";
import { getFieldMe } from "@/lib/field.functions";

// Decide pra onde mandar o usuário depois de autenticado (login ou troca de
// senha obrigatória concluída): senha temporária pendente > papel > painel.
export async function routeAfterAuth(navigate: ReturnType<typeof useNavigate>) {
  try {
    // Uma resposta local não comprova que o painel online está acessível.
    const me = await getFieldMe(true);
    if (me.user.mustChangePassword) {
      navigate({ to: "/definir-senha", replace: true });
      return;
    }
    if (!navigator.onLine) {
      navigate({ to: "/campo", replace: true });
      return;
    }
    const isConsultant = me.primaryRole === "consultor";
    const isMonitor = me.primaryRole === "monitor";
    const isAdmin = !!me.isAdmin;

    if (isMonitor && !isAdmin) {
      navigate({ to: "/campo", replace: true });
    } else if (isConsultant && !isAdmin) {
      navigate({ to: "/campo/consultor", replace: true });
    } else {
      if (me.assignments.length) {
        // Quem abre o painel também pode sair para o campo sem visitar a tela de sincronização.
        void import("./offline/prepare-field-data")
          .then(({ prepareFieldOfflineData }) => prepareFieldOfflineData(true))
          .catch(() => undefined);
      }
      navigate({ to: "/dashboard", replace: true });
    }
  } catch {
    navigate({ to: "/campo", replace: true });
  }
}
