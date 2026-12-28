# MCP-13 — Exclusão de anexos recuperável

## Referência e dependências

- Referência da revisão: `1c864ae2`. Dependência MCP-08 (`6d708532`, efeito conferido) concluída.
- `delete_attachment` não tinha mudado desde a referência e estava suspensa pela trava desde a MCP-01.
- Caminho antigo: ignorava o resultado do armazenamento, apagava o registro e anunciava sucesso sem conferir linha.

## O que o banco mostrou (regras reais, operações desfeitas ao final)

- Só quem enviou exclui o registro (`uploaded_by`); no armazenamento, só o dono ou a pasta própria.
- **Quem enviou não enxerga o próprio arquivo pelas regras de leitura do armazenamento.** Por isso a remoção feita com a conta da pessoa afeta 0 arquivos e volta **sem erro** (visível 0, removidos 0). Com a regra de leitura proposta: visível 1, removido 1. O aplicativo tem o mesmo comportamento hoje.
- 101 de 1.079 anexos usam um arquivo que também pertence a um anexo de solicitação; apagar o arquivo quebraria a solicitação.
- 559 registros já apontam para arquivo que não existe mais.
- Não há coluna nem regra de atualização em `demand_attachments` para marcar pendência.

## Decisão

Sem tabela nova de pendências: **o próprio registro é a pendência**. Ele só é excluído depois de o banco confirmar que o arquivo saiu, então um registro sem arquivo significa "etapa 1 concluída, falta a etapa 2". A cada chamada o handler pergunta ao banco o estado real e age só no que falta.

Ordem em `src/lib/mcp/tools/attachments/index.ts`:

1. Lê o anexo com as políticas da conta (invisível = inexistente, mesma recusa).
2. Só quem enviou prossegue; outra pessoa recebe `PERMISSION_DENIED` sem tocar em nada.
3. `attachment_object_state` informa se o arquivo existe e quantos outros registros usam o mesmo caminho. Sem a função instalada: `UNSUPPORTED`, nada removido.
4. Etapa 1 (arquivo): usado por outro registro → mantido (`kept_shared`); já ausente → `already_absent`; senão pede a remoção e **confere de novo no banco**. Erro, exceção ou "sem erro mas o arquivo continua" → recusa com o registro mantido.
5. Etapa 2 (registro): exclui e confere a linha devolvida. Falha depois de o arquivo sair → `PARTIAL_RESULT`.

Toda falha devolve `effect`, `failed_step`, `steps` (`object`, `record`) e `resume` (mesma chamada, `safe_to_retry: true`). O contrato de entrada não mudou (`attachment_id`).

## Migração (instalada em 28/12/2026, com autorização do Kelven)

`drizzle/migrations/0163_mcp13_attachment_object_state.sql` (cópia fiel de `docs/mcp/sql/MCP-13-estado-do-arquivo-do-anexo.sql`): função `attachment_object_state(uuid)` (só responde a quem enviou; devolve dois valores, sem caminho nem conteúdo) e regra de leitura "Uploaders read own demand attachments" no armazenamento. Reversão: nova migração com `DROP POLICY` + `DROP FUNCTION` (comandos no cabeçalho do arquivo) e devolver `delete_attachment` à trava. Com a instalação, `delete_attachment` saiu da trava (restam três rotas).

Conferência depois de instalar (anexo fictício, operação desfeita): conta de fora — estado nulo, visível 0, arquivo removido 0, registro 0; quem enviou — estado `existe`, visível 1, removido 1, estado `não existe`, registro 1, estado final nulo.

## Matriz de falhas (banco e armazenamento em memória, `delete.test.ts`)

| Falha | Resposta | Arquivo | Registro | Retomada |
|---|---|---|---|---|
| Nenhuma | sucesso, `object: removed` | removido | excluído | repetir → `NOT_FOUND`, 1 remoção só |
| Etapa 1: armazenamento devolve erro | erro, `effect: none`, `failed_step: object` | presente | mantido | repetir → conclui as duas etapas |
| Etapa 1: armazenamento lança exceção | idem | presente | mantido | repetir → conclui |
| Etapa 1: sem erro, mas não removeu | `PERMISSION_DENIED`, `effect: none` | presente | mantido | depende da regra de leitura |
| Conferência falha após a remoção | `PARTIAL_RESULT`, `effect: unverified` | removido | mantido | repetir → `already_absent`, `resumed: true` |
| Etapa 2: banco devolve erro | `PARTIAL_RESULT`, `effect: partial`, `steps.object: removed` | removido | mantido | repetir → só exclui o registro, sem chamar o armazenamento |
| Etapa 2: nenhuma linha afetada | idem | removido | mantido | idem |
| Arquivo usado por solicitação ou outro anexo | sucesso com aviso, `kept_shared` | mantido | excluído | — |
| Função não instalada / conferência inicial falha | `UNSUPPORTED` / erro | presente | mantido | — |

Em todos os casos os arquivos e registros vizinhos ficaram intactos.

## Ensaio no banco (função e regra criadas e desfeitas na mesma operação)

Anexo fictício de uma pessoa real como autora, outra conta de fora:

- antes da regra: estado `existe`, arquivo visível 0, removidos 0, estado continua `existe`;
- conta de fora: estado nulo, removidos 0;
- caminho usado por dois registros: `other_references = 1`;
- com a regra: visível 1, removido 1, estado `não existe`; registro excluído 1; estado final nulo.

Nada ficou gravado.

## Testes

- `delete.test.ts`: 17 (linha de base 16 falhando).
- Suíte da revisão: E09 passa; 10 de 13 (E03, E04 e E06 pertencem a outras issues). Roteiro do E09 adaptado (autor do anexo e resposta da função), asserção original.
- Trava 12/12 com três rotas; build OK; manifesto com 101 ferramentas.

## Não exercitado

- Remoção real pela API do armazenamento com conta de teste (aqui só a regra no banco e armazenamento simulado).
- Servidor publicado e chamada com token real.
- Referências que a função conta mas a conta não enxerga foram testadas só no ensaio do banco.

## Fora do escopo, registrado

- O aplicativo exclui anexos ignorando o resultado do armazenamento e, pelas regras atuais, deixa o arquivo guardado. A regra de leitura da migração corrige a remoção também para o aplicativo, mas a tela continuaria sem conferir o resultado.
