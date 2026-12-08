import { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "@/lib/api";
import { idbGet, idbPut } from "@/lib/offline/idb";

/** Produto de estimulação cadastrado por empresa. Só os ativos aparecem nos seletores. */
export type StimProduct = {
  id: string;
  companyId: string;
  name: string;
  active: boolean;
  sortOrder: number;
};

/** Lista padrão, usada sem empresa ou sem rede/cache. */
export const DEFAULT_STIM_PRODUCTS = ["Ethephon 48%", "Ethephon 25%", "Ethephon 5%", "Outro"];

export async function listStimProducts(companyId: string): Promise<StimProduct[]> {
  const key = `stim-products:${companyId}`;
  try {
    const data = await apiRequest<StimProduct[]>(`/stimulation-products?companyId=${encodeURIComponent(companyId)}`);
    await idbPut("cache", { key, data, at: Date.now() }).catch(() => undefined);
    return data;
  } catch (e) {
    const cached = await idbGet<{ key: string; data: StimProduct[] }>("cache", key).catch(() => undefined);
    if (cached?.data) return cached.data;
    throw e;
  }
}
export function createStimProduct(companyId: string, name: string) {
  return apiRequest<StimProduct>("/stimulation-products", {
    method: "POST", body: JSON.stringify({ companyId, name: name.trim() }),
  });
}
export function updateStimProduct(id: string, v: { name?: string; active?: boolean; sortOrder?: number }) {
  return apiRequest<StimProduct>(`/stimulation-products/${id}`, {
    method: "PATCH", body: JSON.stringify({ ...v, ...(v.name ? { name: v.name.trim() } : {}) }),
  });
}
export function deleteStimProduct(id: string) {
  return apiRequest<{ ok: true }>(`/stimulation-products/${id}`, { method: "DELETE" });
}

/**
 * Produtos da empresa. `names` traz só os ativos (para os seletores);
 * `items` traz todos, inclusive desativados (para o cadastro).
 */
export function useStimProducts(companyId?: string | null) {
  const [items, setItems] = useState<StimProduct[] | null>(null);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!companyId) { setItems(null); return; }
    setLoading(true);
    try { setItems(await listStimProducts(companyId)); }
    catch { setItems(null); }
    finally { setLoading(false); }
  }, [companyId]);

  useEffect(() => { void reload(); }, [reload]);

  const names = useMemo(
    () => (items ? items.filter((p) => p.active).map((p) => p.name) : DEFAULT_STIM_PRODUCTS),
    [items],
  );
  return { items: items ?? [], names, loading, reload };
}

/** Opções do seletor, mantendo um valor atual que esteja desativado ou fora do cadastro. */
export function stimProductOptions(names: string[], current?: string | null) {
  return current && !names.includes(current) ? [current, ...names] : names;
}
