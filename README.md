# Pegada

Método de execução de vida e trabalho: cada passo do dia ligado ao resultado escolhido e ao propósito.

- **Telas:** React 19, TypeScript, Vite, Tailwind e shadcn/ui (`src/`).
- **Servidor:** PocketBase 0.28.4, com as regras do método em JavaScript (`pocketbase/hooks/`) e o esquema em migrations (`pocketbase/migrations/`).
- **Regras novas em TypeScript:** `pocketbase/src/` compila (`pnpm build:servidor`) para `pocketbase/hooks/lib/gerado/`, que o núcleo carrega com `require`. O gerado vai no repositório e o teste confere que está em dia; os tipos de `pocketbase/src/tipos.ts` servem também às telas. Testes sem servidor: `pnpm test:servidor`.
- **Uma API para tudo:** as telas (nível 0), a IA embutida (nível 1) e os agentes por MCP (nível 2) usam as mesmas operações em `/backend/v1/pegada/`.
- **Hospedagem:** um único servidor no Fly.io serve a API e as telas. Há dois apps: o publicado (`fly.toml`) e a prévia, com base própria (`fly.previa.toml`).

## Rodar no computador

```bash
pnpm install
pnpm build
# baixe o PocketBase 0.28.4 em https://github.com/pocketbase/pocketbase/releases
./pocketbase migrate up --dir=pb_data --migrationsDir=pocketbase/migrations
./pocketbase superuser upsert voce@exemplo.com SUA-SENHA --dir=pb_data
./pocketbase serve --dir=pb_data --hooksDir=pocketbase/hooks \
  --migrationsDir=pocketbase/migrations --publicDir=dist
```

Abra http://127.0.0.1:8090 para o app e http://127.0.0.1:8090/_/ para o painel. O cadastro público é fechado: o primeiro dono é criado pelo painel, na coleção `users`, com `role = admin`. Daí em diante as contas nascem de convite, em Pessoas, no menu do avatar.

Para mexer só nas telas com recarga automática, rode `pnpm dev` com `VITE_POCKETBASE_URL=http://127.0.0.1:8090` num arquivo `.env.local`.

## Testes

```bash
node scripts/simulador-anthropic.mjs &   # IA simulada, sem custo
node scripts/simulador-smtp.mjs &        # caixa de e-mail de teste (opcional: PEGADA_SMTP_HOST=127.0.0.1 PEGADA_SMTP_PORT=2525 no servidor e PEGADA_TESTE_CAIXA=http://127.0.0.1:2526/ no teste)
ANTHROPIC_API_KEY=teste PEGADA_IA_URL=http://127.0.0.1:8787 ./pocketbase serve ...   # como acima
PEGADA_URL=http://127.0.0.1:8090 PEGADA_TESTE_IA=simulada \
  PB_ADMIN_EMAIL=voce@exemplo.com PB_ADMIN_SENHA=SUA-SENHA pnpm test
```

`scripts/teste-api.mjs` percorre o método inteiro pela API: propósito, responsabilidade, resultado, estratégia, os tipos de avanço e a regra do rastro, capturas, fio de hoje, mapa, histórico e desfazer, lote, IA embutida, agentes por MCP e o isolamento entre donos. Ele cria registros de teste: nunca rode contra o app publicado.

O GitHub roda os mesmos testes em cada pull request (`.github/workflows/testes.yml`).

## Agentes de IA (nível 2)

A pessoa liga o agente dela (a tela oferece o Claude Duet; o servidor MCP aceita qualquer agente) em **Agentes de IA**, no menu do avatar. Cada agente recebe uma chave própria e fala com o servidor MCP em `/backend/v1/pegada/mcp` (Streamable HTTP, `Authorization: Bearer pgd_...`, ou a chave no fim do endereço). Os escopos dizem o que ele pode; excluir e compartilhar sempre passam por confirmação; tudo fica no Histórico e pode ser desfeito. O desenho completo está em `design/pegada-agentes.md`.

## IA embutida (nível 1)

A rota `POST /backend/v1/pegada/ia/sugerir` chama o Claude pela API da Anthropic e só sugere, nunca grava. Segredos do servidor:

| Segredo | Para quê |
| --- | --- |
| `ANTHROPIC_API_KEY` | Liga a IA embutida. Sem ela, a rota responde 503 e o app segue sem sugestões. |
| `PEGADA_IA_MODELO` | Opcional. Padrão `claude-sonnet-5-5`. |
| `PEGADA_IA_URL` | Só para testes, aponta para o simulador. |

## Contas e e-mail

Conta nova só por convite de quem administra (`users.role = admin`). O convite é um link de uso único, válido por 7 dias; a pessoa define a própria senha. As regras ficam em `pocketbase/hooks/contas.pb.js` e `pocketbase/hooks/lib/contas.js`: senha de 10 caracteres ou mais, limite de tentativas, sessão de 30 dias, registro de acesso guardado por 180 dias.

Segredos do servidor para o envio de e-mails (convite, nova senha, troca de e-mail e avisos):

| Segredo | Para quê |
| --- | --- |
| `PEGADA_SMTP_HOST` | Liga o envio. Sem ele, o convite vira um link para copiar e "Esqueci a senha" avisa que não está disponível. |
| `PEGADA_SMTP_PORT` | Opcional. Padrão `587`. |
| `PEGADA_SMTP_USER`, `PEGADA_SMTP_PASS` | Credenciais do serviço de envio. |
| `PEGADA_EMAIL_REMETENTE` | Endereço de quem envia, por exemplo `ola@usepegada.com.br`. |
| `PEGADA_URL` | Endereço público do app, usado nos links dos e-mails. |
| `PEGADA_IA_LIMITE_DIA` | Opcional. Sugestões da IA por pessoa e por dia. Padrão `80`. |

## Resultado compartilhado

O método é de cada pessoa. Só o Resultado e o que está abaixo dele (estratégias, avanços e notas) pode ser compartilhado; propósito, vontades e responsabilidades nunca aparecem para os outros.

- `projects.user_id` é quem criou o resultado; `projects.member_ids` guarda quem participa. `result_members` guarda o convite e o porquê pessoal de cada participante (a Responsabilidade ou Vontade dele).
- `actions.user_id` é quem está com o avanço. Passar um avanço troca esse campo e anota quem passou em `delegated_by`. As estratégias são sempre de quem criou o resultado.
- Quem sai ou é tirado perde a leitura na hora, e os avanços que tinha voltam para quem criou o resultado. Resultado compartilhado não vai para a Lixeira: primeiro tira-se as pessoas.
- Avisos (`notices`) aparecem no sino. O histórico de um resultado (`audit_events.project_id`) é visto por quem participa.
- Operações: `compartilhar_resultado`, `responder_convite`, `ver_participantes`, `remover_participante`, `sair_do_resultado`, `ligar_resultado_compartilhado`, `passar_avanco`, `devolver_avanco`, `listar_avisos`. Um agente só as alcança com o escopo `compartilhar`, e convidar, tirar, sair e passar um avanço esperam a confirmação da pessoa.

## Publicar

Uma vez, no Fly.io (com `flyctl` instalado e logado):

```bash
fly apps create pegada-cfrpdm5l7 && fly apps create pegada-cfrpdm5l7-previa
fly volumes create pegada_dados --app pegada-cfrpdm5l7 --region gru --size 1
fly volumes create pegada_previa_dados --app pegada-cfrpdm5l7-previa --region gru --size 1
fly secrets set ANTHROPIC_API_KEY=sk-ant-... --app pegada-cfrpdm5l7
fly secrets set ANTHROPIC_API_KEY=sk-ant-... --app pegada-cfrpdm5l7-previa
fly deploy --config fly.toml && fly deploy --config fly.previa.toml
fly ssh console --app pegada-cfrpdm5l7 -C "/pb/pocketbase superuser upsert voce@exemplo.com SUA-SENHA --dir=/pb_data"
```

No GitHub: crie o segredo `FLY_API_TOKEN` (`fly tokens create deploy`) e os ambientes `previa` e `producao`, este com o dono como aprovador obrigatório.

Depois disso (`.github/workflows/publicar.yml`):

- cada mudança que entra no `main`, com os testes verdes, vai sozinha para a prévia;
- o app publicado só muda quando alguém roda o fluxo **publicar** com `alvo: publicado` e o dono aprova.

## Cópias de segurança

Há duas camadas:

- **Semanal, dentro do app.** Todo domingo às 03:00 de Brasília o servidor gera uma cópia completa e guarda as 8 mais recentes (migration `0021`). Para baixar uma: abra `https://<endereço do app>/_/`, entre com o e-mail e a senha do dono, vá em Settings → Backups e clique no ícone de download. No mesmo lugar dá para criar uma cópia na hora e restaurar.
- **Diária, do Fly.io.** O Fly tira uma cópia do volume todo dia (`fly volumes snapshots list`); o volume do app oficial é criado guardando 30 dias.

As cópias não vão para o GitHub de propósito: o repositório é público. Vale baixar uma cópia de vez em quando e guardar fora do Fly.io.
