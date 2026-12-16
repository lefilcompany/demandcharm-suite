# Cliente como subtítulo nos projetos

## Objetivo
Mostrar o nome do cliente imediatamente abaixo do nome de cada projeto, com apresentação discreta e compacta, conforme sua escolha.

## Apresentação
- Manter o nome do projeto como informação principal.
- Adicionar uma linha secundária com um pequeno ícone de empresa e o nome do cliente, sem faixa, selo colorido ou novo botão.
- Deixar status, pró-bono e data de criação na linha seguinte, com espaço para quebra em telas menores.
- Quando não houver vínculo, mostrar “Sem cliente associado” em tom discreto. Não usar esse texto quando o nome não puder ser consultado; nesse caso, mostrar “Cliente indisponível”.
- Nomes longos podem ocupar até duas linhas; o nome completo deve continuar acessível, inclusive no celular.
- Preservar demandas, quadros, performance, integrantes, menus e abertura do projeto. Não agrupar a lista nem mudar a busca.

```text
[ícone] Nome do projeto                 [⋮]
        [empresa] Nome do cliente
        Ativo · Pró-bono · Criado em…

        demandas / quadros
        performance / integrantes
```

## Direção visual
Usar a identidade SoMA existente: laranja #F28705 para ações já presentes, escuro #1D1D1D, branco #FFFFFF e tons neutros dos tokens atuais para o subtítulo. Manter as fontes atuais, com título semibold, cliente menor e metadados ainda mais discretos. A assinatura desta mudança é a dupla projeto–cliente no cabeçalho, sem competir com as cores da performance.

## Etapas
1. Confirmar, com a sessão do usuário, a leitura autorizada do nome do cliente associado. Não buscar CNPJ, observações ou informações financeiras.
2. Associar os nomes aos projetos em uma consulta compartilhada da tela, evitando uma consulta por cartão e preservando os vínculos existentes.
3. Aplicar o subtítulo e reorganizar apenas o cabeçalho dos cartões.
4. Verificar projetos com cliente, sem cliente, nomes longos e nomes indisponíveis; conferir computador, celular e troca de equipe.

## Detalhes técnicos
- `src/pages/Projects.tsx` contém o cabeçalho dos cartões; `useDemandFolders` consulta os projetos, mas sua interface não declara informações de cliente para apresentação.
- Usar o identificador do vínculo e uma leitura limitada a `id` e `name`, sob as permissões existentes. A consulta deve distinguir carregamento, erro e ausência real de vínculo.
- Incluir equipe e usuário na chave de consulta. Não ampliar permissões nem reutilizar o cadastro completo de clientes para alimentar os cartões.
- Nenhuma alteração em cadastro, vínculo, faturamento, regras financeiras ou estrutura de dados. Se a leitura existente não permitir o nome para determinado perfil, manter o estado indisponível, sem ampliar acesso silenciosamente.
- Registrar a decisão de apresentação e conferir os erros de compilação após a implementação.

## Critérios de aprovação
- O cliente aparece logo abaixo do projeto, sem necessidade de abrir o cartão.
- O título segue como destaque principal e os cartões permanecem compactos.
- Ausência de vínculo não se confunde com falha de consulta ou falta de acesso.
- A mudança não altera vínculos nem expõe dados adicionais do cliente.
