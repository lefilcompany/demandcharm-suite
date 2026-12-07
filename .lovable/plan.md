# Importar dados financeiros na criação do projeto

## O que muda para o usuário
No modal **Novo projeto**, um novo passo opcional **Importar de arquivo** aceita CSV, XLSX ou PDF. O sistema lê o arquivo, identifica textos e números e mostra uma tela de revisão. Nada é gravado antes de o usuário clicar em **Confirmar importação**.

Dados reconhecidos:
- **Contrato/faturamento do projeto:** valor total, início, fim, parcelas.
- **Custos diretos do projeto:** descrição, valor, competência, categoria.
- **Custo hora/homem de pessoas:** nome ou e-mail, salário, encargos, benefícios, horas mensais, data de início. Por decisão do usuário, atualiza o cadastro geral criando nova versão com data de início, valendo para todos os projetos.
- **Parâmetros do projeto:** imposto, custos variáveis, meta de margem (sobrescrevem os valores copiados do perfil, só neste projeto).

## Tela de revisão
- Tabela por grupo (Contrato, Custos, Pessoas, Parâmetros), cada linha editável, com caixa para incluir/excluir.
- Pessoas são casadas com membros da equipe por e-mail ou nome; sem correspondência fica marcada "Não encontrada" e não é gravada.
- Mostra, para cada pessoa, custo atual × novo e aviso de que muda em todos os projetos.
- Linhas com valor ilegível, data inválida ou mês fechado aparecem em vermelho e bloqueiam só a própria linha.
- Resumo final: "X itens serão cadastrados".

## Regras
- Só quem tem `finance.manage_settings` vê o passo de importação e pode confirmar custos de pessoas; os demais só criam o projeto.
- Tudo é gravado numa única operação após criar o projeto; se falhar, nada da importação fica pela metade (o projeto já criado permanece, com aviso e opção de tentar de novo).
- Meses fechados recusam lançamentos (`PERIOD_CLOSED`), como hoje.
- Arquivo original não é armazenado.

## Detalhes técnicos
- Leitura: CSV/XLSX no navegador (SheetJS) convertidos em texto tabular; PDF enviado em base64.
- Nova Edge Function `extract-project-finance-from-document` (padrão de `extract-demands-from-document`): valida JWT e permissão, chama o Lovable AI Gateway com saída estruturada (zod) e devolve linhas normalizadas com nível de confiança. Não grava nada.
- Normalização pura em `src/lib/finance/importParse.ts` (moeda BR "1.234,56", datas dd/mm/aaaa → ISO com `substring(0,10)`, percentuais) + testes.
- Nova RPC `finance_import_project_data(_project_id, _payload jsonb)` SECURITY INVOKER-checada, auditada em `finance_audit_log`: insere contrato/parcelas, custos diretos, versões em `finance_member_rate_versions` e ajusta `finance_project_settings`, em uma transação.
- UI: `ProjectImportStep.tsx` + `ImportReviewTable.tsx` integrados em `CreateFolderDialog.tsx` e no fluxo `useCreateFolder`.
- Regra registrada em `src/lib/finance/AGENTS.md`; memória da decisão sobre hora/homem.
