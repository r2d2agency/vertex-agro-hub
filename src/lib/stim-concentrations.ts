import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";
import { idbGet, idbPut } from "@/lib/offline/idb";

/** Linha da tabela de concentração de estimulação (cadastro por empresa). */
export type StimConcentration = {
  id: string;
  companyId: string;
  percent: number;
  doseMl: number;
  ratio: string;
  sortOrder: number;
};

export type StimConcentrationInput = { percent: number; doseMl: number; ratio: string };

/** Tabela padrão, usada enquanto o cadastro não carrega ou sem conexão. */
export const DEFAULT_STIM_CONCENTRATIONS: StimConcentrationInput[] = [
  { percent: 1.0, doseMl: 13.9, ratio: "9/1" },
  { percent: 1.1, doseMl: 15.4, ratio: "8/1" },
  { percent: 1.3, doseMl: 17.4, ratio: "7/1" },
  { percent: 1.4, doseMl: 19.8, ratio: "6/1" },
  { percent: 1.7, doseMl: 23.2, ratio: "5/1" },
  { percent: 2.0, doseMl: 27.8, ratio: "4/1" },
  { percent: 2.5, doseMl: 34.7, ratio: "3/1" },
  { percent: 3.3, doseMl: 46.3, ratio: "2/1" },
];

const fmt1 = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 });

/** Texto gravado no campo `concentration` da estimulação, ex.: "1,0% (9/1)". */
export function stimConcentrationValue(c: StimConcentrationInput) {
  return `${fmt1(c.percent)}% (${c.ratio})`;
}

/** Texto da opção no seletor, ex.: "1,0% · 9/1 · 13,9 mL". */
export function stimConcentrationLabel(c: StimConcentrationInput) {
  return `${fmt1(c.percent)}% · ${c.ratio} · ${fmt1(c.doseMl)} mL`;
}

export function formatStimNumber(n: number) { return fmt1(n); }

export async function listStimConcentrations(companyId: string): Promise<StimConcentration[]> {
  const key = `stim-concentrations:${companyId}`;
  try {
    const data = await apiRequest<StimConcentration[]>(`/stimulation-concentrations?companyId=${encodeURIComponent(companyId)}`);
    await idbPut("cache", { key, data, at: Date.now() }).catch(() => undefined);
    return data;
  } catch (e) {
    const cached = await idbGet<{ key: string; data: StimConcentration[] }>("cache", key).catch(() => undefined);
    if (cached?.data) return cached.data;
    throw e;
  }
}
export function createStimConcentration(companyId: string, v: StimConcentrationInput) {
  return apiRequest<StimConcentration>("/stimulation-concentrations", {
    method: "POST", body: JSON.stringify({ companyId, ...v, ratio: v.ratio.trim() }),
  });
}
export function updateStimConcentration(id: string, v: StimConcentrationInput) {
  return apiRequest<StimConcentration>(`/stimulation-concentrations/${id}`, {
    method: "PATCH", body: JSON.stringify({ ...v, ratio: v.ratio.trim() }),
  });
}
export function deleteStimConcentration(id: string) {
  return apiRequest<{ ok: true }>(`/stimulation-concentrations/${id}`, { method: "DELETE" });
}

/**
 * Opções do seletor de concentração. Usa o cadastro da empresa e cai na tabela
 * padrão se não houver empresa ou a API falhar sem cache.
 */
export function useStimConcentrations(companyId?: string | null) {
  const [rows, setRows] = useState<StimConcentrationInput[]>(DEFAULT_STIM_CONCENTRATIONS);
  const [items, setItems] = useState<StimConcentration[]>([]);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!companyId) { setItems([]); setRows(DEFAULT_STIM_CONCENTRATIONS); return; }
    setLoading(true);
    try {
      const data = await listStimConcentrations(companyId);
      setItems(data);
      setRows(data);
    } catch {
      setRows(DEFAULT_STIM_CONCENTRATIONS);
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => { void reload(); }, [reload]);

  return { rows, items, loading, reload };
}

/** Lista de opções {value,label}, mantendo um valor antigo que não está mais no cadastro. */
export function stimConcentrationOptions(rows: StimConcentrationInput[], current?: string | null) {
  const opts = rows.map((c) => ({ value: stimConcentrationValue(c), label: stimConcentrationLabel(c) }));
  if (current && !opts.some((o) => o.value === current)) opts.unshift({ value: current, label: current });
  return opts;
}

/** Dosagem (mL) da concentração escolhida, se ela vier do cadastro. */
export function stimConcentrationDose(rows: StimConcentrationInput[], value?: string | null) {
  return rows.find((c) => stimConcentrationValue(c) === value)?.doseMl;
}
