// PEGADA — "MAIS PERTO, IGUAL OU MAIS LONGE?" (aditiva, idempotente).
//
// Uma vez por semana, para cada Resultado ativo, a pessoa diz se ele ficou
// mais perto, igual ou mais longe. É a leitura dela, não uma conta: o app
// guarda uma resposta por pessoa, Resultado e semana (a segunda-feira) e
// mostra as últimas semanas ao lado do Resultado, no Painel.
//
// Leitura do dono; escrita só pela API do método (dizer_distancia).
migrate(
  (app) => {
    try {
      app.findCollectionByNameOrId('distancias')
      return
    } catch (_) {}
    const ownerRead = "@request.auth.id != '' && user_id = @request.auth.id"
    const projects = app.findCollectionByNameOrId('projects')
    app.save(
      new Collection({
        name: 'distancias',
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
          {
            name: 'project_id',
            type: 'relation',
            required: true,
            collectionId: projects.id,
            cascadeDelete: true,
            maxSelect: 1,
          },
          { name: 'week', type: 'text', required: true, max: 10 },
          {
            name: 'answer',
            type: 'select',
            required: true,
            values: ['mais_perto', 'igual', 'mais_longe'],
            maxSelect: 1,
          },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: ['CREATE UNIQUE INDEX idx_distancias_semana ON distancias (user_id, project_id, week)'],
      }),
    )
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('distancias'))
    } catch (_) {}
  },
)
