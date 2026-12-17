/**
 * Cópias das consultas do app de campo, por usuário e endereço.
 *
 * Quando a consulta pede um período que não foi baixado exatamente igual, usa
 * um período maior já salvo e filtra as linhas por dia, fazenda e status.
 */
import { getLocalIsoDate } from "@/lib/date-utils";
import { idbDelete, idbGet, idbGetAll, idbPut } from "./idb";

type Copy<T = unknown> = { key: string; data: T; at: number };

const KEEP_MS = 30 * 86400000;
const prefixOf = (owner: string) => `get:${owner}:`;

export async function saveOfflineCopy(owner: string, path: string, data: unknown) {
  await idbPut("cache", { key: prefixOf(owner) + path, data, at: Date.now() });
}

export async function findOfflineCopy<T>(owner: string, path: string): Promise<{ data: T } | undefined> {
  const exact = await idbGet<Copy<T>>("cache", prefixOf(owner) + path);
  if (exact) return exact;
  const [pathname, query] = path.split("?");
  const wanted = new URLSearchParams(query);
  const from = wanted.get("from")?.slice(0, 10);
  const to = wanted.get("to")?.slice(0, 10);
  if (!from || !to) return undefined;

  const candidates = (await idbGetAll<Copy>("cache"))
    .filter((c) => c.key.startsWith(prefixOf(owner) + pathname + "?") && Array.isArray(c.data))
    .sort((a, b) => b.at - a.at);
  for (const copy of candidates) {
    const saved = new URLSearchParams(copy.key.slice(copy.key.indexOf("?") + 1));
    if (!saved.get("from") || saved.get("from")!.slice(0, 10) > from) continue;
    if (!saved.get("to") || saved.get("to")!.slice(0, 10) < to) continue;
    const names = new Set([...wanted.keys(), ...saved.keys()].filter((n) => !["from", "to", "limit"].includes(n)));
    const narrower: string[] = [];
    const compatible = [...names].every((name) => {
      if (wanted.get(name) === saved.get(name)) return true;
      if (!saved.has(name) && (name === "farmId" || name === "status")) return narrower.push(name) > 0;
      return false;
    });
    if (!compatible) continue;
    const rows = copy.data as Record<string, unknown>[];
    if (rows.some((row) => !rowDay(row))) continue;
    const data = rows.filter((row) => {
      const day = rowDay(row)!;
      return day >= from && day <= to && narrower.every((name) => row[name] === wanted.get(name));
    });
    return { data: data as T };
  }
  return undefined;
}

function rowDay(row: Record<string, unknown>) {
  const value = row.date ?? row.scheduledAt ?? row.deliveryDate ?? row.conductedAt;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return undefined;
  // Datas civis chegam como meia-noite UTC e não podem voltar um dia no fuso local.
  return /^\d{4}-\d{2}-\d{2}($|T00:00:00(\.000)?Z$)/.test(value) ? value.slice(0, 10) : getLocalIsoDate(new Date(value));
}

export async function pruneOfflineCopies() {
  const old = (await idbGetAll<Copy>("cache"))
    .filter((c) => /^(get|sent):/.test(c.key) && Date.now() - c.at > KEEP_MS);
  for (const copy of old) await idbDelete("cache", copy.key);
}
