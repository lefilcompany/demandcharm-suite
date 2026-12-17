# Demanda 02 — Vinculação entre quadros e projetos

## O que foi encontrado (LeFil Company, hoje)

| Situação | Quantidade | Exemplos |
|---|---|---|
| Quadros da equipe | 42 | |
| Quadros sem projeto | 25 | CLIENTE: Paiva (194 demandas), CLIENTE: JUQ (93), CLIENTE: GCB (54), CLIENTE: LUMI (54), CLIENTE: Intrador (48), CLIENTE: Oficina Brennand (27), CLIENTE: COMUNIDADE - Porto Digital (7) |
| Quadros em mais de um projeto | 4 | INTERNO: Marketing LeFil (7 projetos), CLIENTE: COMUNIDADE - RDF (2), CLIENTE: AVESTA (2), CLIENTE: Unimed Recife (2) |
| Projetos sem nenhum quadro | 3 de 26 | COMUNIDADE - PORTO DIGITAL, OFB - TRAFEGO PAGO, VARZEA - COMUNIDADE |
| Quadros ou projetos com nome idêntico | 0 | |

- Não existe quadro duplicado por nome idêntico. Há nomes parecidos de quadros distintos (por exemplo "CLIENTE: COMUNIDADE - Pet", "INTERNO: COMUNIDADE PET" e "CLIENTE: Morada da Paz Pet"; "CGEE: MonitorNews" e "PLATAFORMA: MONITORNEWS"), que precisam de conferência humana, não de fusão.
- Dois projetos sem quadro têm um quadro sem projeto com nome compatível com o cliente: Porto Digital e Oficina Brennand (OFB).
- As horas não são contadas em dobro hoje: cada demanda tem um único destino por mês, e quadro compartilhado fica "aguardando destino" até alguém escolher.
- Já existe em **Painel Financeiro › Por projeto** o bloco "Quadros e horas", que lista quadros sem projeto, projetos sem quadro e compartilhados. Ele fica recolhido, só no financeiro, sem busca, sem cliente e sem sugestão.

## O que será feito

### 1. Mapa "Quadros e projetos"

Uma janela única, aberta pela tela **Projetos** (botão novo "Quadros e projetos") e pelo bloco que já existe no Painel Financeiro, com duas visões:

```text
Quadros e projetos
[ Por projeto ]  [ Por quadro ]         Buscar projeto, cliente ou quadro ...

Por projeto:  [ Todos 26 ] [ Sem quadro 3 ] [ Com quadro compartilhado 13 ] [ Em ordem 10 ]

OFB - TRAFEGO PAGO · cliente OFB - Instituto Oficina Cerâmica...      Sem quadro
   Sugestão: CLIENTE: Oficina Brennand · 27 demandas · 78 apontamentos   [ Vincular ]
   [ Escolher outro quadro v ]

MORADA - CONTEÚDO E MÍDIA · cliente MORADA DA PAZ                     Em ordem
   CLIENTE: Morada da Paz · 241 demandas

Por quadro:   [ Todos 42 ] [ Sem projeto 25 ] [ Em vários projetos 4 ] [ Nome parecido N ] [ Em um projeto 13 ]

CLIENTE: Paiva · 194 demandas · 216 apontamentos · desde 03/2026       Sem projeto
   [ Escolher projeto v ]  [ Vincular ]
INTERNO: Marketing LeFil · 185 demandas                                 Em 7 projetos
   BID WEB - AEIOU, GAVEA ANGELS - AEIOU, ...          [ Distribuir demandas ]
```

- Cada projeto mostra o cliente e o objeto do contrato (nome do projeto), seus quadros e a situação.
- Cada quadro mostra demandas, apontamentos, período das horas e os projetos em que está.
- Busca única por nome de projeto, cliente ou quadro.
- Quem só consulta vê o mapa sem botões; vincula quem já pode vincular quadros hoje (dono, gestor financeiro, gestor de projetos).

### 2. Sugestões, nunca automáticas

- Para projeto sem quadro, a janela sugere quadros sem projeto cujo nome combina com o cliente ou com o nome do projeto, mostrando o motivo ("mesmo cliente no nome").
- A sugestão só vincula com um clique de confirmação. Nada é vinculado sozinho.
- Sem sugestão, a pessoa busca e escolhe entre todos os quadros da equipe.

### 3. Nomes parecidos e associações a conferir

- Quadros com nome parecido ganham o selo "Nome parecido com …", com os dados de cada um lado a lado (demandas, horas, projeto). Servem para conferência: nenhum quadro é fundido, renomeado ou apagado.
- Vínculo cujo quadro não tem nenhuma palavra em comum com o projeto nem com o cliente ganha o selo discreto "Conferir vínculo". É só um alerta visual, sem alterar nada.
- Trocar o quadro de um projeto usa o desvincular e vincular já existentes; demandas e apontamentos ficam intactos no quadro.

### 4. Projetos sem vínculo identificáveis

- Cartão do projeto em **Projetos**: o "Sem quadro" atual vira selo destacado, com filtro "Sem quadro" na lista.
- **Painel Financeiro › Por projeto**: coluna/selo "Sem quadro" na lista de projetos e filtro correspondente.
- Na tela do projeto sem quadro: aviso com atalho para vincular.

### 5. Sem contagem em duplicidade

- Regra atual mantida: cada demanda e cada hora têm um único projeto por mês; quadro compartilhado só conta depois da escolha por demanda (tela "Distribuir demandas" da demanda 01).
- O mapa mostra, por quadro compartilhado, quantas demandas e horas ainda aguardam destino, com atalho para distribuir.
- Conferência no próprio mapa: horas dos projetos + horas aguardando destino + horas de quadros sem projeto = horas registradas da equipe.

### 6. Dados atuais

Nenhum vínculo será criado, trocado ou removido por mim. Depois da tela pronta, a equipe confirma as sugestões (Porto Digital e OFB), decide os 25 quadros sem projeto e o VARZEA - COMUNIDADE, que não tem quadro compatível.

## Conferência

- Totais do mapa iguais ao banco: 42 quadros, 25 sem projeto, 4 compartilhados, 3 projetos sem quadro.
- Soma das horas por destino igual ao total registrado.
- Sugestões exibidas para Porto Digital e OFB; nenhuma para VARZEA - COMUNIDADE.
- Vincular e desvincular testados em ensaio desfeito ao final; nenhum vínculo real alterado.
- Pessoa sem permissão vê o mapa somente para consulta; quem não vê projetos não abre.
- Testes das regras de classificação, sugestão e nome parecido, mais os testes de projetos e financeiro existentes.

## Detalhes técnicos

- Nova função de leitura `get_team_board_project_map(team)`: quadros (demandas, apontamentos, primeira/última hora, projetos vinculados) e projetos (cliente, status, financeiro ligado, quadros, demandas adicionadas), mais os totais de horas por destino via `_finance_project_hours`. Autorização: quem já lê `get_team_hours_diagnostics` ou pode vincular quadros em algum projeto da equipe; `can_manage` por projeto vem de `can_link_project_board`. Projetos fora do alcance de quem consulta não são devolvidos.
- Nenhuma tabela nova, nenhuma mudança em policies e nenhuma escrita nova: vincular/desvincular seguem por `link_project_board`/`unlink_project_board`.
- Regras puras em novo `src/lib/boardProjectMap.ts`: normalização de nomes (sem acento, sem prefixos "CLIENTE:", "PLATAFORMA:", "INTERNO:", sem palavras genéricas), `suggestBoards(project, boards)`, `similarBoards(boards)`, `linkNeedsReview(link)`, situação por projeto e por quadro, conferência das horas; com testes.
- Componente `BoardProjectMapDialog` (modal `max-w-4xl`, paginação 15 em 15), reutilizado em `Projects.tsx` e em `TeamBoardsCheck`; `TeamBoardsCheck` mantém o resumo e ganha o botão "Abrir mapa".
- Filtro "Sem quadro" em `Projects.tsx` e em `ProjectsDirectory.tsx` usando os vínculos já carregados.
- Invalidação pelo `useInvalidateBoardLinks` existente (nova chave `team-board-project-map`).
- Memória `features/finance/board-project-link.md` atualizada.

## Ideias opcionais

- Campo "objeto do contrato" separado do nome do projeto, se o nome não bastar para identificar.
- Arquivar quadros vazios de teste (LEFIL TESTE, Demonstração Quadro) — decisão da equipe.
