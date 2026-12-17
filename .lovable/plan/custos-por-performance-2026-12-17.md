# Custos por performance

## Objetivo

Criar uma nova área em **Painel Financeiro › Custos** para cadastrar custos mensais comuns a uma ou mais performances e distribuí-los entre os projetos correspondentes, sem alterar os custos gerais já existentes.

## Regras confirmadas

- Cada custo deve ter **pelo menos uma performance** selecionada.
- Com várias performances, o valor mensal é dividido **igualmente entre elas**.
- Dentro de cada performance, a parcela é distribuída **proporcionalmente aos dias ativos de cada projeto no mês**.
- Projetos pró-bono da performance **também recebem** essa parcela. A regra atual que exclui pró-bono vale somente para os custos gerais da equipe.
- O custo tem **valor mensal e mês de início**, vale até ser alterado e pode ser encerrado a partir de um mês escolhido.
- No resultado, a parcela entra **dentro do rateio indireto**, com a origem detalhada ao abrir o cálculo.

## Experiência na tela de Custos

1. Dividir a área atual em duas sub-abas:
   - **Custos gerais**: mantém exatamente os cartões, histórico e rateio atuais.
   - **Por performance**: concentra o novo cadastro e a conferência da distribuição.
2. Em **Por performance**, oferecer **Novo custo** com:
   - nome para identificar o custo;
   - valor mensal;
   - mês de início;
   - seletor múltiplo de performances da equipe, com busca e seleção clara;
   - resumo imediato: “R$ X ÷ N performances = R$ Y para cada performance”.
3. Impedir o salvamento sem performance, sem valor válido ou sem mês inicial. Explicar o problema junto ao campo correspondente.
4. Listar os custos cadastrados com valor vigente, performances, início, última alteração e situação ativa/encerrada.
5. Permitir **Alterar a partir de um mês**, criando uma nova vigência sem reescrever meses anteriores, e **Encerrar a partir de um mês**.
6. Manter meses fechados protegidos e mostrar somente leitura para quem não tem `finance.manage_settings`.
7. Acrescentar uma conferência por mês com:
   - custo de origem;
   - parte de cada performance;
   - projetos, dias ativos e valor recebido;
   - valor não distribuído, quando uma performance não tiver projeto elegível;
   - diferença sempre igual a zero entre origem, distribuído e não distribuído.
8. Seguir a identidade atual do SoMA: cartões `rounded-xl`, laranja apenas para ações e destaques, tabelas legíveis, navegação por teclado e funcionamento em telas estreitas.

## Detalhe no resultado

- Manter uma única linha **Rateio indireto**, agora composta por:
  - custos gerais: fixo, operacional e administrativo;
  - custos por performance.
- Tornar essa linha expansível no resultado do projeto e na DRE consolidada, mostrando cada origem e, para performance, o custo, a performance, os dias ativos e a parcela do projeto.
- Aplicar o mesmo total nos painéis por projeto, performance, cliente e equipe, em Horas e custos, e nos arquivos CSV/PDF.
- Corrigir textos e situações do rateio para não dizer “pró-bono não recebe rateio” quando houver custo de performance: a mensagem deve distinguir “não recebe custos gerais” de “recebe custos da performance”.
- Quando não houver nenhum custo de performance cadastrado, todos os resultados atuais devem permanecer iguais.

## Cálculo e casos-limite

Exemplo: um custo de **R$ 1.200,00** direcionado às performances A e B reserva **R$ 600,00 para cada uma**. Se A tiver dois projetos com 30 e 15 dias ativos, eles recebem **R$ 400,00 e R$ 200,00**, respectivamente, mesmo que um deles seja pró-bono.

- Arredondar em centavos nas duas etapas e atribuir resíduos de forma determinística, para que as parcelas sempre fechem com a origem.
- Se uma performance não tiver projeto elegível no mês, sua parte fica **não distribuída**; ela não passa automaticamente para outra performance.
- Projetos sem performance não recebem esses custos.
- Alterações de performance ou de custo afetam somente meses abertos; meses fechados continuam usando seus snapshots.
- Custos encerrados não voltam a valer por causa de uma versão anterior.

## Detalhes técnicos

### Cadastro e acesso

- Criar estruturas para:
  - o cadastro estável do custo, com equipe, nome, encerramento e auditoria;
  - versões mensais com `monthly_amount` e `valid_from`, únicas por custo e mês;
  - vínculos entre a versão e suas performances, com unicidade e validação de que pertencem à mesma equipe.
- Disponibilizar RPCs auditadas para criar, versionar e encerrar. A gravação será exclusiva dessas RPCs, com checagem de `finance.manage_settings` e obrigatoriedade de ao menos uma performance; a leitura seguirá `finance.view_team` e RLS com `(select auth.uid())`.
- Registrar autor, data, valores anteriores e novos no histórico financeiro.

### Distribuição

- Criar uma função central de rateio por performance que use `_finance_project_active_days`, a mesma elegibilidade financeira dos projetos e a performance vigente do projeto.
- Criar o espelho puro em TypeScript para testes e exibição da fórmula, sem recalcular valores divergentes na interface.
- Retornar por projeto o total de performance e os detalhes de origem, incluindo parcelas não distribuídas para reconciliação.

### Consolidação e fechamento

- Em `_finance_project_month_live`, adicionar `alloc_performance` e seus detalhes, mantendo `alloc_fixed`, `alloc_operational` e `alloc_admin` exclusivamente para os custos gerais.
- Incluir `alloc_performance` em `projectRollup`, `computeFinance`, `computeDre`, `allocStatus`, exportações e contratos de leitura, sempre com ausência equivalente a zero para meses antigos.
- Atualizar `_finance_overview_all` para distribuir esse mesmo total aos quadros do projeto sem somá-lo novamente.
- Os snapshots de novos fechamentos guardarão também o custo de performance e sua origem. Fechamentos antigos não serão recalculados; ajustes pós-fechamento continuarão pelo mecanismo atual.
- Reutilizar `get_team_projects_finance`, `get_project_finance_overview`, `get_project_hours_costs` e a API financeira já alimentados pelo cálculo mensal central, verificando que nenhum consumidor fique com uma fórmula antiga.

## Testes e aceite

1. Uma performance: rateio proporcional aos dias ativos, incluindo pró-bono.
2. Várias performances: partes iguais antes da divisão entre projetos.
3. Arredondamento: soma das partes exatamente igual ao custo de origem.
4. Performance sem projetos: parte não distribuída, sem perda nem redistribuição silenciosa.
5. Vigência: valor vale até a alteração e deixa de contar após o encerramento.
6. Permissões: consulta permitida, escrita negada sem `finance.manage_settings` e cadastro sem performance recusado.
7. Fechamento: editar ou encerrar um custo não muda um mês fechado.
8. Consolidação: projeto, performance, cliente, equipe, quadros e exportações apresentam o mesmo rateio e resultado.
9. Regressão: sem custos de performance, os números atuais não mudam.
10. Conferência no navegador: cadastro, nova vigência, encerramento, detalhe do rateio e leitura em telas de computador e celular.
