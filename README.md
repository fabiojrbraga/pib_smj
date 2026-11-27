# PIB SMJ - Manutencao `cadlan2`

Sistema web para preenchimento em grid da tabela `cadlan2`, com validacao e confirmacao em lote para envio na `cadlan`.

## 1) Configurar variavel de ambiente (Windows / PowerShell)

### Opcao recomendada (script pronto)
```powershell
.\scripts\set-db-env.ps1 -DatabaseUrl "mariadb://usuario:senha@host-remoto:3306/nome_banco"
```

### Opcao manual
```powershell
[System.Environment]::SetEnvironmentVariable(
  "DATABASE_URL",
  "mariadb://usuario:senha@host-remoto:3306/nome_banco",
  "User"
)
```

## 2) Instalar e executar

```powershell
npm install
npm run start
```

Abrir: `http://localhost:3000`

Defina tambem `OPERATION_CONFIRMATION_PASSWORD` no `.env` ou nas variaveis do ambiente. Essa senha e exigida para excluir linhas, usar sugestoes de IA e confirmar o envio para a `cadlan`.

## Execucao com Docker

```powershell
docker build -t pib-smj:local .
docker run --rm -p 3000:3000 -e DATABASE_URL="mariadb://usuario:senha@host-remoto:3306/nome_banco" -e OPERATION_CONFIRMATION_PASSWORD="sua-senha" pib-smj:local
```

## Fluxo da tela

1. Preencher ou colar linhas na grade da `cadlan2`.
2. Opcional: clicar em `Importar OFX` para carregar o extrato bancario. O `FITID` da transacao sera salvo em `aux_extrato_fitid` e lancamentos ja importados serao ignorados.
3. Usar os combobox/lookups para:
   - `lan_idmem` (membro ativo)
   - `lan_lanope` (plano/tipo de operacao)
   - `lan_idmin` (ministerio)
4. Conferir as colunas auxiliares do extrato (`aux_extrato_desc`, `aux_extrato_dc`) e preencher `lan_deslan`.
5. Salvar os apontamentos pelo botao de salvar de cada linha.
6. Conferir os dados.
7. Selecionar na grade as linhas ja salvas em `cadlan2` e clicar em `Confirmar selecionadas e enviar para cadlan` para copiar somente esse subconjunto mantendo a `cadlan2`.

### Ratear um movimento OFX

Selecione um movimento importado, clique em `Ratear selecionada` e informe de 2 a 100 parcelas. A divisao inicial distribui os centavos entre elas; ajuste o valor e a classificacao de cada linha. Ao salvar qualquer parcela, todas serao validadas e salvas juntas: a soma deve ser igual ao valor original do OFX. Para enviar ou excluir um rateio salvo, selecione todas as suas parcelas. Ao excluir um rateio ainda nao salvo de um movimento que ja estava na cadlan2, o movimento original e restaurado.

Os dados de origem e controle do rateio ficam em colunas auxiliares da propria `cadlan2`, adicionadas automaticamente na inicializacao. Para registros OFX antigos, o valor salvo no momento da migracao sera considerado o valor original.

## Estrutura preparada para expansao

Ja existe um catalogo/registro de tabelas em `src/modules/table-maintenance/tableRegistry.js` para permitir adicionar novas telas de manutencao futuramente sem alterar a base principal.

## Ignorar descricoes no OFX

Use `DESC_TO_IGNORE_IN_OFX` para ignorar transacoes cuja descricao OFX seja exatamente igual a um dos valores configurados.

Formato simples:
```env
DESC_TO_IGNORE_IN_OFX=APLICAÇÃO RDC|RESGATE RDC
```

Formato recomendado quando houver acentos, espacos ou muitos valores:
```env
DESC_TO_IGNORE_IN_OFX=["APLICAÇÃO RDC","RESGATE RDC"]
```

## IA generativa opcional

O preenchimento assistido por IA e totalmente opcional e nao interfere no fluxo tradicional da grid.

Para habilitar:

1. Defina `OPENAI_API_KEY`.
2. Defina `OPENAI_SYSTEM_PROMPT`.
3. Opcionalmente ajuste `OPENAI_MODEL`, `OPENAI_TIMEOUT_MS`, `CADLAN2_AI_MAX_ROWS` e `CADLAN2_AI_MAX_EXAMPLES`.

Sem essas variaveis, o botao `Sugerir via IA` nao sera exibido na interface.
