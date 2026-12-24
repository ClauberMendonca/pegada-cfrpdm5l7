# Pegada com agente de IA

A pessoa conversa com o agente dela e ele executa o método. O app é o painel: mostra, deixa ajustar à mão e guarda o histórico. Este documento diz como isso funciona e por que foi desenhado assim.

## O agente do Pegada (decisão de 21 de dezembro de 2026)

**Claude Duet, da Anthropic, é o agente padrão e o único que o Clauber usa.** Ele substitui o Muse, da Meta, que foi o primeiro cliente (13 a 21 de dezembro de 2026). O motivo da troca: o Duet volta sozinho às tarefas, e o aprendizado de uso fica mais rápido porque o Pegada entra pelo mesmo conector da conta Claude.

**Como o Duet se liga.** Ele usa os conectores da conta Claude. Na conta, em Conectores, adiciona-se um conector personalizado com o endereço do servidor MCP do Pegada; em "Método de login" escolhe-se "Chave de API", enviada como `Authorization: Bearer`. A tela Agentes de IA mostra o passo a passo com o endereço e a chave. O Claude pede aprovação a cada ação até a pessoa marcar "Permitir sempre". Passos conferidos na [ajuda do Claude](https://support.claude.com/pt/articles/11175166-comecando-com-conectores-personalizados-usando-mcp-remoto); o plano gratuito aceita um conector personalizado.

**O Pegada continua aberto.** Ele não se integra a um agente: expõe o método como ferramentas abertas (MCP). Mas a tela Agentes de IA oferece só o Duet (decisão do Clauber no mesmo dia); o servidor aceita qualquer agente que fale MCP com uma chave válida.

**O que falta confirmar no uso:** em que horários e canais o Duet manda mensagens por conta própria (o Hoje de manhã, o fechamento à noite).

## A arquitetura

```
 Conversa com o agente             Pegada (um servidor só)
 ┌──────────────────────┐   MCP   ┌───────────────────────────────┐
 │ Claude Duet,         │ ──────▶ │ /backend/v1/pegada/mcp        │
 │ ou outro por MCP     │  HTTPS  │   chave por agente + escopos  │
 └──────────────────────┘         │   mesmas operações das telas  │
                                  │   pendências · histórico      │
 A pessoa, no app  ─────────────▶ │   desfazer · Lixeira          │
 (painel e edição à mão)          └───────────────────────────────┘
```

- **Uma API para tudo.** Telas, IA embutida e agentes chamam as mesmas operações (`pocketbase/hooks/pegada-core.pb.js`). O que o agente consegue fazer, a pessoa consegue ver e refazer à mão, e vice-versa.
- **Aberto.** Servidor MCP por Streamable HTTP, com chave Bearer (`pgd_...`) ou chave no endereço, para agentes que só aceitam uma URL. O catálogo em `/backend/v1/pegada/operacoes` serve a quem prefere HTTP puro.
- **Uma chave por agente.** Cada agente tem nome, escopos, limite de chamadas por hora e desligamento próprios. O banco guarda só o hash da chave.

## O que um agente pode fazer

| Escopo | O que abre |
| --- | --- |
| `ler` | Hoje, Mapa, resumo da semana, histórico, avisos, guia do método |
| `capturar` | Guardar, editar e descartar capturas |
| `avancos` | Criar, ligar, concluir, escolher para hoje |
| `propor` | Escolhas do método ficam pendentes na Caixa |
| `escolher` | Escolhas do método executadas em nome da pessoa |
| `excluir` | Mandar para a Lixeira (com confirmação), ver a Lixeira e restaurar |
| `compartilhar` | Convidar, tirar, sair, passar avanço (com confirmação), responder convite |
| `confirmar` | Confirmar na conversa o que ficou pendente, depois do sim da pessoa |
| `desfazer` | Desfazer o que o próprio agente fez |

Na tela **Agentes de IA** (`/agentes`, no menu do avatar) isso vira três escolhas: **Executa por mim** (tudo acima), **Só propõe** e **Só consulta**. Dá para mudar depois sem trocar a chave.

## As três travas

1. **Confirmação.** Excluir, compartilhar um resultado, tirar alguém, sair de um resultado e passar um avanço nunca acontecem na primeira chamada. O servidor devolve `pendente: true` com o resumo do que vai acontecer ("Excluir resultado X, com 4 itens abaixo"). O agente mostra à pessoa e só então chama `decidir_proposta`. Sem o escopo `confirmar`, a pendência espera na Caixa do app. O servidor não tem como provar que a pessoa disse sim na conversa; por isso a confirmação é um passo separado, o histórico registra que foi o agente, e vale deixar o conector em "pedir aprovação" no próprio agente.
2. **Histórico com desfazer.** Toda escrita vira um evento com antes e depois, no nome de quem fez. A pessoa desfaz no app; o agente desfaz o que ele mesmo fez ("desfaz"). Cada evento guarda também de onde veio (`_origem`: pessoa_disse, agente_deduziu, importado ou app), quem executou o trabalho (`_executado_por`: pessoa, agente ou juntos), o motivo em uma linha (`_motivo`) e a conversa (`_sessao`). As ferramentas de escrita anunciam esses campos; o agente que não diz a origem fica sem origem, para o histórico não afirmar o que não sabe. É a base para mostrar à pessoa o que a dupla humano + IA fez.
3. **O que não tem volta é só da pessoa.** Excluir de vez da Lixeira, mexer na conta e criar ou mudar agentes só acontecem no app.

## O método na conversa

A ferramenta `ver_guia` entrega ao agente o método em poucas linhas e como conduzir: dizer o fio em uma linha, fazer uma pergunta só quando falta o "para quê", mandar para a Caixa quando a pessoa não quer decidir, pedir o rastro antes de concluir estudo, reflexão e ideia, e respeitar o avanço principal do dia. Assim qualquer agente aplica o Pegada do mesmo jeito, sem depender de instruções escritas em cada um.

## Ritmo e ensino

- `ver_roteiro` diz ao agente como conduzir quatro momentos, já com a situação da pessoa: o primeiro uso (começa por um resultado real e sobe a escada aos poucos), a manhã, a noite e a revisão da semana.
- `explicar` devolve cada conceito do método em poucas linhas: o que é, a pergunta de teste, um exemplo, o erro comum e exemplos da própria pessoa. O agente ensina quando a pessoa precisa, nunca em aula.
- `ver_manual` entrega tudo de uma vez: método, conceitos, roteiros, o que fazer em cada situação comum e o app tela por tela, com os endereços. O agente lê uma vez e guarda na memória. Na tela Agentes de IA há a mensagem pronta para pedir isso a ele.
- `ver_guia` diz onde a pessoa está no começo do método (`comeco`), para o agente saber o próximo degrau.
- Em **Hoje**, uma linha mostra a última coisa que o agente fez no dia, com Desfazer e o caminho para o Histórico.

## O agente ajuda a melhorar o Pegada

- `registrar_insight` (escopo `capturar`): sem interromper a conversa, o agente anota onde a pessoa travou, que conceito ou pergunta do método não ficou claro, o que ela pediu e o Pegada não faz, que ferramenta deu erro ou resposta confusa, e o que funcionou bem. Cada nota tem tipo, área (app, método ou agente), o que aconteceu, e opcionalmente a fala da pessoa e o contexto. O guia (`ver_guia`) diz quando usar, então todo agente já ligado passa a anotar.
- As notas são da pessoa (coleção `insights`). Ela vê tudo em **Agentes de IA** e descarta o que quiser (`descartar_insight`, só no app). Não são dado do método: não entram no Histórico. Há um teto de 40 por dia e o mesmo texto não é anotado duas vezes.
- `listar_insights` (escopo `ler`) devolve as notas por período, com a contagem por tipo e área. Uma rotina semanal lê as notas do dono e o Histórico do agente e propõe melhorias para o app e o método; o dono decide o que vira trabalho.
- O ciclo fecha: `resolver_insight` (escopo `capturar`, agente ou pessoa) marca a nota como resolvida e guarda o que a resolveu, quando e quem marcou. `listar_insights` traz só as abertas, a menos que se peça `situacao` `resolvidos` ou `todos`. A tela mostra as resolvidas em uma lista que abre, com Reabrir.
- `ver_atritos` (escopo `ler`) tira sinais de atrito do Histórico, sem ninguém anotar (regra pura em `pocketbase/src/atrito.ts`): o mesmo gesto repetido 5 vezes ou mais em seguida fora de um lote, item editado até 10 minutos depois de criado, o que foi desfeito e a ligação sugerida que a pessoa trocou. Nada é gravado: é uma conta sobre os eventos do período (padrão 7 dias). A tela Agentes de IA mostra os sinais, e a análise semanal lê os dois.

## Próximos passos

- Mensagem que parte do Pegada (o Hoje de manhã) para agentes que não agendam sozinhos.
- Entrada por login (OAuth) para agentes que não aceitam chave, se algum exigir.
