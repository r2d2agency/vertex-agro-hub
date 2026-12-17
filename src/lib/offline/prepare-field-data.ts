import { prepareAgenda } from "@/lib/agenda.functions";
import { listAlertEvents } from "@/lib/alertas.functions";
import { listInsights } from "@/lib/ai.functions";
import { ApiError, offlineUserId, warmOffline } from "@/lib/api";
import { getConsultorDashboard, getVisitStatus, listConsultations } from "@/lib/consultor.functions";
import { getFarm } from "@/lib/fazendas.functions";
import { listHistory } from "@/lib/historico.functions";
import { listOccurrences } from "@/lib/ocorrencias.functions";
import { listFarmTeam } from "@/lib/people.functions";
import { listDeliveries } from "@/lib/producao.functions";
import { listStimConcentrations } from "@/lib/stim-concentrations";
import { listStimProducts } from "@/lib/stim-products";
import { listPlots, listPlotTappingSummary } from "@/lib/talhoes.functions";
import { pruneOfflineCopies } from "./read-copies";
import { idbPut } from "./idb";
import { getFieldMe, listFieldTapperPlots, listFieldTappers, listFieldTapperTables, listFieldTappingTables } from "@/lib/field.functions";
import { listTappingRecords, listTappingSummary, listTappingTasks } from "@/lib/sangrias.functions";
import { getTapperRotation, listTapperPreRegistrations } from "@/lib/tappers.functions";
import { listFuelTanks, listInventoryItems } from "@/lib/frota-ops.functions";
import { listImplements, listMachines, listOperationTypes, listOperators } from "@/lib/frota.functions";
import { getLocalIsoDate } from "@/lib/date-utils";

type Job<T> = { label: string; run: () => Promise<T> };

async function runJobs<T>(jobs: Job<T>[], concurrency = 4) {
  const values: Array<T | undefined> = new Array(jobs.length);
  const errors: string[] = [];
  let next = 0;

  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (true) {
      const index = next++;
      const job = jobs[index];
      if (!job) return;
      try {
        values[index] = await job.run();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        errors.push(`${job.label}: ${detail}`);
      }
    }
  }));

  return { values, errors };
}

export function readinessKey(userId: string) {
  return "field:ready:v2:" + userId;
}

export async function prepareFieldOfflineData() {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("Conecte-se à internet para baixar os dados de uso offline.");
  }

  // Pede ao navegador para não apagar os dados quando faltar espaço no celular.
  await navigator.storage?.persist?.().catch(() => false);
  const me = await getFieldMe(true);
  if (me.user.id !== offlineUserId() || me.user.mustChangePassword) throw new Error("Confira sua sessão");
  const farms = [...new Map(me.assignments.map(({ farm }) => [farm.id, farm])).values()];
  if (!farms.length) throw new Error("Sem fazendas atribuídas");
  const companies = Array.from(new Set(farms.map((farm) => farm.companyId))).map((companyId) => ({
    companyId,
    name: me.companies.find((company) => company.id === companyId)?.name ?? companyId,
  }));
  const now = Date.now();
  const today = getLocalIsoDate(new Date(now));
  const tomorrow = getLocalIsoDate(new Date(now + 86400000));
  const weekAgo = getLocalIsoDate(new Date(now - 7 * 86400000));
  const nextMonth = getLocalIsoDate(new Date(now + 31 * 86400000));
  const from = getLocalIsoDate(new Date(Date.now() - 59 * 86400000));

  const baseJobs: Job<unknown>[] = [
    ...companies.flatMap((company) => [
      { label: "Agenda de " + company.name, run: async () => {
        if (await prepareAgenda(company.companyId, weekAgo, nextMonth)) return;
        if (!(await prepareAgenda(company.companyId, today, tomorrow))) throw new Error("Agenda atingiu o limite de 500 tarefas");
      } },
      { label: `Tabelas de sangria (${company.name})`, run: () => listFieldTappingTables(company.companyId, true) },
      { label: `Tarefas de sangria (${company.name})`, run: () => listTappingTasks(company.companyId, true) },
    ]),
    ...farms.flatMap((farm) => [
      {
        label: `Sangrias recentes (${farm.name})`,
        run: () => listTappingRecords(farm.companyId, { farmId: farm.id, from, to: tomorrow }, true),
      },
    ]),
  ];
  const base = await runJobs(baseJobs);

  // Demais telas do campo. Se o servidor recusar (sem permissão, por exemplo),
  // segue sem esses dados; só queda de rede deixa o preparo incompleto.
  const isConsultant = me.isAdmin || me.roles?.includes("consultor") || me.primaryRole === "consultor";
  const optional = (label: string, run: () => Promise<unknown>): Job<unknown> => ({
    label,
    run: () => warmOffline(run).catch((error) => {
      if (!(error instanceof ApiError)) throw error;
    }),
  });
  const extras = await runJobs<unknown>([
    ...companies.flatMap(({ companyId, name }) => [
      optional(`Máquinas (${name})`, () => listMachines(companyId)),
      optional(`Implementos (${name})`, () => listImplements(companyId)),
      optional(`Operadores (${name})`, () => listOperators(companyId)),
      optional(`Tipos de operação (${name})`, () => listOperationTypes(companyId)),
      optional(`Insumos (${name})`, () => listInventoryItems(companyId)),
      optional(`Produtos de estimulação (${name})`, () => listStimProducts(companyId)),
      optional(`Concentrações (${name})`, () => listStimConcentrations(companyId)),
      optional(`Ocorrências (${name})`, () => listOccurrences(companyId, { from, to: tomorrow })),
      optional(`Histórico (${name})`, () => listHistory(companyId, { from, to: tomorrow, limit: 500 })),
      ...(["sangrador", "monitor", "operador"] as const).map((role) =>
        optional(`Pré-cadastros (${name})`, () => listTapperPreRegistrations(companyId, { role, status: "" }))),
      ...(isConsultant ? [
        optional(`Visitas (${name})`, () => getVisitStatus(companyId)),
        optional(`Painel (${name})`, () => getConsultorDashboard(companyId)),
        optional(`Fichas de visita (${name})`, () => listConsultations(companyId, { from, to: tomorrow })),
        optional(`Alertas (${name})`, () => listAlertEvents(companyId, { limit: 100 })),
        optional(`Análises (${name})`, () => listInsights(companyId)),
      ] : []),
    ]),
    ...farms.flatMap(({ id, companyId, name }) => [
      optional(`Tanques de combustível (${name})`, () => listFuelTanks(companyId, id)),
      optional(`Fazenda ${name}`, () => getFarm(id)),
      optional(`Talhões (${name})`, () => listPlots(companyId, id)),
      optional(`Equipe (${name})`, () => listFarmTeam(id, companyId)),
      optional(`Produção (${name})`, () => listDeliveries(companyId, { farmId: id, from, to: tomorrow })),
      optional(`Resumo dos talhões (${name})`, () => listPlotTappingSummary(companyId, id)),
      optional(`Histórico (${name})`, () => listHistory(companyId, { farmId: id, from, to: tomorrow, limit: 500 })),
    ]),
  ]);

  const farmTapperJobs = farms.map((farm) => ({
    label: `Sangradores (${farm.name})`,
    run: async () => ({
      farm,
      tappers: await listFieldTappers(farm.companyId, farm.id, true),
    }),
  }));
  const farmTappers = await runJobs(farmTapperJobs);
  const tapperJobs: Job<{ farmId: string; companyId: string; tapperId: string; plots: Awaited<ReturnType<typeof listFieldTapperPlots>> }>[] = [];
  for (const farmResult of farmTappers.values) {
    if (!farmResult) continue;
    const { farm, tappers } = farmResult;
    for (const tapper of tappers) {
      tapperJobs.push({
        label: `Talhões de ${tapper.fullName} (${farm.name})`,
        run: async () => ({
          farmId: farm.id,
          companyId: farm.companyId,
          tapperId: tapper.id,
          plots: await listFieldTapperPlots(farm.companyId, tapper.id, farm.id, true),
        }),
      });
    }
  }

  const tapperResults = await runJobs(tapperJobs);
  const tapperData = tapperResults.values.filter((value): value is NonNullable<typeof value> => Boolean(value));
  const detailJobs: Job<unknown>[] = [];
  for (const { farmId, companyId, tapperId, plots } of tapperData) {
    detailJobs.push({
      label: "Tabelas da agenda de " + tapperId,
      run: () => listFieldTapperTables(companyId, tapperId, undefined, true),
    });
    for (const plot of plots) {
      detailJobs.push(
        {
          label: `Sequência de ${tapperId} / ${plot.name}`,
          run: () => getTapperRotation(companyId, tapperId, plot.id, true),
        },
        {
          label: `Tabelas de ${tapperId} / ${plot.name}`,
          run: () => listFieldTapperTables(companyId, tapperId, plot.id, true),
        },
        {
          label: `Resumo de sangria (${plot.name})`,
          run: () => listTappingSummary({ companyId, farmId, plotId: plot.id }, true),
        },
      );
    }
  }
  const details = await runJobs(detailJobs);

  const errors = [...base.errors, ...extras.errors, ...farmTappers.errors, ...tapperResults.errors, ...details.errors];
  if (!errors.length && offlineUserId() === me.user.id && getLocalIsoDate() === today) {
    await idbPut("cache", { key: readinessKey(me.user.id), today, tomorrow, at: Date.now() });
    window.dispatchEvent(new Event("vertex-field-prepared"));
  }
  void pruneOfflineCopies().catch(() => undefined);
  return {
    farms: farms.length,
    tappers: farmTappers.values.reduce((sum, result) => sum + (result?.tappers.length ?? 0), 0),
    plots: tapperData.reduce((sum, item) => sum + item.plots.length, 0),
    errors,
  };
}
