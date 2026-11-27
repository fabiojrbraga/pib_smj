const repository = require("./cadlan2.repository");
const { validateCadlan2Batch, validateCadlan2Commit, validateCadlan2Row } = require("./cadlan2.validation");
const { ValidationError } = require("../../shared/errors");
const { withTransaction } = require("../../../db/transaction");

function normalizeDebitCreditCode(value) {
  const normalized = String(value || "").trim().toUpperCase();
  if (normalized === "D" || normalized === "C") {
    return normalized;
  }

  return "";
}

function buildDuplicateFitIdErrors(rows) {
  const fitIdLineMap = new Map();

  rows.forEach((row, index) => {
    const fitId = String(row.aux_extrato_fitid || "").trim();
    if (!fitId) {
      return;
    }

    if (!fitIdLineMap.has(fitId)) {
      fitIdLineMap.set(fitId, []);
    }

    fitIdLineMap.get(fitId).push(index + 1);
  });

  return [...fitIdLineMap.entries()]
    .filter(([, lines]) => lines.length > 1)
    .map(([fitId, lines]) => `FITID ${fitId} duplicado nas linhas ${lines.join(", ")}.`);
}

async function validateUniqueExtractFitIdsForBatch(rows) {
  const duplicateErrors = buildDuplicateFitIdErrors(rows);
  if (duplicateErrors.length > 0) {
    throw new ValidationError("Dados invalidos para cadlan2", { formErrors: duplicateErrors });
  }
}

async function validateUniqueExtractFitIdForRow(row, currentRowId = null) {
  const fitId = String(row.aux_extrato_fitid || "").trim();
  if (!fitId) {
    return;
  }

  const existingRows = await repository.findCadlan2RowsByExtractFitIds([fitId]);
  const conflictingRow = existingRows.find((item) => Number(item.id) !== Number(currentRowId || 0));

  if (conflictingRow) {
    throw new ValidationError("Ja existe uma transacao OFX importada com este FITID na cadlan2.", {
      conflictingRowId: conflictingRow.id,
      conflictingFitId: conflictingRow.aux_extrato_fitid,
    });
  }
}

async function validateMinistryForDebitRows(rows) {
  const operationIds = rows.map((row) => row.lan_lanope);
  const operationTypeMap = await repository.getOperationDebitCreditTypes(operationIds);
  const errors = [];

  rows.forEach((row, index) => {
    const auxType = normalizeDebitCreditCode(row.aux_extrato_dc);
    const operationType = normalizeDebitCreditCode(operationTypeMap.get(Number(row.lan_lanope)));
    const debitCreditType = auxType || operationType;
    const hasMinistry = Number.isInteger(row.lan_idmin) && row.lan_idmin > 0;

    if (debitCreditType === "D" && !hasMinistry) {
      errors.push(`Linha ${index + 1}: lan_idmin obrigatorio para debito.`);
    }
  });

  if (errors.length > 0) {
    throw new ValidationError("Dados invalidos para cadlan2", { formErrors: errors });
  }
}

async function getCadlan2Rows() {
  await repository.ensureCadlan2Schema();
  return repository.listCadlan2();
}

async function saveCadlan2Batch(payload) {
  await repository.ensureCadlan2Schema();
  const rows = validateCadlan2Batch(payload);
  if (rows.some((row) => row.aux_ofx_grupo)) {
    throw new ValidationError("Salve as parcelas pelo botao de salvar da linha.");
  }
  await validateUniqueExtractFitIdsForBatch(rows);
  await validateMinistryForDebitRows(rows);
  const foreignKeysValidation = await repository.validateForeignKeys(rows);

  const hasForeignKeyErrors =
    foreignKeysValidation.missingMembers.length > 0 ||
    foreignKeysValidation.missingOperations.length > 0 ||
    foreignKeysValidation.missingMinistries.length > 0;

  if (hasForeignKeyErrors) {
    throw new ValidationError("Foram encontrados IDs inexistentes nas chaves estrangeiras", foreignKeysValidation);
  }

  const total = await repository.replaceCadlan2Batch(rows);
  return { total };
}

async function saveCadlan2Row(payload) {
  await repository.ensureCadlan2Schema();
  const row = validateCadlan2Row(payload);
  const { id, ...rowData } = row;
  if (rowData.aux_ofx_grupo) throw new ValidationError("Salve todas as parcelas em conjunto.");
  if (id) {
    const existing = await repository.getCadlan2RowById(id);
    if (existing?.aux_ofx_grupo) throw new ValidationError("Salve todas as parcelas em conjunto.");
  }
  await validateUniqueExtractFitIdForRow(rowData, id);
  await validateMinistryForDebitRows([rowData]);

  const foreignKeysValidation = await repository.validateForeignKeys([rowData]);
  const hasForeignKeyErrors =
    foreignKeysValidation.missingMembers.length > 0 ||
    foreignKeysValidation.missingOperations.length > 0 ||
    foreignKeysValidation.missingMinistries.length > 0;

  if (hasForeignKeyErrors) {
    throw new ValidationError("Foram encontrados IDs inexistentes nas chaves estrangeiras", foreignKeysValidation);
  }

  if (id) {
    const updatedRow = await repository.updateCadlan2Row(id, rowData);
    if (!updatedRow) {
      throw new ValidationError(`Registro ${id} nao encontrado na cadlan2 para atualizacao.`);
    }

    return {
      row: updatedRow,
      created: false,
    };
  }

  const insertedRow = await repository.insertCadlan2Row(rowData);
  return {
    row: insertedRow,
    created: true,
  };
}

async function saveCadlan2Split(payload) {
  await repository.ensureCadlan2Schema();
  if (!Array.isArray(payload?.rows) || payload.rows.length < 2 || payload.rows.length > 100) {
    throw new ValidationError("O rateio deve conter entre 2 e 100 parcelas.");
  }
  const rows = payload.rows.map((row) => validateCadlan2Row({ row }));
  const group = rows[0].aux_ofx_grupo;
  const originalFitId = rows[0].aux_ofx_fitid_original;
  const total = Math.round(Number(rows[0].aux_ofx_valor_original) * 100);
  if (!group || !Number.isSafeInteger(total) || total <= 0 || rows.some((r) =>
    r.aux_ofx_grupo !== group || r.aux_ofx_fitid_original !== originalFitId || r.aux_ofx_versao !== rows[0].aux_ofx_versao ||
    Math.round(Number(r.aux_ofx_valor_original) * 100) !== total)) {
    throw new ValidationError("Dados de origem do rateio inconsistentes.");
  }
  const ids = rows.map((r) => r.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw new ValidationError("Parcelas com IDs repetidos.");
  if (rows.some((r, index) => r.aux_extrato_fitid !== `${originalFitId || group}_${index + 1}`)) {
    throw new ValidationError("Identificadores das parcelas invalidos.");
  }
  const sum = rows.reduce((acc, row) => acc + Math.round(row.lan_valor * 100), 0);
  if (sum !== total) throw new ValidationError(`A soma das parcelas (${(sum / 100).toFixed(2)}) deve ser igual ao valor original (${(total / 100).toFixed(2)}).`);
  await validateMinistryForDebitRows(rows);
  const foreign = await repository.validateForeignKeys(rows);
  if (foreign.missingMembers.length || foreign.missingOperations.length || foreign.missingMinistries.length) {
    throw new ValidationError("Foram encontrados IDs inexistentes nas chaves estrangeiras", foreign);
  }
  return withTransaction(async (db) => {
    const [existing] = await db.query(
      "SELECT id, aux_ofx_grupo, aux_ofx_fitid_original, aux_ofx_valor_original, aux_ofx_versao, aux_extrato_fitid, lan_valor FROM cadlan2 WHERE aux_ofx_grupo = ? OR id IN (?) FOR UPDATE",
      [group, ids.length ? ids : [0]]
    );
    if (existing.some((r) => !ids.includes(Number(r.id))) || ids.some((id) => !existing.some((r) => Number(r.id) === id))) {
      throw new ValidationError("O rateio foi alterado por outra operacao. Recarregue a grade.");
    }
    for (const row of existing) {
      const original = row.aux_ofx_grupo ? row.aux_ofx_fitid_original : (row.aux_ofx_fitid_original || row.aux_extrato_fitid || null);
      const amount = row.aux_ofx_valor_original ?? row.lan_valor;
      if ((row.aux_ofx_grupo && row.aux_ofx_grupo !== group) || Number(row.aux_ofx_versao) !== rows[0].aux_ofx_versao || original !== originalFitId || Math.round(Number(amount) * 100) !== total) {
        throw new ValidationError("Os dados originais do movimento foram alterados. Recarregue a grade.");
      }
    }
    if (originalFitId) {
      const [duplicates] = await db.query("SELECT id FROM cadlan2 WHERE (aux_ofx_fitid_original = ? OR aux_extrato_fitid = ?) AND id NOT IN (?) FOR UPDATE", [originalFitId, originalFitId, ids.length ? ids : [0]]);
      if (duplicates.length) throw new ValidationError("Este movimento OFX ja foi importado.");
    }
    const saved = [];
    for (const row of rows) {
      const { id, ...data } = row;
      data.aux_ofx_versao += 1;
      saved.push(id ? await repository.updateCadlan2Row(id, data, db) : await repository.insertCadlan2Row(data, db));
    }
    return { rows: saved };
  });
}

async function deleteCadlan2Split(payload) {
  await repository.ensureCadlan2Schema();
  const group = typeof payload?.group === "string" ? payload.group : "";
  const ids = Array.isArray(payload?.ids) ? payload.ids.map(Number) : [];
  const version = Number(payload?.version);
  if (!group || group.length > 64 || ids.length < 2 || ids.some((id) => !Number.isInteger(id) || id <= 0) || new Set(ids).size !== ids.length || !Number.isInteger(version) || version < 1) {
    throw new ValidationError("Dados invalidos para exclusao do rateio.");
  }
  return withTransaction(async (db) => {
    const [rows] = await db.query("SELECT id, aux_ofx_versao FROM cadlan2 WHERE aux_ofx_grupo = ? FOR UPDATE", [group]);
    if (rows.length !== ids.length || rows.some((row) => !ids.includes(Number(row.id)) || Number(row.aux_ofx_versao) !== version)) {
      throw new ValidationError("O rateio foi alterado. Recarregue a grade antes de excluir.");
    }
    await db.query("DELETE FROM cadlan2 WHERE aux_ofx_grupo = ?", [group]);
    return { total: rows.length };
  });
}

async function commitCadlan2Batch(payload) {
  await repository.ensureCadlan2Schema();
  const selectedIds = validateCadlan2Commit(payload);
  const validation = await repository.validateCadlan2DatabaseRows(selectedIds);
  const hasErrors =
    validation.missingMembers.length > 0 ||
    validation.missingOperations.length > 0 ||
    validation.missingMinistries.length > 0 ||
    validation.debitRowsWithoutMinistry.length > 0;

  if (validation.totalRows === 0) {
    throw new ValidationError("Nenhum registro selecionado foi encontrado na cadlan2 para confirmar.", validation);
  }

  if (validation.missingSelectedIds.length > 0) {
    throw new ValidationError("Nao foi possivel confirmar. Alguns registros selecionados nao existem mais na cadlan2.", validation);
  }

  if (hasErrors) {
    throw new ValidationError(
      "Nao foi possivel confirmar. Existem chaves estrangeiras invalidas nos registros selecionados da cadlan2.",
      validation
    );
  }

  const insertedRows = await repository.commitCadlan2ToCadlan(selectedIds);
  return { insertedRows };
}

module.exports = {
  getCadlan2Rows,
  saveCadlan2Batch,
  saveCadlan2Row,
  saveCadlan2Split,
  deleteCadlan2Split,
  commitCadlan2Batch,
};
