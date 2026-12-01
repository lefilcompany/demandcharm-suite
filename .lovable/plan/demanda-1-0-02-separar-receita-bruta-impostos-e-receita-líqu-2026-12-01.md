# Demanda 1.0-02 — Separar receita bruta, impostos e receita líquida

## O que já existe
- A DRE do projeto já mostra Receita bruta, Deduções (impostos) e Receita líquida.
- A alíquota de cada mês já vem da vigência: perfil de configuração do projeto, se houver, senão os valores padrão da equipe válidos naquele mês.
- Meses fechados já usam o retrato salvo no fechamento.

## O que falta para cumprir o aceite
1. **Mostrar de onde vem a alíquota de cada mês**: na linha de deduções, indicar "Valores da equipe desde mm/aaaa" ou "Perfil X desde mm/aaaa", e marcar meses fechados como "alíquota do fechamento".
2. **Alíquota diferente entre meses**: quando o período escolhido tem mais de uma alíquota, mostrar "alíquota média ponderada" e um detalhe mês a mês (receita bruta, alíquota, dedução, líquida), em vez de uma única porcentagem enganosa.
3. **Nomenclatura correta**: trocar "Impostos" por "Deduções sobre a receita (alíquota gerencial)" e explicar no aviso que tributos sobre lucro não entram aqui — sem pressupor 21% nem que todo tributo é dedução.
4. **Sem alíquota cadastrada**: se o mês não tiver alíquota vigente, mostrar aviso "Alíquota não definida para mm/aaaa" em vez de calcular com zero silenciosamente.
5. **"Aprovada"**: considerar aprovada a alíquota salva pelo gestor financeiro nas Configurações Gerais (quem já é o único que pode editar). Sem fluxo novo de aprovação.

## Testes (planilha de referência)
- Receita R$ 30.000 × 12% → dedução R$ 3.600, líquida R$ 26.400.
- Dois meses com alíquotas diferentes (vigência muda no meio do período) → cada mês usa a sua; média ponderada confere.
- Mês fechado mantém a alíquota do fechamento mesmo após mudar os valores padrão.
- Mês sem alíquota → sinalizado.

## Detalhes técnicos
- Estender `_finance_project_rates` para devolver também `rate_source` ('preset'|'team') e `rate_valid_from`; expor em `get_project_finance_overview` por mês (live) e ler `tax_rate` do snapshot nos meses fechados, com flag `closed`.
- `src/lib/finance/dre.ts`: função pura `revenueDeductions(months)` → totais, média ponderada, lista por mês e meses sem alíquota; testes em `dre.test.ts`.
- `ProjectFinanceSummary.tsx`: linha de deduções com tooltip/expansão mês a mês e avisos.
- Migração aditiva (CREATE OR REPLACE), sem alterar dados.
