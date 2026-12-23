// PEGADA — PRÓXIMA PARADA (aditiva, idempotente, sem backfill).
//
// projects.next_stop: uma linha que diz até onde a rodada de avanços em curso
// leva o resultado ("vaga publicada e entrevistas marcadas"). É ela que dá
// tamanho à rodada e aproxima de hoje um resultado de prazo longo.
// O número 0034 fica para a migração do avanço enxuto, que está em outro PR.
migrate(
  (app) => {
    const projects = app.findCollectionByNameOrId('projects')
    if (!projects.fields.getByName('next_stop')) {
      projects.fields.add(new TextField({ name: 'next_stop', max: 300 }))
      app.save(projects)
    }
  },
  (app) => {
    // Rollback não destrutivo: só retira o campo novo.
    try {
      const projects = app.findCollectionByNameOrId('projects')
      if (projects.fields.getByName('next_stop')) {
        projects.fields.removeByName('next_stop')
        app.save(projects)
      }
    } catch (_) {}
  },
)
