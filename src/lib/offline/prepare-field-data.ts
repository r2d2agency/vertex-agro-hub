import { prepareAgenda } from "@/lib/agenda.functions";
import { offlineUserId } from "@/lib/api";
import { idbPut } from "./idb";
import { getFieldMe, listFieldTapperPlots, listFieldTappers, listFieldTapperTables, listFieldTappingTables } from "@/lib/field.functions";
import { listTappingRecords, listTappingSummary, listTappingTasks } from "@/lib/sangrias.functions";
import { getTapperRotation } from "@/lib/tappers.functions";
import { listFuelTanks } from "@/lib/frota-ops.functions";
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

export async function prepareFieldOfflineData(automatic = false) {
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
  const from = getLocalIsoDate(new Date(Date.now() - 59 * 86400000));

  const baseJobs: Job<unknown>[] = [
    ...companies.flatMap((company) => [
      { label: "Agenda de " + company.name, run: () => prepareAgenda(company.companyId, today, tomorrow) },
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
  const extras = automatic ? { errors: [] } : await runJobs<unknown>([
    ...companies.flatMap((company) => [
      { label: `Máquinas (${company.name})`, run: () => listMachines(company.companyId) },
      { label: `Implementos (${company.name})`, run: () => listImplements(company.companyId) },
      { label: `Operadores (${company.name})`, run: () => listOperators(company.companyId) },
      { label: `Tipos de operação (${company.name})`, run: () => listOperationTypes(company.companyId) },
    ]),
    ...farms.map((farm) => ({ label: `Tanques de combustível (${farm.name})`, run: () => listFuelTanks(farm.companyId, farm.id) })),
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

  const errors = [...base.errors, ...farmTappers.errors, ...tapperResults.errors, ...details.errors];
  if (!errors.length && offlineUserId() === me.user.id && getLocalIsoDate() === today) {
    await idbPut("cache", { key: readinessKey(me.user.id), today, tomorrow, at: Date.now() });
    window.dispatchEvent(new Event("vertex-field-prepared"));
  }
  errors.push(...extras.errors);
  return {
    farms: farms.length,
    tappers: farmTappers.values.reduce((sum, result) => sum + (result?.tappers.length ?? 0), 0),
    plots: tapperData.reduce((sum, item) => sum + item.plots.length, 0),
    errors,
  };
}
