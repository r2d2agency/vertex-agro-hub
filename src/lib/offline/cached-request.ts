import { apiRequest } from "@/lib/api";
import { idbGet } from "./idb";

// Só encurta a espera quando existe uma cópia para mostrar. No preparo
// (`fresh`) a espera continua longa, para concluir mesmo em internet lenta.
export async function quickIfCached(key: string, fresh = false) {
  return { quick: !fresh && Boolean(await idbGet("cache", key).catch(() => undefined)) };
}

/** Consulta que fica salva no aparelho também quando feita pelo painel. */
export function cachedApiRequest<T>(path: string): Promise<T> {
  return apiRequest<T>(path, { offlineCopy: true });
}
