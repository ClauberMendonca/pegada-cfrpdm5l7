// PEGADA — LIGAÇÃO SUGERIDA (aditiva, idempotente, sem backfill).
//
// actions.link_suggested: verdadeiro quando foi um agente que deduziu a que o
// avanço se liga (resultado, estratégia, responsabilidade ou vontade) e a
// pessoa ainda não confirmou. O fio é o centro do método: quem escolhe o
// porquê é a pessoa. O avanço nasce ligado, mas a ligação aparece como
// sugestão no Hoje e na ficha, e ela confirma ou troca com um toque.
// Os avanços que já existem ficam como estão (falso = ligação confirmada).
migrate(
  (app) => {
    const actions = app.findCollectionByNameOrId('actions')
    if (!actions.fields.getByName('link_suggested')) {
      actions.fields.add(new BoolField({ name: 'link_suggested' }))
      app.save(actions)
    }
  },
  (app) => {
    // Rollback não destrutivo: só retira o campo novo.
    try {
      const actions = app.findCollectionByNameOrId('actions')
      if (actions.fields.getByName('link_suggested')) {
        actions.fields.removeByName('link_suggested')
        app.save(actions)
      }
    } catch (_) {}
  },
)
