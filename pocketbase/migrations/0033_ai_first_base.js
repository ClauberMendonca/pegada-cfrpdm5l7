// PEGADA — BASE AI-FIRST (aditiva, idempotente, sem backfill).
//
// 1. audit_events ganha a proveniência de cada evento: origem (pessoa_disse,
//    agente_deduziu, importado, app), quem executou o trabalho (pessoa, agente,
//    juntos), o motivo em uma linha e a sessão do agente. Eventos antigos
//    ficam com os campos vazios: o histórico não afirma o que não sabia.
// 2. actions.wish_id: um avanço sem resultado pode nascer direto de uma
//    Vontade, como já podia de uma Responsabilidade (nunca das duas).
// 3. actions.waiting_since e actions.follow_up_on: desde quando um avanço
//    espera alguém e quando cobrar, em AAAA-MM-DD.
migrate(
  (app) => {
    const events = app.findCollectionByNameOrId('audit_events')
    if (!events.fields.getByName('origem')) {
      events.fields.add(
        new SelectField({
          name: 'origem',
          values: ['pessoa_disse', 'agente_deduziu', 'importado', 'app'],
          maxSelect: 1,
        }),
      )
    }
    if (!events.fields.getByName('executado_por')) {
      events.fields.add(
        new SelectField({
          name: 'executado_por',
          values: ['pessoa', 'agente', 'juntos'],
          maxSelect: 1,
        }),
      )
    }
    if (!events.fields.getByName('motivo'))
      events.fields.add(new TextField({ name: 'motivo', max: 1000 }))
    if (!events.fields.getByName('sessao'))
      events.fields.add(new TextField({ name: 'sessao', max: 200 }))
    app.save(events)

    const actions = app.findCollectionByNameOrId('actions')
    const wishes = app.findCollectionByNameOrId('wishes')
    if (!actions.fields.getByName('wish_id')) {
      actions.fields.add(
        new RelationField({
          name: 'wish_id',
          collectionId: wishes.id,
          required: false,
          cascadeDelete: false,
          maxSelect: 1,
        }),
      )
      actions.addIndex('idx_actions_wish', false, 'wish_id', '')
    }
    if (!actions.fields.getByName('waiting_since'))
      actions.fields.add(new TextField({ name: 'waiting_since', max: 10 }))
    if (!actions.fields.getByName('follow_up_on'))
      actions.fields.add(new TextField({ name: 'follow_up_on', max: 10 }))
    app.save(actions)
  },
  (app) => {
    // Rollback não destrutivo: só retira os campos novos.
    try {
      const events = app.findCollectionByNameOrId('audit_events')
      for (const n of ['origem', 'executado_por', 'motivo', 'sessao'])
        if (events.fields.getByName(n)) events.fields.removeByName(n)
      app.save(events)
      const actions = app.findCollectionByNameOrId('actions')
      if (actions.fields.getByName('wish_id')) {
        actions.removeIndex('idx_actions_wish')
        actions.fields.removeByName('wish_id')
      }
      for (const n of ['waiting_since', 'follow_up_on'])
        if (actions.fields.getByName(n)) actions.fields.removeByName(n)
      app.save(actions)
    } catch (_) {}
  },
)
