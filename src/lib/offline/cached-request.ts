import { apiRequest } from "@/lib/api";
import { idbGet, idbPut } from "./idb";

// Só encurta a espera quando existe uma cópia para mostrar. No preparo
// (`fresh`) a espera continua longa, para concluir mesmo em internet lenta.
export async function quickIfCached(key: string, fresh = false) {
  return { quick: !fresh && Boolean(await idbGet("cache", key).catch(() => undefined)) };
}

export async function cachedApiRequest<T>(key: string, path: string): Promise<T> {
  try {
    const data = await apiRequest<T>(path, await quickIfCached(key));
    await idbPut("cache", { key, data, at: Date.now() });
    return data;
  } catch (error) {
    const cached = await idbGet<{ key: string; data: T }>("cache", key);
    if (cached) return cached.data;
    throw error;
  }
}
