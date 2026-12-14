// PEGADA — INSIGHTS DO AGENTE (aditiva, idempotente, sem backfill).
//
// O agente conversa com a pessoa e percebe onde o Pegada pode melhorar: onde
// ela travou, que pergunta do método não ficou clara, o que pediu e o app não
// fazia, que ferramenta respondeu de forma confusa. Cada observação vira uma
// linha aqui, da própria pessoa: ela vê tudo em Agentes de IA e pode descartar.
//
// Não é dado do método: não entra no Histórico nem tem desfazer. Leitura do
// dono; escrita só pela API do método (registrar_insight, descartar_insight).
migrate(
  (app) => {
    try {
      app.findCollectionByNameOrId('insights')
      return
    } catch (_) {}
    const ownerRead = "@request.auth.id != '' && user_id = @request.auth.id"
    app.save(
      new Collection({
        name: 'insights',
        type: 'base',
        listRule: ownerRead,
        viewRule: ownerRead,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          {
            name: 'user_id',
            type: 'relation',
            required: true,
            collectionId: '_pb_users_auth_',
            cascadeDelete: true,
            maxSelect: 1,
          },
          { name: 'agent_id', type: 'text', max: 40 },
          { name: 'agent_name', type: 'text', max: 200 },
          {
            name: 'kind',
            type: 'select',
            required: true,
            values: ['travou', 'metodo_confuso', 'app_nao_faz', 'erro', 'sugestao', 'funcionou'],
            maxSelect: 1,
          },
          { name: 'area', type: 'select', required: true, values: ['app', 'metodo', 'agente'], maxSelect: 1 },
          { name: 'text', type: 'text', required: true, max: 2000, pattern: '\\S' },
          { name: 'quote', type: 'text', max: 500 },
          { name: 'context', type: 'text', max: 300 },
          { name: 'status', type: 'select', required: true, values: ['novo', 'descartado'], maxSelect: 1 },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: ['CREATE INDEX idx_insights_user ON insights (user_id, status, created)'],
      }),
    )
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('insights'))
    } catch (_) {}
  },
)
