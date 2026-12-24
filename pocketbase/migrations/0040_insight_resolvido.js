// PEGADA — O CICLO DOS INSIGHTS (aditiva, idempotente, sem backfill).
//
// Um insight deixa de ficar "novo" para sempre: quando uma melhoria o resolve,
// ele passa a "resolvido" e guarda o que o resolveu (resolution), quando
// (resolved_at) e quem marcou (resolved_by: "Você" ou o nome do agente).
// Assim a análise semanal lê só o que ainda está aberto, e a pessoa vê em
// Agentes de IA o que cada nota virou.
// Os insights que já existem ficam como estão.
migrate(
  (app) => {
    const insights = app.findCollectionByNameOrId('insights')
    const status = insights.fields.getByName('status')
    if (status && status.values.indexOf('resolvido') < 0) status.values = status.values.concat(['resolvido'])
    if (!insights.fields.getByName('resolution')) insights.fields.add(new TextField({ name: 'resolution', max: 500 }))
    if (!insights.fields.getByName('resolved_at')) insights.fields.add(new DateField({ name: 'resolved_at' }))
    if (!insights.fields.getByName('resolved_by')) insights.fields.add(new TextField({ name: 'resolved_by', max: 200 }))
    app.save(insights)
  },
  (app) => {
    // Rollback não destrutivo: retira só os campos novos. O valor "resolvido"
    // fica na lista, para não invalidar os insights já marcados.
    try {
      const insights = app.findCollectionByNameOrId('insights')
      for (const nome of ['resolution', 'resolved_at', 'resolved_by']) {
        if (insights.fields.getByName(nome)) insights.fields.removeByName(nome)
      }
      app.save(insights)
    } catch (_) {}
  },
)
