const test = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL = "mysql://user:password@localhost/test";
let stored = [];
let nextId = 10;
const transactionPath = require.resolve("../src/db/transaction");
require.cache[transactionPath] = { id: transactionPath, filename: transactionPath, loaded: true, exports: {
  withTransaction: async (work) => work({ query: async (sql) => sql.includes("SELECT id FROM cadlan2 WHERE (") ? [[]] : [stored] }),
} };
const repository = require("../src/modules/table-maintenance/cadlan2/cadlan2.repository");
repository.ensureCadlan2Schema = async () => {};
repository.getOperationDebitCreditTypes = async () => new Map();
repository.validateForeignKeys = async () => ({ missingMembers: [], missingOperations: [], missingMinistries: [] });
repository.insertCadlan2Row = async (row) => ({ ...row, id: nextId++ });
repository.updateCadlan2Row = async (id, row) => ({ ...row, id });
const service = require("../src/modules/table-maintenance/cadlan2/cadlan2.service");
function part(index, amount) {
  return { lan_idmem: 0, lan_deslan: "teste", lan_valor: amount, lan_datlan: "2026-11-01", lan_lanope: 1, lan_idmin: 0,
    aux_extrato_desc: "OFX", aux_extrato_dc: "C", aux_extrato_fitid: `ABC_${index}`,
    aux_ofx_fitid_original: "ABC", aux_ofx_grupo: "grupo", aux_ofx_valor_original: 100, aux_ofx_versao: 0 };
}
test("rateio exige soma exata e detecta edicoes concorrentes", async () => {
  const rows = [part(1, 33.33), part(2, 66.67)];
  const result = await service.saveCadlan2Split({ rows });
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].aux_ofx_versao, 1);
  await assert.rejects(service.saveCadlan2Split({ rows: [rows[0], part(2, 66.66)] }), /soma das parcelas/);
  await assert.rejects(service.saveCadlan2Split({ rows: [rows[0], { ...rows[1], aux_ofx_fitid_original: "OUTRO" }] }), /inconsistentes/);
  stored = result.rows;
  await assert.rejects(service.saveCadlan2Split({ rows: [{ ...rows[0], id: 10 }, { ...rows[1], id: 11 }] }), /alterados/);
  await assert.rejects(service.saveCadlan2Split({ rows: [result.rows[0], { ...part(2, 66.67), aux_ofx_versao: 1 }] }), /outra operacao/);
});
