// PEGADA — AVANÇO LIGADO DIRETO A UMA VONTADE (aditiva, idempotente, sem backfill).
//
// Até aqui o avanço sem resultado só podia sustentar uma Responsabilidade
// (actions.responsibility_id). A Vontade fica no mesmo nível, então o avanço
// sem resultado também pode realizar uma Vontade: actions.wish_id.
// Regras (na API do método, em resolveLinks):
// - só o avanço SEM resultado tem ligação direta; com resultado ele herda;
// - no máximo uma origem: Vontade OU Responsabilidade, nunca as duas.
// Avanços existentes ficam como estão.
migrate(
  (app) => {
    const wishes = app.findCollectionByNameOrId('wishes')
    const actions = app.findCollectionByNameOrId('actions')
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
      app.save(actions)
    }
  },
  (app) => {
    try {
      const actions = app.findCollectionByNameOrId('actions')
      if (actions.fields.getByName('wish_id')) {
        actions.removeIndex('idx_actions_wish')
        actions.fields.removeByName('wish_id')
        app.save(actions)
      }
    } catch (_) {}
  },
)
