// PEGADA — PAINEL DE EXECUÇÃO (aditiva, idempotente).
//
// Dois marcos que o Painel precisa e o banco ainda não guardava:
// 1. projects.achieved_at: o instante em que o Resultado foi marcado como
//    alcançado. Sem ele não dá para dizer se saiu no prazo. Os já alcançados
//    ganham a data do evento do Histórico; sem evento, a da última mudança.
// 2. actions.first_planned_date: a primeira data combinada do avanço. O
//    "quando" pode ser remarcado à vontade; a pontualidade compara com o
//    primeiro combinado, senão remarcar apagaria o atraso. Quem já tem data
//    fica com a de hoje como a primeira.
//
// Os dois são gravados só pelo servidor (hooks/execucao-marcos.pb.js).
migrate(
  (app) => {
    const projects = app.findCollectionByNameOrId('projects')
    if (!projects.fields.getByName('achieved_at')) {
      projects.fields.add(new DateField({ name: 'achieved_at' }))
      app.save(projects)
    }
    const actions = app.findCollectionByNameOrId('actions')
    if (!actions.fields.getByName('first_planned_date')) {
      actions.fields.add(new TextField({ name: 'first_planned_date', max: 10 }))
      app.save(actions)
    }
    const db = app.db()
    db.newQuery(
      "UPDATE actions SET first_planned_date = planned_date " +
        "WHERE planned_date != '' AND planned_date IS NOT NULL " +
        "AND (first_planned_date = '' OR first_planned_date IS NULL)",
    ).execute()
    db.newQuery(
      "UPDATE projects SET achieved_at = COALESCE(" +
        "(SELECT MAX(e.created) FROM audit_events e WHERE e.project_id = projects.id AND e.op = 'decidir_resultado'), " +
        "projects.updated) " +
        "WHERE status = 'concluido' AND (achieved_at = '' OR achieved_at IS NULL)",
    ).execute()
  },
  (app) => {
    try {
      const projects = app.findCollectionByNameOrId('projects')
      if (projects.fields.getByName('achieved_at')) projects.fields.removeByName('achieved_at')
      app.save(projects)
      const actions = app.findCollectionByNameOrId('actions')
      if (actions.fields.getByName('first_planned_date')) actions.fields.removeByName('first_planned_date')
      app.save(actions)
    } catch (_) {}
  },
)
