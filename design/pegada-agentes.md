# Pegada com agente de IA

A pessoa conversa com o agente dela e ele executa o método. O app é o painel: mostra, deixa ajustar à mão e guarda o histórico. Este documento diz como isso funciona e por que foi desenhado assim.

## O que a pesquisa mostrou (dezembro de 2026)

**Muse, da Meta.** Agente pessoal lançado nos EUA em 8 de setembro de 2026 e no Brasil em 3 de dezembro de 2026, em português, no iOS, no Android, em muse.ai e no WhatsApp, para maiores de 18 anos. A Meta diz que o uso é gratuito "para a maioria das necessidades do dia a dia", com planos pagos (Power e Máximo) para uso pesado; não publicou limites nem preços em reais. Ele roda em um computador dedicado na nuvem, guarda as credenciais fora do alcance do modelo, mantém a mesma memória entre app e WhatsApp e pede aprovação antes de ações sensíveis.

**Como o Muse se liga a um serviço de fora.** Segundo guias de terceiros que testaram, pede-se ao próprio Muse, na conversa, um conector personalizado, informando um endereço HTTPS público de um servidor MCP (Streamable HTTP). O caminho mais liso é um token Bearer, colado no campo seguro de credenciais. Cada conector pode ficar em só leitura, pedir aprovação a cada ação ou liberado. A Meta não revisa conectores personalizados.

**O que não consegui confirmar em fonte oficial:** se conectores personalizados já estão liberados para contas brasileiras e no plano gratuito, se as ferramentas de um conector personalizado respondem também na conversa do WhatsApp (ou só no app), e como o Muse agenda mensagens por conta própria (o "Hoje" de manhã). Isso se confirma no primeiro teste com a conta do Clauber.

**Agentes mais usados no Brasil.** Pesquisa Mobile Time/Opinion Box (4.138 pessoas com smartphone, março de 2026), entre quem conhece IA generativa: ChatGPT 79,7%, Gemini 54,5%, Meta AI 34,8%, Copilot 16,3%. O Muse acabou de chegar e herda a base do WhatsApp.

**Conclusão.** Nenhum agente domina sozinho, e todos os grandes caminham para o MCP. O Pegada não se integra a um agente: ele expõe o método como ferramentas abertas, e o Muse é o primeiro cliente.

Fontes: [Meta Brasil](https://about.fb.com/br/news/2026/12/muse-o-agente-pessoal-de-ia-da-meta-chega-ao-brasil/), [Parallel](https://parallel.ai/articles/meta-muse-custom-integrations), [Crosswalk](https://crosswalk.to/agents/muse/custom-connector), [Tokenrip](https://tokenrip.com/blog/meta-muse-custom-connector), [Tetra Educação](https://tetraeducacao.com.br/blog/muse-meta-brasil), [Mobile Time](https://www.mobiletime.com.br/noticias/16/06/2026/inteligencia-artificial-generativa-paga-brasileiros-smartphone/).

## A arquitetura

```
 WhatsApp / app do agente          Pegada (um servidor só)
 ┌──────────────────────┐   MCP   ┌───────────────────────────────┐
 │ Muse, Claude,        │ ──────▶ │ /backend/v1/pegada/mcp        │
 │ ChatGPT, outro       │  HTTPS  │   chave por agente + escopos  │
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

1. **Confirmação.** Excluir, compartilhar um resultado, tirar alguém, sair de um resultado e passar um avanço nunca acontecem na primeira chamada. O servidor devolve `pendente: true` com o resumo do que vai acontecer ("Excluir resultado X, com 4 itens abaixo"). O agente mostra à pessoa e só então chama `decidir_proposta`. Sem o escopo `confirmar`, a pendência espera na Caixa do app. O servidor não tem como provar que a pessoa disse sim na conversa; por isso a confirmação é um passo separado, o histórico registra que foi o agente, e vale deixar o conector em "pedir aprovação" no próprio Muse.
2. **Histórico com desfazer.** Toda escrita vira um evento com antes e depois, no nome de quem fez. A pessoa desfaz no app; o agente desfaz o que ele mesmo fez ("desfaz").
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

## Próximos passos

- Mensagem que parte do Pegada (o Hoje de manhã) para agentes que não agendam sozinhos.
- Entrada por login (OAuth) para agentes que não aceitam chave, se algum exigir.
