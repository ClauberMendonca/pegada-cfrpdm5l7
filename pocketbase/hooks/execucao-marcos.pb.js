/// <reference path="../pb_data/types.d.ts" />
// PEGADA — MARCOS DA EXECUÇÃO (migration 0036), gravados só pelo servidor.
//
// - actions.first_planned_date: a primeira data combinada. Nasce com o
//   primeiro "quando" e não muda mais, mesmo que o avanço seja remarcado.
// - projects.achieved_at: o instante em que o Resultado virou alcançado.
//   Reaberto, o marco se apaga; alcançado de novo, vale o novo instante.
//
// O que o cliente mandar nesses campos é ignorado, exceto na criação com o
// valor já preenchido (é o caso de restaurar da Lixeira, que devolve a linha
// como era).

onRecordCreate((e) => {
  if (!e.record.getString('first_planned_date'))
    e.record.set('first_planned_date', e.record.getString('planned_date') || '')
  return e.next()
}, 'actions')

onRecordUpdate((e) => {
  let primeira = ''
  try {
    primeira = e.record.original().getString('first_planned_date')
  } catch (_) {}
  e.record.set('first_planned_date', primeira || e.record.getString('planned_date') || '')
  return e.next()
}, 'actions')

onRecordCreate((e) => {
  if (e.record.getString('status') !== 'concluido') e.record.set('achieved_at', '')
  else if (!String(e.record.get('achieved_at') || '')) e.record.set('achieved_at', new DateTime().string())
  return e.next()
}, 'projects')

onRecordUpdate((e) => {
  let antes = ''
  let marco = ''
  try {
    const o = e.record.original()
    antes = o.getString('status')
    const d = o.getDateTime('achieved_at')
    marco = d && !d.isZero() ? d.string() : ''
  } catch (_) {}
  const agora = e.record.getString('status')
  if (agora !== 'concluido') e.record.set('achieved_at', '')
  else if (antes !== 'concluido' || !marco) e.record.set('achieved_at', new DateTime().string())
  else e.record.set('achieved_at', marco)
  return e.next()
}, 'projects')
