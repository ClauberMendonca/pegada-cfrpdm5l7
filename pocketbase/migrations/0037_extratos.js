// PEGADA — EXTRATO DE EXECUÇÃO (aditiva, idempotente).
//
// O Extrato é contado na hora, a partir do que já existe. A única coisa que
// se guarda é o resumo do período: três linhas escritas pelo agente ou pela
// pessoa, que só vão para o Extrato como "conferido" depois que a pessoa
// confere. Um resumo por pessoa, período e recorte (tudo, vida ou trabalho).
//
// Leitura do dono; escrita só pela API do método (escrever_resumo_do_extrato).
migrate(
  (app) => {
    try {
      app.findCollectionByNameOrId('extratos')
      return
    } catch (_) {}
    const ownerRead = "@request.auth.id != '' && user_id = @request.auth.id"
    app.save(
      new Collection({
        name: 'extratos',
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
          { name: 'period_from', type: 'text', required: true, max: 10 },
          { name: 'period_to', type: 'text', required: true, max: 10 },
          { name: 'scope', type: 'select', required: true, values: ['todos', 'vida', 'trabalho'], maxSelect: 1 },
          { name: 'text', type: 'text', required: true, max: 1200, pattern: '\\S' },
          { name: 'author', type: 'select', required: true, values: ['pessoa', 'agente'], maxSelect: 1 },
          { name: 'agent_name', type: 'text', max: 200 },
          { name: 'checked', type: 'bool' },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: ['CREATE UNIQUE INDEX idx_extratos_periodo ON extratos (user_id, period_from, period_to, scope)'],
      }),
    )
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('extratos'))
    } catch (_) {}
  },
)
