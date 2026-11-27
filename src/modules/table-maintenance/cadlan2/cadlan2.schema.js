const { pool } = require("../../../db/pool");

let schemaReadyPromise = null;

async function runCadlan2SchemaMigration(db = pool) {
  const [columnRows] = await db.query(
    `
      SELECT COUNT(*) AS total
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'cadlan2'
        AND COLUMN_NAME = 'aux_extrato_fitid'
    `
  );

  if (Number(columnRows[0]?.total || 0) === 0) {
    await db.query(
      `
        ALTER TABLE cadlan2
        ADD COLUMN aux_extrato_fitid VARCHAR(120) NULL AFTER aux_extrato_dc
      `
    );
  }

  const [columns] = await db.query(`SELECT COLUMN_NAME AS name, CHARACTER_MAXIMUM_LENGTH AS maxLength
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cadlan2'`);
  const byName = new Map(columns.map((column) => [column.name, column]));
  if (Number(byName.get("aux_extrato_fitid")?.maxLength || 0) < 140) {
    await db.query("ALTER TABLE cadlan2 MODIFY COLUMN aux_extrato_fitid VARCHAR(140) NULL");
  }
  for (const [name, definition] of [
    ["aux_ofx_grupo", "VARCHAR(64) NULL"],
    ["aux_ofx_fitid_original", "VARCHAR(120) NULL"],
    ["aux_ofx_valor_original", "DECIMAL(12,2) NULL"],
    ["aux_ofx_versao", "INT UNSIGNED NOT NULL DEFAULT 0"],
  ]) {
    if (!byName.has(name)) await db.query(`ALTER TABLE cadlan2 ADD COLUMN ${name} ${definition}`);
  }
  await db.query(`UPDATE cadlan2 SET aux_ofx_fitid_original = aux_extrato_fitid,
    aux_ofx_valor_original = lan_valor WHERE aux_extrato_fitid IS NOT NULL
    AND aux_ofx_fitid_original IS NULL AND aux_ofx_grupo IS NULL`);

  const [indexRows] = await db.query(
    `
      SELECT COUNT(*) AS total
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'cadlan2'
        AND COLUMN_NAME = 'aux_extrato_fitid'
        AND NON_UNIQUE = 0
    `
  );

  if (Number(indexRows[0]?.total || 0) === 0) {
    await db.query(
      `
        ALTER TABLE cadlan2
        ADD UNIQUE KEY ux_cadlan2_aux_extrato_fitid (aux_extrato_fitid)
      `
    );
  }
}

async function ensureCadlan2Schema(db = pool) {
  if (db !== pool) {
    await runCadlan2SchemaMigration(db);
    return;
  }

  if (!schemaReadyPromise) {
    schemaReadyPromise = runCadlan2SchemaMigration().catch((error) => {
      schemaReadyPromise = null;
      throw error;
    });
  }

  await schemaReadyPromise;
}

module.exports = {
  ensureCadlan2Schema,
};
