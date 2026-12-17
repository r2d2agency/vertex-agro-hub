import { ApiError, apiRequest, isNetworkWeak, offlineUserId } from "@/lib/api";
import { idbGet, idbPut } from "@/lib/offline/idb";
import { quickIfCached } from "@/lib/offline/cached-request";
import { submit } from "@/lib/offline/submit";
import { enqueueMutation, listOutbox } from "@/lib/offline/queue";

export type Tapper = {
  id: string;
  companyId: string;
  fullName: string;
  nickname: string | null;
  code: string | null;
  cpf: string | null;
  rg: string | null;
  birthDate: string | null;
  phone: string | null;
  photoUrl: string | null;
  addressCity: string | null;
  addressState: string | null;
  contractType: string | null;
  admissionDate: string | null;
  terminationDate: string | null;
  dailyRate: number | null;
  pisNumber: string | null;
  bankPixKey: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  status: string;
  notes: string | null;
  createdAt: string;
};

export type TapperStint = {
  id: string;
  tapperId: string;
  companyId: string;
  farmId: string;
  plotId: string | null;
  startAt: string;
  endAt: string | null;
  endReason: string | null;
  notes: string | null;
  farm: { id: string; name: string; code: string | null } | null;
};

export type TapperStats = { records: number; liters: number; dryKg: number; lastDate: string | null };

export type TapperListItem = Tapper & { stints: TapperStint[]; stats: TapperStats };

export type TapperActivity = {
  id: string;
  date: string;
  sangradorName: string;
  liters: number | null;
  dryKg: number | null;
  drcPercent: number | null;
  treesTapped: number | null;
  adherencePct: number | null;
  notes: string | null;
  farm: { id: string; name: string; code: string | null } | null;
};

export type TapperDetail = Tapper & {
  stints: TapperStint[];
  activity: TapperActivity[];
  totals: { records: number; liters: number; dryKg: number; trees: number };
};

export type TapperInput = Partial<Omit<Tapper, "id" | "companyId" | "createdAt">> & { fullName?: string };

export const TAPPER_CONTRACT_TYPES = [
  "CLT", "Diarista", "Parceiro", "Empreiteiro", "Autônomo", "Temporário",
] as const;

export const TAPPER_STATUS = [
  { value: "ativo", label: "Ativo" },
  { value: "afastado", label: "Afastado" },
  { value: "inativo", label: "Inativo" },
] as const;

export function listTappers(companyId: string) {
  return apiRequest<TapperListItem[]>(`/tappers?companyId=${encodeURIComponent(companyId)}`);
}

export function getTapper(id: string, companyId: string) {
  return apiRequest<TapperDetail>(`/tappers/${id}?companyId=${encodeURIComponent(companyId)}`);
}

export function createTapper(companyId: string, data: TapperInput) {
  return apiRequest<Tapper>(`/tappers`, {
    method: "POST",
    body: JSON.stringify({ companyId, ...clean(data) }),
  });
}

export function updateTapper(id: string, data: TapperInput) {
  return apiRequest<Tapper>(`/tappers/${id}`, { method: "PATCH", body: JSON.stringify(clean(data)) });
}

export function deleteTapper(id: string) {
  return apiRequest<{ ok: true }>(`/tappers/${id}`, { method: "DELETE" });
}

export function addTapperStint(id: string, input: {
  companyId: string; farmId: string; plotId?: string; startAt: string; notes?: string;
}) {
  return apiRequest<TapperStint>(`/tappers/${id}/stints`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function endTapperStint(id: string, stintId: string, companyId: string, endAt?: string, endReason?: string) {
  return apiRequest(`/tappers/${id}/stints/${stintId}/end`, {
    method: "PATCH",
    body: JSON.stringify({ companyId, endAt, endReason }),
  });
}

export function deleteTapperStint(id: string, stintId: string, companyId: string) {
  return apiRequest(`/tappers/${id}/stints/${stintId}?companyId=${encodeURIComponent(companyId)}`, {
    method: "DELETE",
  });
}

function clean(v: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (val === "" || val === undefined) continue;
    out[k] = val;
  }
  return out;
}

// ===== Fluxo do app de campo (monitor) =====
export type TapperLookup = {
  found: boolean;
  sameCompany: boolean;
  cpf: string;
  tapper: (Omit<Tapper, "id"> & { id: string | null }) | null;
  currentFarm: { id: string; name: string } | null;
};

export type PreRegistrationRole = "sangrador" | "monitor" | "operador";

export type TapperPreRegistration = {
  id: string;
  companyId: string;
  role: PreRegistrationRole;
  farmId: string | null;
  farmName: string | null;
  requestedById: string | null;
  requestedByName: string | null;
  reviewedById: string | null;
  personId: string | null;
  fullName: string;
  /** Apelido; sem nome completo, fullName traz o mesmo valor. */
  nickname: string | null;
  cpf: string | null;
  rg: string | null;
  birthDate: string | null;
  phone: string | null;
  addressCity: string | null;
  addressState: string | null;
  contractType: string | null;
  dailyRate: number | null;
  treesAssigned: number | null;
  taskPercent: number | null;
  tappingTableId: string | null;
  rgPhotoUrl: string | null;
  cpfPhotoUrl: string | null;
  notes: string | null;
  status: "pending" | "approved" | "rejected";
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export function lookupTapperByCpf(companyId: string, cpf: string) {
  return apiRequest<TapperLookup>(
    `/tappers/lookup?companyId=${encodeURIComponent(companyId)}&cpf=${encodeURIComponent(cpf)}`,
  );
}

export function upsertTapperByCpf(input: TapperInput & {
  companyId: string; cpf: string; farmId?: string; stintStartAt?: string;
}) {
  const { companyId, cpf, farmId, stintStartAt, ...rest } = input;
  return apiRequest<{ tapper: Tapper; created: boolean }>(`/tappers/upsert`, {
    method: "POST",
    body: JSON.stringify({ companyId, cpf, farmId, stintStartAt, ...clean(rest) }),
  });
}

export function listTapperPreRegistrations(
  companyId: string,
  opts: { status?: string; role?: PreRegistrationRole } = {},
) {
  const { status = "pending", role } = opts;
  const params = new URLSearchParams({ companyId, status });
  if (role) params.set("role", role);
  return apiRequest<TapperPreRegistration[]>(`/tappers/pre-registrations?${params.toString()}`);
}

/** Pré-cadastros feitos neste aparelho que ainda não chegaram ao RH. */
export async function listQueuedPreRegistrations(companyId: string, role: PreRegistrationRole) {
  return (await listOutbox())
    .filter((item) => item.path === "/tappers/pre-registrations" && item.body?.companyId === companyId && item.body.role === role)
    .map((item) => ({ key: item.key, name: String(item.body.fullName || item.body.nickname || ""), failed: Boolean(item.permanentlyFailed) }));
}

export function createTapperPreRegistration(input: {
  companyId: string;
  farmId: string;
  role?: PreRegistrationRole;
  fullName?: string | null;
  nickname?: string | null;
  cpf?: string | null;
  rg?: string | null;
  birthDate?: string | null;
  phone?: string | null;
  addressCity?: string | null;
  addressState?: string | null;
  contractType?: string | null;
  dailyRate?: number | null;
  treesAssigned?: number | null;
  taskPercent?: number | null;
  tappingTableId?: string | null;
  rgPhotoUrl?: string | null;
  cpfPhotoUrl?: string | null;
  notes?: string | null;
}) {
  const label = `Pré-cadastro — ${input.fullName || input.nickname || "sem nome"}`;
  return submit<TapperPreRegistration>("/tappers/pre-registrations", "POST", clean(input), label);
}

export function reviewTapperPreRegistration(
  id: string,
  input: { companyId: string; status: "approved" | "rejected"; personId?: string; reviewNotes?: string | null },
) {
  return apiRequest<TapperPreRegistration>(`/tappers/pre-registrations/${id}`, {
    method: "PATCH",
    body: JSON.stringify(clean(input)),
  });
}

// ===== Tabelas vinculadas ao sangrador =====
// tapperKey é o id "unificado" do sangrador: o UUID da ficha legada (Tapper)
// ou "rh:<userId>" pra um vínculo só de RH (sem ficha Tapper) — mesmo padrão
// usado no app de campo.
export type TapperTableLink = {
  id: string;
  companyId: string;
  tapperId: string | null;
  userId: string | null;
  tappingTableId: string;
  position: number;
  treeCount: number | null;
  frequencyDays: number | null;
  restDays: number | null;
  workDaysCycle: number | null;
  cutType: string | null;
  stimulation: string | null;
  active: boolean;
  notes: string | null;
  tappingTable: { id: string; name: string; notation: string | null; frequencyDays: number | null; restDays: number | null; workDaysCycle: number | null; cutType: string | null; stimulation: string | null } | null;
};

export type PlotTableLink = {
  id: string; companyId: string; farmId: string; plotId: string;
  tapperId?: string | null; userId?: string | null; tappingTableId: string;
  position: number; treeCount?: number | null; active: boolean;
  tappingTable?: { id: string; name: string; notation?: string | null } | null;
  // Contexto de saldo preenchido pelo backend.
  plot?: { id: string; name: string; treeCount: number | null } | null;
  plotBalance?: number | null;
  plotAllocatedTreeCount?: number;
  tableTreeCount?: number;
};

export function listPlotTableLinks(companyId: string, tapperKey: string, plotId?: string) {
  const qs = new URLSearchParams({ companyId, tapperKey });
  if (plotId) qs.set("plotId", plotId);
  return apiRequest<PlotTableLink[]>(`/tappers/plot-table-links?${qs.toString()}`);
}

export function createPlotTableLink(input: { companyId: string; farmId: string; plotId: string; tapperKey: string; tappingTableId: string; position?: number; treeCount?: number; notes?: string }) {
  return apiRequest<PlotTableLink>("/tappers/plot-table-links", { method: "POST", body: JSON.stringify(input) });
}

export function updatePlotTableLink(id: string, input: { companyId: string; position?: number; treeCount?: number; active?: boolean; notes?: string }) {
  return apiRequest<PlotTableLink>(`/tappers/plot-table-links/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deletePlotTableLink(id: string, companyId: string) {
  return apiRequest(`/tappers/plot-table-links/${id}?companyId=${encodeURIComponent(companyId)}`, { method: "DELETE" });
}

export function listTapperTableLinks(companyId: string, tapperKey: string) {
  const qs = new URLSearchParams({ companyId, tapperKey });
  return apiRequest<TapperTableLink[]>(`/tappers/table-links?${qs.toString()}`);
}

export type TapperRotationState = {
  linkStamp: string | null;
  rotation: {
    id: string;
    plotId: string;
    anchorTableId: string;
    anchorDate: string;
    lastTableId: string;
    lastRecordId: string | null;
    linkStamp: string | null;
    offlineQueued?: boolean;
  } | null;
  plotId: string | null;
  needsReset: boolean;
  suggestedTableId: string | null;
  orderedLinks: TapperTableLink[];
};

export function followingTable(state: TapperRotationState, current: string) {
  const index = state.orderedLinks.findIndex(link => link.tappingTableId === current);
  return index < 0 ? null : state.orderedLinks[(index + 1) % state.orderedLinks.length].tappingTableId;
}

// A sequência de tabelas é por talhão: o mesmo sangrador pode ter mais de um
// talhão e cada um tem o seu próprio percurso de sangria.
export async function getTapperRotation(companyId: string, tapperKey: string, plotId?: string, fresh = false) {
  const qs = new URLSearchParams({ companyId, tapperKey });
  if (plotId) qs.set("plotId", plotId);
  const key = "tapper-rotation:" + offlineUserId() + ":" + companyId + ":" + tapperKey + ":" + (plotId || "");
  try {
    const data = await apiRequest<TapperRotationState>(`/tappers/rotation?${qs.toString()}`, await quickIfCached(key, fresh));
    await idbPut("cache", { key, data, at: Date.now() });
    return data;
  } catch (e) {
    if (fresh || (e instanceof ApiError && e.status < 500)) throw e;
    const cached = await idbGet<{ key: string; data: TapperRotationState }>("cache", key);
    if (cached?.data) {
      const state = cached.data;
      if (state.needsReset || !plotId) return state;
      const pending = (await listOutbox()).reverse().find(item =>
        !item.permanentlyFailed && item.path === "/tapping-records" && item.method === "POST" &&
        item.body?.companyId === companyId && item.body.plotId === plotId &&
        (item.tapperKey ?? item.body.tapperId) === tapperKey && item.body.tappingTableId);
      const next = pending && followingTable(state, pending.body.tappingTableId);
      return next ? { ...state, suggestedTableId: next } : state;
    }
    throw e;
  }
}

export function upsertTapperRotation(input: {
  companyId: string; tapperKey: string; plotId: string; anchorTableId: string; anchorDate: string;
}) {
  const path = "/tappers/rotation";
  const body = clean(input);
  const request = isNetworkWeak()
    ? Promise.reject<TapperRotationState["rotation"]>(new TypeError("Sem conexão"))
    : apiRequest<TapperRotationState["rotation"]>(path, { method: "PUT", body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
  return request.catch(async (error) => {
    if (error instanceof Error && "status" in error && typeof error.status === "number" && error.status >= 400 && error.status < 500) {
      throw error;
    }

    const key = `tapper-rotation:${offlineUserId()}:${input.companyId}:${input.tapperKey}:${input.plotId}`;
    const cached = await idbGet<{ key: string; data: TapperRotationState }>("cache", key);
    if (!cached) throw error;

    const anchorIndex = cached.data.orderedLinks.findIndex((link) => link.tappingTableId === input.anchorTableId);
    if (anchorIndex < 0 || cached.data.orderedLinks.length === 0) {
      throw new Error("A tabela escolhida não está na sequência salva neste aparelho.");
    }
    const rotation: NonNullable<TapperRotationState["rotation"]> = {
      id: cached.data.rotation?.id ?? `offline:${input.tapperKey}:${input.plotId}`,
      plotId: input.plotId,
      anchorTableId: input.anchorTableId,
      anchorDate: input.anchorDate,
      lastTableId: input.anchorTableId,
      lastRecordId: null,
      linkStamp: cached.data.linkStamp,
      offlineQueued: true,
    };
    const next = cached.data.orderedLinks[(anchorIndex + 1) % cached.data.orderedLinks.length];
    const updated: TapperRotationState = {
      ...cached.data,
      rotation,
      needsReset: false,
      suggestedTableId: next.tappingTableId,
    };
    await enqueueMutation({ path, method: "PUT", body, label: "Definição da sequência de sangria" });
    await idbPut("cache", { key, data: updated, at: Date.now() });
    return rotation;
  });
}

export function createTapperTableLink(input: {
  companyId: string; tapperKey: string; tappingTableId: string; treeCount?: number; frequencyDays?: number; restDays?: number; workDaysCycle?: number; cutType?: string; stimulation?: string; notes?: string;
}) {
  return apiRequest<TapperTableLink>(`/tappers/table-links`, {
    method: "POST",
    body: JSON.stringify(clean(input)),
  });
}

export function updateTapperTableLink(
  linkId: string,
  input: { companyId: string; position?: number; treeCount?: number; frequencyDays?: number; restDays?: number; workDaysCycle?: number; cutType?: string; stimulation?: string; active?: boolean; notes?: string },
) {
  return apiRequest<TapperTableLink>(`/tappers/table-links/${linkId}`, {
    method: "PATCH",
    body: JSON.stringify(clean(input)),
  });
}

export function deleteTapperTableLink(linkId: string, companyId: string) {
  return apiRequest<{ ok: true }>(`/tappers/table-links/${linkId}?companyId=${encodeURIComponent(companyId)}`, {
    method: "DELETE",
  });
}

export function onlyDigits(v: string) {
  return (v ?? "").replace(/\D+/g, "");
}

export function maskCpf(v: string) {
  const d = onlyDigits(v).slice(0, 11);
  return d
    .replace(/^(\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/^(\d{3})\.(\d{3})\.(\d{3})(\d)/, "$1.$2.$3-$4");
}
