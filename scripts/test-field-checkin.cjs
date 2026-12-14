// Execute após compilar o backend com node --test scripts/test-field-checkin.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const { FieldService } = require("../backend/dist/field/field.service");

const service = new FieldService({
  companySettings: { findUnique: async () => ({ requireGeolocation: true }) },
  farm: { findFirst: async () => ({ latitude: -20, longitude: -48 }) },
  user: { findUnique: async () => null },
  occurrence: { create: async ({ data }) => data },
}, { ensureCompany: async () => {} });

const checkin = {
  companyId: "company", farmId: "farm", latitude: -20, longitude: -48,
  strict: true, recordedAt: "2026-01-10T01:33:00.000Z",
};

test("check-in enviado depois preserva instante e dia de Brasília", async () => {
  const result = await service.checkin("user", checkin);
  assert.equal(result.resolvedAt.toISOString(), checkin.recordedAt);
  assert.equal(result.date.toISOString().slice(0, 10), "2026-01-09");
});

for (const [reason, invalid] of Object.entries({
  "fora do raio": { latitude: 0 },
  "GPS ausente": { latitude: null },
  "horário inválido": { recordedAt: "inválido" },
  "horário futuro": { recordedAt: "2099-01-01T00:00:00.000Z" },
})) {
  test("rejeita check-in com " + reason, async () => {
    await assert.rejects(service.checkin("user", { ...checkin, ...invalid }), error => error.status === 400);
  });
}
