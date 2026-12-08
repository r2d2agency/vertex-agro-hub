import { useSyncExternalStore } from "react";

// Ponte entre o sino de notificações do topo do app de campo e a tela que
// conhece os alertas (hoje, o painel do consultor). A tela publica a
// contagem; o sino mostra o número e, ao ser tocado, pede para abrir a lista.

let alertCount = 0;
const countListeners = new Set<() => void>();
const openListeners = new Set<() => void>();

export function setFieldAlertCount(count: number) {
  if (count === alertCount) return;
  alertCount = count;
  countListeners.forEach((listener) => listener());
}

export function useFieldAlertCount() {
  return useSyncExternalStore(
    (listener) => {
      countListeners.add(listener);
      return () => countListeners.delete(listener);
    },
    () => alertCount,
    () => 0,
  );
}

export function requestOpenFieldAlerts() {
  openListeners.forEach((listener) => listener());
}

export function onOpenFieldAlerts(listener: () => void) {
  openListeners.add(listener);
  return () => {
    openListeners.delete(listener);
  };
}
