/**
 * Fila de sincronização offline.
 *
 * Uso:
 *   await enqueueMutation({ path: "/occurrences", method: "POST", body: {...} });
 *   await flushOutbox();  // dispara envio manual (ou automático quando volta online)
 *
 * A fila persiste em IndexedDB e é reprocessada quando o navegador
 * volta a ficar online. Cada item recebe um UUID de idempotência
 * enviado no header `x-idempotency-key` para o backend deduplicar.
 */

import { ApiError, apiRequest, offlineUserId } from "@/lib/api";
import { attachmentIds, deleteAttachments, resolveAttachments } from "./attachments";
import { idbGet, idbDelete, idbGetAll, idbPut } from "./idb";

export type OutboxItem = {
  id?: number;
  owner?: string;
  tapperKey?: string;
  key: string; // UUID de idempotência
  path: string;
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  body?: any;
  createdAt: number;
  attempts: number;
  lastError?: string;
  // É registrado a cada falha de envio. Itens antigos podem não ter este campo,
  // pois ele não existia quando a falha aconteceu.
  lastFailedAt?: number;
  // true quando o item não deve mais ser reenviado automaticamente (erro de
  // validação/permissão/rota inexistente, ou excedeu o limite de tentativas)
  // — precisa de ação manual (descartar) em vez de ficar tentando para sempre.
  permanentlyFailed?: boolean;
  label?: string; // rótulo humano (ex: "Ocorrência: Vazamento")
};

type Listener = (state: { pending: number; running: boolean; failedCount: number }) => void;
const listeners = new Set<Listener>();
let running = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

export function mutationKey() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "id-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

async function notify() {
  const all = await listOutbox();
  const failedCount = all.filter((it) => it.permanentlyFailed).length;
  listeners.forEach((l) => l({ pending: all.length, running, failedCount }));
}

export function subscribeOutbox(l: Listener) {
  listeners.add(l);
  notify();
  return () => listeners.delete(l);
}

export async function outboxCount() {
  return (await listOutbox()).length;
}

export async function listOutbox(): Promise<OutboxItem[]> {
  const owner = offlineUserId();
  return (await idbGetAll<OutboxItem>("outbox"))
    .filter(it => !it.owner || it.owner === owner)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function enqueueMutation(input: {
  key?: string;
  tapperKey?: string;
  path: string;
  method: OutboxItem["method"];
  body?: any;
  label?: string;
}) {
  const item: OutboxItem = {
    owner: offlineUserId() ?? undefined,
    key: input.key ?? mutationKey(),
    tapperKey: input.tapperKey,
    path: input.path,
    method: input.method,
    body: input.body,
    createdAt: Date.now(),
    attempts: 0,
    label: input.label,
  };
  await idbPut("outbox", item);
  notify();
  return item.key;
}

// Um registro pode continuar outro que ainda está na fila (`.../queued:<chave>`).
// Devolve o endereço com o id real, ou null se o primeiro ainda não foi enviado.
export async function resolveQueuedPath(path: string): Promise<string | null> {
  const key = /queued:([\w-]+)$/.exec(path)?.[1];
  if (!key) return path;
  const sent = await idbGet<{ id: string }>("cache", "sent:" + key);
  return sent ? path.replace("queued:" + key, sent.id) : null;
}

// Reenvia um item específico. Chamado só pela ação manual da tela: itens com
// falha permanente continuam ignorados pelo flush automático.
async function sendItem(it: OutboxItem) {
  if (it.owner && it.owner !== offlineUserId()) throw new Error("Sessão alterada");
  const path = await resolveQueuedPath(it.path);
  if (!path) {
    const start = (await listOutbox()).find((other) => it.path.endsWith("queued:" + other.key));
    if (start && !start.permanentlyFailed) throw new Error("Aguardando o envio do registro inicial");
    throw new ApiError("O registro inicial desta operação não foi enviado", 404);
  }
  // As fotos sobem antes; se caírem no meio, as já enviadas não se repetem.
  const body = await resolveAttachments(it.body);
  const saved = await apiRequest<{ id?: string } | undefined>(path, {
    method: it.method,
    signal: AbortSignal.timeout(20000),
    headers: { "x-idempotency-key": it.key },
    body: body != null ? JSON.stringify(body) : undefined,
  });
  if (it.method === "POST" && saved?.id) await idbPut("cache", { key: "sent:" + it.key, id: saved.id, at: Date.now() });
  await idbDelete("outbox", it.id!);
  await deleteAttachments(attachmentIds(it.body)).catch(() => undefined);
}

function recordFailure(it: OutboxItem, error: unknown) {
  it.lastError = String((error as any)?.message ?? error).slice(0, 300);
  it.lastFailedAt = Date.now();

  // Quedas de rede e indisponibilidade temporária não esgotam as tentativas.
  if (!(error instanceof ApiError) || error.status >= 500 || error.status === 429) {
    return;
  }
  it.attempts = (it.attempts ?? 0) + 1;
  const isClientError = [400, 401, 403, 404].includes(error.status);
  if (it.attempts >= 5 || isClientError) {
    it.permanentlyFailed = true;
    it.lastError = `[FALHA] ${it.lastError}`;
  }
}

export async function flushOutbox(): Promise<{ sent: number; failed: number }> {
  if (!offlineUserId() || running) return { sent: 0, failed: 0 };
  if (typeof navigator !== "undefined" && !navigator.onLine) return { sent: 0, failed: 0 };
  running = true;
  let sent = 0;
  let failed = 0;
  try {
    await notify();
    const items = await listOutbox();
    for (const it of items) {
      // Itens já marcados como falha permanente não são reenviados sozinhos —
      // dependem de ação manual para não tentar para sempre contra uma rota
      // que nunca vai funcionar.
      if (it.permanentlyFailed) continue;
      if (!offlineUserId() || (it.owner && it.owner !== offlineUserId())) break;
      try {
        await sendItem(it);
        sent++;
      } catch (e: any) {
        recordFailure(it, e);
        await idbPut("outbox", it);
        failed++;
        if (!it.permanentlyFailed) {
          // Sinal oscilando: não espere a próxima checagem de rotina.
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => { flushOutbox().catch(() => undefined); }, 15_000);
          break;
        }
      }
      await notify();
    }
  } finally {
    running = false;
    await notify();
  }
  return { sent, failed };
}

export async function retryOutboxItem(id: number): Promise<{ ok: boolean; error?: string }> {
  if (running) return { ok: false, error: "Já existe uma sincronização em andamento." };
  if (typeof navigator !== "undefined" && !navigator.onLine) return { ok: false, error: "Sem conexão." };
  const item = await idbGet<OutboxItem>("outbox", id);
  if (!item) return { ok: false, error: "Item não encontrado na fila." };

  running = true;
  await notify();
  try {
    await sendItem(item);
    return { ok: true };
  } catch (e: any) {
    recordFailure(item, e);
    await idbPut("outbox", item);
    return { ok: false, error: item.lastError };
  } finally {
    running = false;
    await notify();
  }
}

export async function clearFailedOutboxItems(): Promise<number> {
  const failed = (await listOutbox()).filter((it) => it.permanentlyFailed);
  for (const item of failed) await idbDelete("outbox", item.id!);
  await notify();
  return failed.length;
}

export async function clearOutboxItem(id: number) {
  await idbDelete("outbox", id);
  notify();
}
