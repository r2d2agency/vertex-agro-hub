import { offlineUserId, ApiError, apiRequest, isNetworkWeak, setAuthTokens } from "@/lib/api";
import { enqueueMutation, flushOutbox, mutationKey } from "@/lib/offline/queue";
import { idbGet, idbPut } from "@/lib/offline/idb";
import { attachmentIds, deleteAttachments, resolveAttachments } from "@/lib/offline/attachments";
import { quickIfCached } from "@/lib/offline/cached-request";
import type { TappingRecord } from "@/lib/sangrias.functions";


export type FieldMe = {
  user: { id: string; email: string; fullName?: string | null; mustChangePassword?: boolean };
  roles: string[];
  primaryRole: string;
  isAdmin: boolean;
  companies: Array<{ id: string; name: string; legalName?: string | null; requireGeolocation?: boolean }>;
  assignments: Array<{
    id: string;
    role: string;
    startAt: string;
    endAt: string | null;
    farm: {
      id: string;
      name: string;
      companyId: string;
      timezone?: string | null;
      city?: string | null;
      state?: string | null;
      latitude?: number | null;
      longitude?: number | null;
      checkinRadiusM?: number | null;
      photoUrls: string[];
      plots: Array<{ id: string; name: string; treeCount?: number | null; tappingSystem?: string | null }>;
    };
  }>;
};

export type FieldTapper = { id: string; fullName: string; nickname?: string | null };
export type FieldTappingTable = { id: string; name: string; notation?: string | null; frequencyDays?: number | null; restDays?: number | null; workDaysCycle?: number | null; cutType?: string | null; stimulation?: string | null };
// Tabela vinculada a um sangrador específico, com a quantidade de árvores
// prevista pra ele naquela tabela (em vez de vir do talhão).
export type FieldTapperTable = FieldTappingTable & { linkId: string; treeCount: number | null; plotId?: string | null };

export type Coords = { latitude: number; longitude: number; accuracyM?: number };

export async function listFieldTappers(companyId: string, farmId: string, fresh = false) {
  const qs = new URLSearchParams({ companyId, farmId });
  const key = `field:${offlineUserId()}:tappers:${companyId}:${farmId}`;
  try {
    const data = await apiRequest<FieldTapper[]>(`/field/tappers?${qs.toString()}`, await quickIfCached(key, fresh));
    await idbPut("cache", { key, data, at: Date.now() });
    return data;
  } catch (e) {
    if (fresh || (e instanceof ApiError && e.status < 500)) throw e;
    const cached = await idbGet<{ key: string; data: FieldTapper[] }>("cache", key);
    if (cached?.data) return cached.data;
    throw e;
  }
}

// Talhão do sangrador no campo: total de árvores do talhão, quanto está
// alocado a ele e as tabelas vinculadas (com a quantidade de cada tabela).
export type FieldTapperPlot = {
  id: string;
  name: string;
  code: string | null;
  treeCount: number | null;
  assignedTreeCount: number | null;
  tables: Array<{ tappingTableId: string; name: string; notation: string | null; treeCount: number | null }>;
};

export async function listFieldTapperPlots(companyId: string, tapperKey: string, farmId: string, fresh = false) {
  const qs = new URLSearchParams({ companyId, tapperKey, farmId });
  const key = `field:${offlineUserId()}:tapper-plots:${companyId}:${tapperKey}:${farmId}`;
  try {
    const data = await apiRequest<FieldTapperPlot[]>(`/field/tapper-plots?${qs.toString()}`, await quickIfCached(key, fresh));
    await idbPut("cache", { key, data, at: Date.now() });
    return data;
  } catch (e) {
    if (fresh || (e instanceof ApiError && e.status < 500)) throw e;
    const cached = await idbGet<{ key: string; data: FieldTapperPlot[] }>("cache", key);
    if (cached?.data) return cached.data;
    throw e;
  }
}

export async function listFieldTappingTables(companyId: string, fresh = false) {
  const qs = new URLSearchParams({ companyId });
  const key = `field:${offlineUserId()}:tapping-tables:${companyId}`;
  try {
    const data = await apiRequest<FieldTappingTable[]>(`/field/tapping-tables?${qs.toString()}`, await quickIfCached(key, fresh));
    await idbPut("cache", { key, data, at: Date.now() });
    return data;
  } catch (e) {
    if (fresh || (e instanceof ApiError && e.status < 500)) throw e;
    const cached = await idbGet<{ key: string; data: FieldTappingTable[] }>("cache", key);
    if (cached?.data) return cached.data;
    throw e;
  }
}

export async function listFieldTapperTables(companyId: string, tapperKey: string, plotId?: string, fresh = false): Promise<FieldTapperTable[]> {
  const qs = new URLSearchParams({ companyId, tapperKey });
  if (plotId) qs.set("plotId", plotId);
  const key = `field:${offlineUserId()}:tapper-tables:${companyId}:${tapperKey}:${plotId ?? ""}`;
  try {
    const links = await apiRequest<Array<{
      id: string; treeCount: number | null;
      tappingTable: { id: string; name: string; notation: string | null; frequencyDays: number | null; restDays: number | null; workDaysCycle: number | null; cutType: string | null; stimulation: string | null } | null;
    }>>(`/field/tapper-tables?${qs.toString()}`, await quickIfCached(key, fresh));
    const data = links
      .filter((l) => l.tappingTable)
      .map((l) => ({ ...(l.tappingTable as FieldTappingTable), linkId: l.id, treeCount: l.treeCount }));
    await idbPut("cache", { key, data, at: Date.now() });
    return data;
  } catch (e) {
    if (fresh || (e instanceof ApiError && e.status < 500)) throw e;
    const cached = await idbGet<{ key: string; data: FieldTapperTable[] }>("cache", key);
    if (cached?.data) return cached.data;
    throw e;
  }
}

export async function getFieldMe(fresh = false): Promise<FieldMe> {
  const owner = offlineUserId();
  const FIELD_ME_CACHE_KEY = "field:me:" + owner;
  try {
    const data = await apiRequest<FieldMe>("/field/me", await quickIfCached(FIELD_ME_CACHE_KEY, fresh));
    if (owner && data.user.id === owner) await idbPut("cache", { key: FIELD_ME_CACHE_KEY, ...data });
    return data;
  } catch (e) {
    if (fresh || (e instanceof ApiError && e.status < 500) || !owner || owner !== offlineUserId()) throw e;
    const cached = await idbGet<FieldMe & { key: string }>("cache", FIELD_ME_CACHE_KEY);
    if (cached) return cached;
    if (!navigator.onLine) throw new Error("Esta conta ainda não tem dados neste aparelho. Entre com internet para preparar o acesso offline.");
    throw e;
  }
}

// Quem registra no campo não espera a rede: passado esse tempo, o registro
// fica na fila do aparelho e sobe sozinho (a chave evita envio em dobro).
const SUBMIT_TIMEOUT_MS = 3000;

// Fotos costumam terminar de subir enquanto o formulário é preenchido. Se não
// terminaram, o registro vai para a fila com elas.
async function bodyReadyToSend(body: any) {
  if (!attachmentIds(body).length) return body;
  return Promise.race([
    resolveAttachments(body).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
  ]);
}

export async function captureLocation(timeout = 10000): Promise<Coords | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return null;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({
        latitude: p.coords.latitude,
        longitude: p.coords.longitude,
        accuracyM: p.coords.accuracy,
      }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout }
    );
  });
}

async function submit<T = unknown>(path: string, method: "POST" | "PATCH" | "PUT" | "DELETE", body: any, label: string, tapperKey?: string): Promise<{ queued: false; data: T } | { queued: true; key: string }> {
  const owner = offlineUserId();
  if (!owner) throw new Error("Entre novamente para registrar dados de campo.");
  const key = mutationKey();
  // Se já está online, tenta enviar direto — só cai na fila offline se a
  // tentativa falhar (rede caiu na hora, servidor fora) ou se o dispositivo
  // já estiver offline. Antes, todo registro ia direto pra fila e só saía
  // de lá com uma ação manual ou uma transição offline→online do navegador,
  // então ficava "pendente" mesmo com internet normal.
  const ready = isNetworkWeak() ? null : await bodyReadyToSend(body);
  if (ready) {
    try {
      const data = await apiRequest<T>(path, {
        method, body: JSON.stringify(ready), headers: { "x-idempotency-key": key },
        signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
      });
      void deleteAttachments(attachmentIds(body)).catch(() => undefined);
      return { queued: false, data };
    } catch (error: any) {
      // Conflitos e erros de validação foram recebidos pelo servidor: não devem
      // virar fila offline, pois isso mascara o erro e pode duplicar operações.
      if (error?.status >= 400 && error.status < 500) throw error;
      // Falhas de rede/servidor ficam na fila para replay posterior.
    }
  }
  if (owner !== offlineUserId()) throw new Error("Sessão alterada");
  await enqueueMutation({ key, path, method, body, label, tapperKey });
  if (!isNetworkWeak()) void flushOutbox().catch(() => undefined);
  return { queued: true, key };
}

export function completeFieldTask(id: string) {
  return submit("/scheduled-tasks/" + id, "PATCH", { status: "concluida" }, "Conclusão de tarefa");
}

export function submitTapping(input: {
  companyId: string; farmId?: string; plotId?: string;
  tappingTableId?: string; date: string; sangradorName: string;
  tapperId?: string | null; taskExtent?: string | null; endPeriod?: string | null;
  treesExpected?: number | null; treesTapped?: number | null; liters?: number | null; drcPercent?: number | null;
  dryKg?: number | null; adherencePct?: number | null; notes?: string;
  status?: string; quality?: string; tableCondition?: string;
  photoUrls?: string[]; audioUrl?: string | null;
  divergent?: boolean;
  allowDuplicate?: boolean;
}, tapperKey?: string) {
  const data = { ...input };
  if (data.tapperId === null) delete data.tapperId;
  if (data.taskExtent === null) delete data.taskExtent;
  if (data.endPeriod === null) delete data.endPeriod;
  if (data.treesExpected === null) delete data.treesExpected;
  if (data.treesTapped === null) delete data.treesTapped;
  if (data.liters === null) delete data.liters;
  if (data.drcPercent === null) delete data.drcPercent;
  if (data.dryKg === null) delete data.dryKg;
  if (data.adherencePct === null) delete data.adherencePct;
  if (!data.photoUrls?.length) delete data.photoUrls;
  if (data.audioUrl === null || data.audioUrl === undefined) delete data.audioUrl;
  return submit<TappingRecord>("/tapping-records", "POST", data, `Sangria — ${input.sangradorName}`, tapperKey);
}

export function submitTappingUpdate(id: string, input: Record<string, unknown>) {
  return submit<TappingRecord>(`/tapping-records/${id}`, "PATCH", input, "Correção de sangria");
}

export function submitStimulation(input: {
  companyId: string; farmId?: string; plotId?: string;
  date: string; product: string; concentration?: string;
  tapperId?: string | null; tappingTableId?: string | null; reason?: string;
  treesStimulated?: number | null; doseMlPerTree?: number | null; sangradorPercent?: number | null; notes?: string;
}) {
  const data = { ...input };
  if (data.tapperId === null) delete data.tapperId;
  if (data.tappingTableId === null) delete data.tappingTableId;
  if (data.treesStimulated === null) delete data.treesStimulated;
  if (data.doseMlPerTree === null) delete data.doseMlPerTree;
  if (data.sangradorPercent === null) delete data.sangradorPercent;
  return submit("/stimulations", "POST", data, `Estimulação — ${input.product}`);
}

export function submitDelivery(input: {
  companyId: string; farmId?: string; plotId?: string;
  deliveryDate: string; vehiclePlate?: string; netWeightKg?: number | null;
  drcAvgPercent?: number | null; latexType?: string; notes?: string;
}) {
  const data = { ...input };
  if (data.netWeightKg === null) delete data.netWeightKg;
  if (data.drcAvgPercent === null) delete data.drcAvgPercent;
  return submit("/production-deliveries", "POST", data, `Produção — ${input.netWeightKg} kg`);
}

export function submitOccurrence(input: {
  companyId: string; farmId?: string; plotId?: string;
  date: string; type: string; severity: string; status: 'aberta' | 'em_andamento' | 'resolvida' | 'cancelada';
  title: string; description?: string; responsible?: string;
}) {
  return submit("/occurrences", "POST", input, `Ocorrência — ${input.title}`);
}

export function submitEvaluation(input: {
  companyId: string; targetUserId: string;
  ratedAt: string; rating: number; category: string;
  title?: string; notes?: string;
}) {
  return submit(`/people/${input.targetUserId}/evaluations`, "POST", input, "Avaliação de equipe");
}

export async function submitCheckin(input: {
  companyId: string; farmId?: string; plotId?: string;
  taskId?: string; latitude?: number; longitude?: number;
  accuracyM?: number; notes?: string; photoUrl?: string; strict?: boolean;
}) {
  return submit("/field/checkin", "POST", { ...input, recordedAt: new Date().toISOString() }, "Check-in GPS");
}

export async function submitOperationLog(input: any) {
  const desc = input.finishedAt ? "Finalizar Operação" : "Iniciar Operação";
  const { id, ...body } = input;
  const path = id ? `/operation-logs/${id}` : "/operation-logs";
  const method = id ? "PATCH" : "POST";
  // Online, `data` traz o id do registro criado (necessário para depois
  // "finalizar" a mesma operação).
  return submit<any>(path, method, body, desc);
}

export async function startOperationLog(input: Record<string, unknown>) {
  if (!isNetworkWeak()) {
    try {
      const data = await apiRequest<any>("/operation-logs", {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify(input),
      });
      return { localOnly: false as const, data };
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) throw error;
    }
  }
  return { localOnly: true as const };
}

export function submitFuelMovement(input: {
  companyId: string; farmId?: string; tankId: string; kind: "saida" | "entrada" | "ajuste";
  liters: number; occurredAt?: string; machineId?: string;
  operatorId?: string; hourmeter?: number; unitCost?: number;
  supplier?: string; notes?: string;
}) {
  return submit("/fuel-movements", "POST", input, `Abastecimento — ${input.liters} L`);
}

export function submitChecklist(input: {
  companyId: string; farmId?: string; machineId: string; operatorId?: string;
  kind?: string; performedAt?: string; hourmeter?: number;
  overallStatus?: string; notes?: string;
  items: Array<{ label: string; status: "ok" | "nok" | "na"; notes?: string }>;
  photoUrls?: string[];
}) {
  const data = { ...input };
  if (!data.photoUrls?.length) delete data.photoUrls;
  return submit("/machine-checklists", "POST", data, "Checklist de máquina");
}

export function submitInventoryMovement(input: {
  companyId: string; farmId?: string; itemId: string; kind: "entrada" | "saida" | "ajuste";
  quantity: number; occurredAt?: string;
  reason?: string; machineId?: string; supplier?: string;
  invoiceNumber?: string; unitCost?: number; notes?: string;
}) {
  return submit("/inventory-movements", "POST", input, `Insumo — ${input.kind} ${input.quantity}`);
}

export async function changePassword(currentPassword: string, newPassword: string) {
  const res = await apiRequest<{ ok: true; access_token?: string; refresh_token?: string }>('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  // Trocar a senha revoga a sessão anterior no backend; salva os tokens novos
  // (já emitidos pelo endpoint) para a sessão atual continuar funcionando.
  if (res.access_token && res.refresh_token) {
    setAuthTokens({ access_token: res.access_token, refresh_token: res.refresh_token });
  }
  return res;
}

export function isOffline() {
  if (typeof localStorage === "undefined") return false;
  const raw = localStorage.getItem("vertex:offline");
  return !!raw;
}