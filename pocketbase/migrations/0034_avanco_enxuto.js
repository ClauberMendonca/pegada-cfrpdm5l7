// PEGADA — AVANÇO ENXUTO (uma data, três situações, dois tipos, rastro e tempo).
//
// 1. Uma data só. O avanço passa a ter um "quando" (planned_date, com hora
//    opcional). Quem tinha só prazo ganha o quando nesse dia. A coluna
//    deadline do avanço fica guardada como estava e deixa de ser lida.
// 2. Três situações à vista: aberto, Esperando e feito. "Em andamento" vira
//    aberto e "bloqueado" vira Esperando.
// 3. Dois tipos: Ação e Compromisso. Estudo, Reflexão e Ideia viram Ação (o
//    rastro que já tinham continua no avanço); Espera vira Ação em Esperando.
// 4. actions.spent_minutes: quanto tempo levou, dito ao concluir.
// 5. progress_logs vira o caderno do caminho: aceita anotações soltas
//    (log_type 'anotacao') presas a um Resultado, a uma Vontade ou a uma
//    Responsabilidade.
//
// A volta (down) retira só os campos novos; as conversões de dados dos itens
// 1 a 3 não são desfeitas.
migrate(
  (app) => {
    const actions = app.findCollectionByNameOrId('actions')
    if (!actions.fields.getByName('spent_minutes'))
      actions.fields.add(new NumberField({ name: 'spent_minutes', min: 0, onlyInt: true }))
    app.save(actions)

    const logs = app.findCollectionByNameOrId('progress_logs')
    if (!logs.fields.getByName('wish_id')) logs.fields.add(new TextField({ name: 'wish_id', max: 30 }))
    if (!logs.fields.getByName('responsibility_id'))
      logs.fields.add(new TextField({ name: 'responsibility_id', max: 30 }))
    const tipo = logs.fields.getByName('log_type')
    if (tipo && tipo.values.indexOf('anotacao') < 0) tipo.values = tipo.values.concat(['anotacao'])
    app.save(logs)

    const db = app.db()
    // 1. Só prazo: o prazo vira o quando, no fuso da pessoa.
    db.newQuery(
      "UPDATE actions SET planned_date = deadline, planned_time = '', " +
        "planned_timezone = COALESCE(NULLIF((SELECT timezone FROM users WHERE users.id = actions.user_id), ''), 'America/Sao_Paulo') " +
        "WHERE deadline != '' AND (planned_date = '' OR planned_date IS NULL)",
    ).execute()
    // Escolhido para hoje sem data: ganha a data do dia (o Hoje passa a olhar o quando).
    db.newQuery(
      "UPDATE actions SET planned_date = date('now', '-3 hours'), " +
        "planned_timezone = COALESCE(NULLIF((SELECT timezone FROM users WHERE users.id = actions.user_id), ''), 'America/Sao_Paulo') " +
        "WHERE (is_today_selected = TRUE OR is_next_step = TRUE) AND (planned_date = '' OR planned_date IS NULL) " +
        "AND status NOT IN ('feita', 'cancelada')",
    ).execute()
    // 2. Situações.
    db.newQuery("UPDATE actions SET status = 'pronta' WHERE status = 'em_andamento'").execute()
    db.newQuery("UPDATE actions SET status = 'aguardando' WHERE status = 'bloqueada'").execute()
    // 3. Tipos.
    db.newQuery("UPDATE actions SET status = 'aguardando' WHERE kind = 'espera' AND status = 'pronta'").execute()
    db.newQuery(
      "UPDATE actions SET kind = 'acao' WHERE kind IN ('estudo', 'reflexao', 'ideia', 'espera')",
    ).execute()
  },
  (app) => {
    try {
      const actions = app.findCollectionByNameOrId('actions')
      if (actions.fields.getByName('spent_minutes')) actions.fields.removeByName('spent_minutes')
      app.save(actions)
      const logs = app.findCollectionByNameOrId('progress_logs')
      for (const n of ['wish_id', 'responsibility_id'])
        if (logs.fields.getByName(n)) logs.fields.removeByName(n)
      app.save(logs)
    } catch (_) {}
  },
)
