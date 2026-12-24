function pegadaRota(e) {
  /**
   * PEGADA — NÚCLEO DA API DO MÉTODO (CommonJS para a JSVM do PocketBase).
   *
   * Uma única fonte para os três níveis:
   *   nível 0 — as telas chamam estas operações (nada escreve direto nas coleções);
   *   nível 1 — a IA embutida só sugere; quando a pessoa aceita, a escrita passa
   *             por aqui marcada como 'ia_embutida';
   *   nível 2 — agentes externos chamam as MESMAS operações pela rota HTTP ou
   *             pelo servidor MCP, com token, escopos e limite de uso próprios.
   *
   * Cada operação tem: nome no vocabulário do método, descrição clara (é o que
   * o agente lê), esquema de entrada (JSON Schema, usado também pelo MCP),
   * escopo, e se é uma ESCOLHA do método (Propósito, Responsabilidades,
   * Resultados, Estratégias). Escolhas feitas por agente viram PROPOSTA e só
   * valem depois que o dono confirma.
   *
   * Toda escrita gera um evento em audit_events com a lista de mudanças
   * (antes/depois), o que permite desfazer.
   *
   * ARQUIVO ÚNICO: o núcleo e as rotas HTTP vivem neste mesmo arquivo, dentro
   * da função pegadaRota (nada de require — nesta instância o require de
   * .pb.js falha com "Invalid module" por qualquer caminho).
   */

  'use strict'

  // Regras AI-first escritas em TypeScript (pocketbase/src/metodo-ai.ts),
  // compiladas por `pnpm build:servidor`. É um .js comum: o require funciona.
  var ai = require(__hooks + '/lib/gerado/metodo-ai.js')
  var ex = require(__hooks + '/lib/gerado/execucao.js')
  var mn = require(__hooks + '/lib/gerado/manha.js')
  var cp = require(__hooks + '/lib/gerado/captura.js')
  var hs = require(__hooks + '/lib/gerado/historico.js')
  var at = require(__hooks + '/lib/gerado/atrito.js')

  var VERSION = '0.2.0'
  var MAX_ACTIVE_RESULTS = 7
  var REF_ELEMENTS = ['responsabilidade', 'resultado', 'estrategia', 'avanco']
  var SUGGESTED_ACTIVE_RESULTS = 5
  // Dois tipos: Ação e Compromisso (tem dia e hora marcados com alguém).
  // Os tipos antigos seguem aceitos na entrada e viram Ação.
  var KINDS = ['acao', 'compromisso']
  var KIND_LABEL = { acao: 'Ação', compromisso: 'Compromisso' }
  var OLD_KINDS = { estudo: 'acao', reflexao: 'acao', ideia: 'acao', espera: 'acao' }
  // Escopos de um agente. 'propor' deixa as escolhas do método pendentes;
  // 'escolher' as executa em nome da pessoa. 'excluir' e 'compartilhar' abrem
  // o que antes era só do dono, sempre com confirmação. 'confirmar' deixa o
  // agente confirmar na conversa, depois do sim da pessoa.
  var SCOPES = ['ler', 'capturar', 'avancos', 'propor', 'escolher', 'excluir', 'compartilhar', 'confirmar', 'desfazer']
  var DEFAULT_AGENT_SCOPES = ['ler', 'capturar', 'avancos', 'propor']
  var DEFAULT_HOURLY_LIMIT = 300

  // Como "desfazer uma criação" sem apagar (exclusão física é bloqueada).
  var CANCEL_ON_UNDO = {
    actions: { status: 'cancelada', is_next_step: false },
    projects: { status: 'arquivado' },
    captures: { status: 'descartada' },
    responsibilities: { status: 'arquivada' },
    strategies: { status: 'arquivada' },
    references: { status: 'removida' },
  }

  // ---------------------------------------------------------------- erros

  function rule(code, message) {
    // Mensagem que explica a regra, para pessoa e agente se corrigirem.
    return new BadRequestError('[' + code + '] ' + message, { regra: code })
  }

  function conflict(message) {
    return new ApiError(409, message, {})
  }

  // ---------------------------------------------------------------- utilidades

  function str(v) {
    return typeof v === 'string' ? v.trim() : ''
  }

  function has(obj, key) {
    return (
      obj &&
      Object.prototype.hasOwnProperty.call(obj, key) &&
      obj[key] !== undefined &&
      obj[key] !== null
    )
  }

  /** Texto em minúsculas e sem acento, para busca. */
  function semAcento(v) {
    var t = str(v).toLowerCase()
    try {
      return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    } catch (_) {
      return t
    }
  }

  function norm(v) {
    if (v === null || v === undefined) return ''
    if (typeof v === 'boolean' || typeof v === 'number') return v
    return String(v)
  }

  function isDate(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
    var d = new Date(v + 'T00:00:00Z')
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
  }

  function todayFor(app, userId) {
    var tz = 'America/Sao_Paulo'
    try {
      var u = app.findRecordById('users', userId)
      if (u.getString('timezone')) tz = u.getString('timezone')
    } catch (_) {}
    try {
      return new DateTime().time().in(new Timezone(tz)).format('2006-01-02')
    } catch (_) {
      return new Date().toISOString().slice(0, 10)
    }
  }

  function fusoDe(app, userId) {
    try {
      return app.findRecordById('users', userId).getString('timezone') || 'America/Sao_Paulo'
    } catch (_) {
      return 'America/Sao_Paulo'
    }
  }

  /** O dia civil (AAAA-MM-DD), no fuso da pessoa, de um instante guardado em UTC. */
  function diaLocalDe(valor, tz) {
    var s = String(valor || '')
    if (!s || s.indexOf('0001-01-01') === 0) return ''
    try {
      return new DateTime(s).time().in(new Timezone(tz)).format('2006-01-02')
    } catch (_) {
      return s.slice(0, 10)
    }
  }

  /** Lê um campo JSON do banco como objeto comum. */
  function lerJson(raw) {
    try {
      if (typeof raw === 'string') return JSON.parse(raw)
      if (raw && typeof raw.string === 'function') return JSON.parse(raw.string())
      return JSON.parse(JSON.stringify(raw))
    } catch (_) {
      return null
    }
  }

  /** Quem executou cada avanço concluído desde um instante, pelo que o Histórico guardou. */
  function quemExecutou(app, userId, since) {
    var quem = {}
    var evs = app.findRecordsByFilter('audit_events', 'user_id = {:u} && created >= {:s}', 'created', 0, 0, {
      u: userId,
      s: since,
    })
    for (var e = 0; e < evs.length; e++) {
      var mud = lerJson(evs[e].get('changes')) || []
      var por = evs[e].getString('executado_por') || (evs[e].getString('actor_type') === 'pessoa' ? 'pessoa' : '')
      for (var m = 0; m < mud.length; m++) {
        if (mud[m] && mud[m].c === 'actions' && mud[m].after && mud[m].after.status === 'feita') quem[mud[m].id] = por
      }
    }
    return quem
  }

  /** O período e o recorte de um Extrato, lidos da entrada. */
  function lerPeriodoDoExtrato(app, userId, input) {
    var ref = str(input.referencia) || todayFor(app, userId)
    if (/^\d{4}-\d{2}$/.test(ref)) ref += '-01'
    if (!isDate(ref)) throw rule('DATA_INVALIDA', 'referencia deve ser AAAA-MM ou AAAA-MM-DD.')
    var recorte = str(input.contexto) || 'todos'
    if (['todos', 'vida', 'trabalho'].indexOf(recorte) < 0)
      throw rule('CONTEXTO_INVALIDO', 'contexto deve ser todos, vida ou trabalho.')
    return { periodo: ex.periodoDoExtrato(str(input.periodo) || 'mes', ref), recorte: recorte }
  }

  function resumoDoExtrato(app, userId, periodo, recorte) {
    try {
      return app.findFirstRecordByFilter(
        'extratos',
        'user_id = {:u} && period_from = {:d} && period_to = {:a} && scope = {:c}',
        { u: userId, d: periodo.de, a: periodo.ate, c: recorte },
      )
    } catch (_) {
      return null
    }
  }

  var S_PERIODO_DO_EXTRATO = {
    periodo: { type: 'string', enum: ['mes', 'trimestre', 'ano'], description: 'tamanho do período civil (padrão mes)' },
    referencia: {
      type: 'string',
      description: 'um dia ou mês dentro do período, AAAA-MM-DD ou AAAA-MM (padrão: hoje)',
    },
    contexto: {
      type: 'string',
      enum: ['todos', 'vida', 'trabalho'],
      description: 'recorte do Extrato (padrão todos). Use trabalho para mostrar a um chefe sem expor a vida pessoal.',
    },
  }

  /** As respostas de "mais perto, igual ou mais longe?" das últimas semanas, por Resultado. */
  function distanciasDe(app, userId, estaSemana) {
    var desde = new Date(estaSemana + 'T00:00:00Z')
    desde.setUTCDate(desde.getUTCDate() - 7 * (ex.SEMANAS_DE_DISTANCIA - 1))
    var lista = todos(app, 'distancias', 'user_id = {:u} && week >= {:d}', {
      u: userId,
      d: desde.toISOString().slice(0, 10),
    })
    var por = {}
    for (var i = 0; i < lista.length; i++) {
      var p = lista[i].getString('project_id')
      if (!por[p]) por[p] = {}
      por[p][lista[i].getString('week')] = lista[i].getString('answer')
    }
    return por
  }

  /** A resposta desta semana e as últimas semanas, da mais antiga para a atual ('' = não disse). */
  function distanciaView(porSemana, estaSemana) {
    var semanas = []
    var d = new Date(estaSemana + 'T00:00:00Z')
    d.setUTCDate(d.getUTCDate() - 7 * (ex.SEMANAS_DE_DISTANCIA - 1))
    for (var i = 0; i < ex.SEMANAS_DE_DISTANCIA; i++) {
      semanas.push((porSemana && porSemana[d.toISOString().slice(0, 10)]) || '')
      d.setUTCDate(d.getUTCDate() + 7)
    }
    return { esta_semana: semanas[semanas.length - 1] || null, semanas: semanas }
  }

  function findOwned(app, collection, id, userId, label) {
    if (!id) throw rule('ID_OBRIGATORIO', label + ': informe o id.')
    var rec
    try {
      rec = app.findRecordById(collection, id)
    } catch (_) {
      throw new NotFoundError(label + ' não encontrado(a): ' + id)
    }
    if (rec.getString('user_id') !== userId)
      throw new NotFoundError(label + ' não encontrado(a): ' + id)
    return rec
  }

  // ---------------------------------------------------------------- resultado compartilhado
  //
  // O dono do resultado é projects.user_id; os participantes ativos ficam em
  // projects.member_ids. Quem participa lê e trabalha no resultado, nas
  // estratégias e nos avanços dele. O porquê de cada um (Responsabilidade ou
  // Vontade) é pessoal e fica em result_members.

  function membrosDe(project) {
    try {
      return project.getStringSlice('member_ids') || []
    } catch (_) {
      return []
    }
  }

  function participa(project, userId) {
    return project.getString('user_id') === userId || membrosDe(project).indexOf(userId) >= 0
  }

  function compartilhado(project) {
    return membrosDe(project).length > 0
  }

  /** O resultado, para quem é dono ou participa dele. */
  function findResultado(app, id, userId, label) {
    label = label || 'Resultado'
    if (!id) throw rule('ID_OBRIGATORIO', label + ': informe o id.')
    var rec = safeFind(app, 'projects', id)
    if (!rec || !participa(rec, userId)) throw new NotFoundError(label + ' não encontrado(a): ' + id)
    return rec
  }

  /** A estratégia de um resultado meu ou de que participo. */
  function findEstrategia(app, id, userId) {
    if (!id) throw rule('ID_OBRIGATORIO', 'Estratégia: informe o id.')
    var s = safeFind(app, 'strategies', id)
    var r = s ? safeFind(app, 'projects', s.getString('project_id')) : null
    if (!s || !r || !participa(r, userId)) throw new NotFoundError('Estratégia não encontrado(a): ' + id)
    return s
  }

  /** Resultados em que a pessoa participa sem ser a dona. */
  function resultadosDeOutros(app, userId, extra) {
    try {
      return app.findRecordsByFilter(
        'projects',
        'member_ids ~ {:u} && user_id != {:u}' + (extra ? ' && (' + extra + ')' : ''),
        'deadline',
        0,
        0,
        { u: userId },
      )
    } catch (_) {
      return []
    }
  }

  /** Avanços dos colegas nos resultados compartilhados que a pessoa enxerga. */
  function avancosDosColegas(app, userId, projects, extra) {
    var out = []
    for (var i = 0; i < projects.length; i++) {
      if (!compartilhado(projects[i])) continue
      out = out.concat(
        todos(app, 'actions', 'project_id = {:p} && user_id != {:u}' + (extra ? ' && ' + extra : ''), {
          p: projects[i].id,
          u: userId,
        }),
      )
    }
    return out
  }

  function estrategiasDe(app, userId, projects, extra) {
    var out = todos(app, 'strategies', 'user_id = {:u}' + (extra ? ' && ' + extra : ''), { u: userId })
    for (var i = 0; i < projects.length; i++) {
      if (projects[i].getString('user_id') === userId) continue
      out = out.concat(
        todos(app, 'strategies', 'project_id = {:p}' + (extra ? ' && ' + extra : ''), { p: projects[i].id }),
      )
    }
    return out
  }

  var PORPRAZO = function (a, b) {
    var x = a.getString('deadline') || '9999'
    var y = b.getString('deadline') || '9999'
    return x < y ? -1 : x > y ? 1 : 0
  }

  /** O vínculo pessoal de alguém com um resultado que não é dele. */
  function vinculoDe(app, projectId, userId) {
    try {
      return app.findFirstRecordByFilter('result_members', 'project_id = {:p} && user_id = {:u}', {
        p: projectId,
        u: userId,
      })
    } catch (_) {
      return null
    }
  }

  function nomeDe(app, userId) {
    var u = safeFind(app, 'users', userId)
    if (!u) return 'Alguém'
    return u.getString('name') || String(u.getString('email')).split('@')[0] || 'Alguém'
  }

  function pessoaView(app, userId) {
    var u = safeFind(app, 'users', userId)
    if (!u) return { id: userId, nome: 'Conta removida', foto: '' }
    return {
      id: u.id,
      nome: u.getString('name') || String(u.getString('email')).split('@')[0],
      foto: u.getString('avatar'),
    }
  }

  /** Aviso discreto para uma pessoa. Nunca derruba a operação. */
  function avisar(app, paraId, kind, text, extra) {
    if (!paraId) return
    try {
      var n = new Record(app.findCollectionByNameOrId('notices'))
      n.set('user_id', paraId)
      n.set('kind', kind)
      n.set('text', String(text).slice(0, 500))
      extra = extra || {}
      if (extra.ator) n.set('actor_name', String(extra.ator).slice(0, 120))
      if (extra.projeto) n.set('project_id', extra.projeto)
      if (extra.avanco) n.set('action_id', extra.avanco)
      if (extra.vinculo) n.set('member_id', extra.vinculo)
      app.save(n)
    } catch (err) {
      try {
        app.logger().warn('aviso não gravado', 'kind', kind, 'erro', String(err))
      } catch (_) {}
    }
  }

  /** Marca no histórico algo que não se desfaz pelo botão Desfazer. */
  function marcar(ctx, projectId) {
    ctx.projectId = projectId
    ctx.changes.push({ c: 'projects', id: projectId, k: 'share', before: {}, after: {} })
  }

  /**
   * Quem deixa de participar entrega ao dono os avanços que tinha no
   * resultado: nada fica órfão e o histórico guarda quem fez o quê.
   */
  function entregarAoDono(app, project, userId) {
    var dono = project.getString('user_id')
    var acts = todos(app, 'actions', 'project_id = {:p} && user_id = {:u}', { p: project.id, u: userId })
    for (var i = 0; i < acts.length; i++) {
      acts[i].set('user_id', dono)
      acts[i].set('delegated_by', '')
      acts[i].set('is_next_step', false)
      app.save(acts[i])
    }
    // O que essa pessoa tinha passado adiante segue com quem está fazendo.
    var passados = todos(app, 'actions', 'project_id = {:p} && delegated_by = {:u}', { p: project.id, u: userId })
    for (var j = 0; j < passados.length; j++) {
      passados[j].set('delegated_by', '')
      app.save(passados[j])
    }
    return acts.length
  }

  function tirarParticipante(app, project, userId) {
    var ids = membrosDe(project).filter(function (m) {
      return m !== userId
    })
    project.set('member_ids', ids)
    app.save(project)
    return entregarAoDono(app, project, userId)
  }

  function label(rec) {
    var n = rec.getInt ? rec.getInt('sequence_number') : 0
    return (n ? '#' + n + ' ' : '') + '"' + rec.getString('title') + '"'
  }

  // ---------------------------------------------------------------- contexto de escrita

  function makeCtx(app, actor) {
    var changes = []
    return {
      app: app,
      actor: actor,
      userId: actor.userId,
      changes: changes,
      create: function (collection, data) {
        var col = app.findCollectionByNameOrId(collection)
        var rec = new Record(col)
        rec.set('user_id', actor.userId)
        var after = {}
        for (var k in data) {
          if (data[k] === undefined) continue
          rec.set(k, data[k])
          after[k] = norm(data[k])
        }
        app.save(rec)
        changes.push({ c: collection, id: rec.id, k: 'create', before: {}, after: after })
        return rec
      },
      update: function (rec, data) {
        var collection = rec.collection().name
        var before = {}
        var after = {}
        var changed = false
        for (var k in data) {
          if (data[k] === undefined) continue
          var prev = norm(rec.get(k))
          var next = norm(data[k])
          if (prev === next) continue
          before[k] = prev
          after[k] = next
          rec.set(k, data[k])
          changed = true
        }
        if (!changed) return rec
        app.save(rec)
        changes.push({ c: collection, id: rec.id, k: 'update', before: before, after: after })
        return rec
      },
      // Exclusão física: sai do banco e não volta. O evento guarda só o nome.
      remove: function (rec) {
        var collection = rec.collection().name
        var before = {}
        var nome = rec.getString('title') || rec.getString('note')
        if (nome) before.title = String(nome).slice(0, 200)
        var id = rec.id
        app.delete(rec)
        changes.push({ c: collection, id: id, k: 'delete', before: before, after: {} })
      },
    }
  }

  // ---------------------------------------------------------------- excluir

  var EXCLUIVEIS = {
    vontade: ['wishes', 'Vontade'],
    responsabilidade: ['responsibilities', 'Responsabilidade'],
    resultado: ['projects', 'Resultado'],
    estrategia: ['strategies', 'Estratégia'],
    avanco: ['actions', 'Avanço'],
  }

  function todos(app, collection, filter, params) {
    return app.findRecordsByFilter(collection, filter, '', 0, 0, params)
  }

  /**
   * Tudo o que está embaixo de um elemento, na ordem da escada. Devolve os
   * registros a apagar e a contagem que a pessoa vê antes de confirmar.
   */
  function abaixoDe(app, userId, elemento, id) {
    var def = EXCLUIVEIS[elemento]
    if (!def)
      throw rule(
        'ELEMENTO_INVALIDO',
        'elemento deve ser vontade, responsabilidade, resultado, estrategia ou avanco.',
      )
    var raiz
    if (elemento === 'estrategia') {
      try {
        raiz = app.findRecordById('strategies', id)
      } catch (_) {
        throw new NotFoundError('Estratégia não encontrado(a): ' + id)
      }
      var doGrupo = safeFind(app, 'projects', raiz.getString('project_id'))
      if (doGrupo && doGrupo.getString('user_id') !== userId && participa(doGrupo, userId))
        throw rule('SO_QUEM_CRIOU', 'Só quem criou o resultado exclui uma estratégia dele. Você pode arquivar.')
      findOwned(app, 'projects', raiz.getString('project_id'), userId, 'Estratégia')
    } else raiz = findOwned(app, def[0], id, userId, def[1])
    if (elemento === 'avanco' && raiz.getString('delegated_by') && raiz.getString('delegated_by') !== userId)
      throw rule('AVANCO_PASSADO', 'Este avanço foi passado para você. Devolva em vez de excluir.')

    var projetos = []
    var estrategias = []
    var avancos = []
    var visto = {}
    var juntaAvancos = function (lista) {
      for (var i = 0; i < lista.length; i++)
        if (!visto[lista[i].id]) {
          visto[lista[i].id] = true
          avancos.push(lista[i])
        }
    }
    if (elemento === 'vontade') {
      projetos = todos(app, 'projects', 'user_id = {:u} && wish_id = {:id}', { u: userId, id: id })
      juntaAvancos(todos(app, 'actions', 'user_id = {:u} && wish_id = {:id}', { u: userId, id: id }))
    }
    if (elemento === 'responsabilidade') {
      projetos = todos(app, 'projects', 'user_id = {:u} && responsibility_id = {:id}', { u: userId, id: id })
      juntaAvancos(todos(app, 'actions', 'user_id = {:u} && responsibility_id = {:id}', { u: userId, id: id }))
    }
    if (elemento === 'resultado') projetos = [raiz]
    for (var p = 0; p < projetos.length; p++) {
      estrategias = estrategias.concat(todos(app, 'strategies', 'project_id = {:id}', { id: projetos[p].id }))
      juntaAvancos(todos(app, 'actions', 'project_id = {:id}', { id: projetos[p].id }))
    }
    if (elemento === 'estrategia') {
      estrategias = [raiz]
      juntaAvancos(todos(app, 'actions', 'strategy_id = {:id}', { id: id }))
    }
    if (elemento === 'avanco') juntaAvancos([raiz])

    // Resultado compartilhado não vai para a Lixeira com o trabalho dos outros.
    for (var pc = 0; pc < projetos.length; pc++)
      if (compartilhado(projetos[pc]))
        throw rule(
          'RESULTADO_COMPARTILHADO',
          'O resultado ' + label(projetos[pc]) + ' está compartilhado. Pare de compartilhar antes de excluir.',
        )
    for (var ac = 0; ac < avancos.length; ac++)
      if (avancos[ac].getString('user_id') !== userId)
        throw rule(
          'AVANCO_DE_OUTRA_PESSOA',
          'Há avanços de outras pessoas aqui. Peça para devolverem ou pare de compartilhar antes de excluir.',
        )

    // O que vai junto, preso a cada item: notas, tempo registrado e anexos.
    var notas = []
    var tempos = []
    var anexos = []
    var vistoExtra = {}
    var junta = function (alvo, lista) {
      for (var i = 0; i < lista.length; i++)
        if (!vistoExtra[lista[i].id]) {
          vistoExtra[lista[i].id] = true
          alvo.push(lista[i])
        }
    }
    var anexosDe = function (tipo, eid) {
      junta(anexos, todos(app, 'references', 'user_id = {:u} && element_type = {:t} && element_id = {:id}', { u: userId, t: tipo, id: eid }))
    }
    for (var a = 0; a < avancos.length; a++) {
      junta(notas, todos(app, 'progress_logs', 'action_id = {:id}', { id: avancos[a].id }))
      junta(tempos, todos(app, 'time_entries', 'action_id = {:id}', { id: avancos[a].id }))
      anexosDe('avanco', avancos[a].id)
    }
    for (var e = 0; e < estrategias.length; e++) anexosDe('estrategia', estrategias[e].id)
    for (var q = 0; q < projetos.length; q++) {
      junta(notas, todos(app, 'progress_logs', 'project_id = {:id}', { id: projetos[q].id }))
      junta(tempos, todos(app, 'time_entries', 'project_id = {:id}', { id: projetos[q].id }))
      anexosDe('resultado', projetos[q].id)
    }
    if (elemento === 'responsabilidade') anexosDe('responsabilidade', id)
    if (elemento === 'vontade') junta(notas, todos(app, 'progress_logs', 'wish_id = {:id}', { id: id }))
    if (elemento === 'responsabilidade') junta(notas, todos(app, 'progress_logs', 'responsibility_id = {:id}', { id: id }))

    var proprio = function (lista) {
      var n = 0
      for (var i = 0; i < lista.length; i++) if (lista[i].id !== raiz.id) n++
      return n
    }
    return {
      raiz: raiz,
      nome: def[1],
      projetos: projetos,
      estrategias: estrategias,
      avancos: avancos,
      notas: notas,
      tempos: tempos,
      anexos: anexos,
      abaixo: {
        resultados: proprio(projetos),
        estrategias: proprio(estrategias),
        avancos: proprio(avancos),
        notas: notas.length,
        tempos: tempos.length,
        anexos: anexos.length,
      },
    }
  }

  // ---------------------------------------------------------------- o fio

  function purposeOf(app, userId) {
    try {
      return app.findRecordById('users', userId).getString('life_purpose')
    } catch (_) {
      return ''
    }
  }

  function safeFind(app, collection, id) {
    if (!id) return null
    try {
      return app.findRecordById(collection, id)
    } catch (_) {
      return null
    }
  }

  /**
   * Monta a frase do porquê: "Faço X, pela estratégia S, para alcançar R,
   * porque P." Avanço sem ligação devolve fio vazio e sem_fio=true.
   */
  function fioOf(app, action, purpose, cache, viewer) {
    cache = cache || {}
    viewer = viewer || action.getString('user_id')
    var get = function (c, id) {
      var key = c + ':' + id
      if (!(key in cache)) cache[key] = safeFind(app, c, id)
      return cache[key]
    }
    var title = action.getString('title')
    var result = get('projects', action.getString('project_id'))
    var strategy = get('strategies', action.getString('strategy_id'))
    var directResp =
      action.getString('user_id') === viewer ? get('responsibilities', action.getString('responsibility_id')) : null
    var directWish =
      action.getString('user_id') === viewer ? get('wishes', action.getString('wish_id')) : null
    // De onde o resultado nasce é de cada um: quem participa de um resultado
    // de outra pessoa vê o SEU porquê, nunca o do dono.
    var origem = result
    if (result && result.getString('user_id') !== viewer) {
      var vk = 'vinculo:' + result.id + ':' + viewer
      if (!(vk in cache)) cache[vk] = vinculoDe(app, result.id, viewer)
      origem = cache[vk]
    }
    var resp = result ? (origem ? get('responsibilities', origem.getString('responsibility_id')) : null) : directResp
    var wish = result ? (origem ? get('wishes', origem.getString('wish_id')) : null) : directWish
    var parts = ['Faço "' + title + '"']
    if (strategy) parts.push('pela estratégia "' + strategy.getString('title') + '"')
    if (result) {
      parts.push('para alcançar "' + result.getString('title') + '"')
      if (wish) parts.push('realizando a vontade "' + wish.getString('title') + '"')
      else if (resp) parts.push('sustentando "' + resp.getString('title') + '"')
    } else if (wish) {
      parts.push('para realizar a vontade "' + wish.getString('title') + '"')
    } else if (resp) {
      parts.push('para sustentar "' + resp.getString('title') + '"')
    }
    var semFio = !result && !resp && !wish
    if (!semFio && purpose) {
      var p = purpose.replace(/[.\s]+$/, '')
      parts.push('porque ' + p.charAt(0).toLowerCase() + p.slice(1))
    }
    return {
      frase: semFio ? '' : parts.join(', ') + '.',
      sem_fio: semFio,
      // sugerido = um agente deduziu esta ligação e a pessoa ainda não confirmou
      sugerido: !semFio && action.getBool('link_suggested') && action.getString('user_id') === viewer,
      resultado: result
        ? { id: result.id, titulo: result.getString('title'), compartilhado: compartilhado(result) }
        : null,
      estrategia: strategy ? { id: strategy.id, titulo: strategy.getString('title') } : null,
      responsabilidade: resp ? { id: resp.id, titulo: resp.getString('title') } : null,
      vontade: wish ? { id: wish.id, titulo: wish.getString('title') } : null,
      // vontade = nasce de uma Vontade; responsabilidade = nasce de uma
      // Responsabilidade (ou é rotina dela); livre = não nasce de nenhuma
      apoio: wish ? 'vontade' : resp ? 'responsabilidade' : 'livre',
    }
  }

  function actionView(app, a, purpose, cache, viewer) {
    var kind = kindOf(a)
    var passou = a.getString('delegated_by')
    var hoje = (cache && cache.__hoje) || todayFor(app, viewer || a.getString('user_id'))
    if (cache) cache.__hoje = hoje
    var quando = a.getString('planned_date')
    var st = a.getString('status')
    var aberto = st !== 'feita' && st !== 'cancelada'
    var fio = fioOf(app, a, purpose, cache, viewer)
    return {
      responsavel_id: a.getString('user_id'),
      passado_por: passou ? pessoaView(app, passou) : null,
      id: a.id,
      numero: a.getInt('sequence_number') || null,
      titulo: a.getString('title'),
      tipo: kind,
      tipo_nome: KIND_LABEL[kind],
      situacao: situacaoDe(st),
      status: st,
      contexto: a.getString('context'),
      quando: quando,
      hora: a.getString('planned_time'),
      principal: aberto && a.getBool('is_next_step') && quando === hoje,
      para_hoje: aberto && quando === hoje,
      ficou_de_antes: aberto && !!quando && quando < hoje,
      aguardando: a.getString('waiting_for'),
      esperando_desde: a.getString('waiting_since'),
      cobrar_em: a.getString('follow_up_on'),
      rastro: a.getString('trail'),
      levou_minutos: a.getInt('spent_minutes') || 0,
      fio: fio,
      // A ligação foi deduzida por um agente e a pessoa ainda não confirmou.
      ligacao_sugerida: fio.sugerido,
      repete: repeticaoView(app, a),
    }
  }

  function resultView(r, app, viewer) {
    var respId = r.getString('responsibility_id')
    var wishId = r.getString('wish_id')
    var meu = !viewer || r.getString('user_id') === viewer
    if (!meu) {
      var v = vinculoDe(app, r.id, viewer)
      respId = v ? v.getString('responsibility_id') : ''
      wishId = v ? v.getString('wish_id') : ''
    }
    var membros = membrosDe(r)
    return {
      meu: meu,
      compartilhado: membros.length > 0,
      dono: app && membros.length > 0 ? pessoaView(app, r.getString('user_id')) : null,
      participantes: membros.length,
      id: r.id,
      numero: r.getInt('sequence_number') || null,
      titulo: r.getString('title'),
      prazo: r.getString('deadline'),
      como_sei: r.getString('completion_condition'),
      proxima_parada: r.getString('next_stop'),
      status: r.getString('status'),
      contexto: r.getString('context'),
      responsabilidade_id: respId || null,
      vontade_id: wishId || null,
    }
  }

  // ---------------------------------------------------------------- repetição
  // Um avanço que se repete pertence a uma série (recurrence_series). A série
  // guarda o ritmo; cada vez é um avanço próprio. Quando a vez aberta é
  // concluída ou pulada, a próxima nasce sozinha, na data seguinte do ritmo.

  var FREQUENCIAS = ['nao', 'dia', 'dias_uteis', 'semana', 'mes', 'ano']
  var DIAS_DA_SEMANA = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']

  function regraDaSerie(series) {
    var raw = series.get('rule')
    try {
      if (typeof raw === 'string') return JSON.parse(raw)
      if (raw && typeof raw.string === 'function') return JSON.parse(raw.string())
      return JSON.parse(JSON.stringify(raw))
    } catch (_) {
      return null
    }
  }

  function diaDaSemana(data) {
    var d = new Date(Date.UTC(+data.slice(0, 4), +data.slice(5, 7) - 1, +data.slice(8, 10)))
    return ((d.getUTCDay() + 6) % 7) + 1 // 1 = segunda ... 7 = domingo
  }

  function diaSeguinte(data) {
    var d = new Date(Date.UTC(+data.slice(0, 4), +data.slice(5, 7) - 1, +data.slice(8, 10) + 1))
    return d.toISOString().slice(0, 10)
  }

  function dataCurta(data) {
    return data.slice(8, 10) + '/' + data.slice(5, 7)
  }

  /** O ritmo em palavras: "todo dia", "toda semana, na segunda e na quarta". */
  function ritmoEmPalavras(regra) {
    var rep = (regra && regra.repeat) || {}
    var n = rep.interval || 1
    if (rep.unit === 'day') return n === 1 ? 'todo dia' : 'a cada ' + n + ' dias'
    if (rep.unit === 'week') {
      var dias = (rep.weekdays || []).slice().sort()
      if (n === 1 && dias.join(',') === '1,2,3,4,5') return 'nos dias úteis'
      var nomes = dias.map(function (d) {
        return DIAS_DA_SEMANA[d - 1]
      })
      var quando = nomes.length
        ? ', ' + (nomes.length === 1 ? 'na ' + nomes[0] : 'em ' + nomes.slice(0, -1).join(', ') + ' e ' + nomes[nomes.length - 1])
        : ''
      quando = quando.replace('na sábado', 'no sábado').replace('na domingo', 'no domingo')
      return (n === 1 ? 'toda semana' : 'a cada ' + n + ' semanas') + quando
    }
    if (rep.unit === 'month') {
      var dia = rep.selector && rep.selector.day
      return (n === 1 ? 'todo mês' : 'a cada ' + n + ' meses') + (dia ? ', no dia ' + dia : '')
    }
    if (rep.unit === 'year') return n === 1 ? 'todo ano' : 'a cada ' + n + ' anos'
    return ''
  }

  /** A série ativa de um avanço, ou null (sem série, pausada ou parada). */
  function serieAtivaDe(app, a) {
    var sid = a.getString('recurrence_series_id')
    if (!sid) return null
    var s = safeFind(app, 'recurrence_series', sid)
    return s && s.getString('status') === 'active' ? s : null
  }

  function repeticaoView(app, a) {
    var s = serieAtivaDe(app, a)
    if (!s) return null
    var regra = regraDaSerie(s)
    return regra ? { serie_id: s.id, ritmo: ritmoEmPalavras(regra), regra: regra.repeat } : null
  }

  function montarRegra(input, inicio, fuso) {
    var freq = str(input.frequencia)
    var n = parseInt(input.a_cada, 10) || 1
    if (n < 1 || n > 99) throw rule('RITMO_INVALIDO', 'a_cada deve ficar entre 1 e 99.')
    var rep
    if (freq === 'dia') rep = { unit: 'day', interval: n }
    else if (freq === 'dias_uteis') rep = { unit: 'week', interval: 1, weekdays: [1, 2, 3, 4, 5] }
    else if (freq === 'semana') {
      var dias = Array.isArray(input.dias_semana) ? input.dias_semana : []
      var limpos = []
      for (var i = 0; i < dias.length; i++) {
        var d = parseInt(dias[i], 10)
        if (!(d >= 1 && d <= 7)) throw rule('RITMO_INVALIDO', 'dias_semana vai de 1 (segunda) a 7 (domingo).')
        if (limpos.indexOf(d) < 0) limpos.push(d)
      }
      if (!limpos.length) limpos = [diaDaSemana(inicio)]
      rep = { unit: 'week', interval: n, weekdays: limpos.sort() }
    } else if (freq === 'mes') rep = { unit: 'month', interval: n, selector: { kind: 'day', day: +inicio.slice(8, 10) } }
    else if (freq === 'ano') rep = { unit: 'year', interval: n, month: +inicio.slice(5, 7), day: +inicio.slice(8, 10) }
    else throw rule('RITMO_INVALIDO', 'frequencia deve ser uma de: ' + FREQUENCIAS.join(', ') + '.')
    return { version: 1, mode: 'calendar', start_date: inicio, timezone: fuso, end: { kind: 'never' }, repeat: rep }
  }

  /**
   * Depois de concluir ou pular uma vez: cria a próxima, se a série está ativa
   * e não ficou outra vez aberta. Devolve { avanco_id, data } ou null.
   */
  function criarProximaVez(ctx, a) {
    var app = ctx.app
    var s = serieAtivaDe(app, a)
    if (!s || a.getString('user_id') !== ctx.userId) return null
    var irmaos = app.findRecordsByFilter('actions', 'recurrence_series_id = {:s}', '', 0, 0, { s: s.id })
    var maior = 0
    for (var i = 0; i < irmaos.length; i++) {
      var st = irmaos[i].getString('status')
      if (irmaos[i].id !== a.id && st !== 'feita' && st !== 'cancelada') return null
      maior = Math.max(maior, irmaos[i].getInt('recurrence_ordinal'))
    }
    var regra = regraDaSerie(s)
    if (!regra) return null
    var calendario = require(__hooks + '/lib/recurrence-calendar.js')
    // A próxima data do ritmo depois da vez feita. Se a pessoa concluiu com
    // atraso, não empilha as vezes perdidas: a próxima é sempre no futuro.
    var hoje = todayFor(app, ctx.userId)
    var base = a.getString('planned_date')
    if (!base || base < hoje) base = hoje
    var previa = calendario.previewCalendar(regra, diaSeguinte(base), 1)
    if (!previa || previa.state !== 'pronto' || !previa.dates.length) return null
    var data = String(previa.dates[0].date)
    // Resultado encerrado ou estratégia arquivada: a rotina não segue presa a eles.
    var projectId = a.getString('project_id')
    var strategyId = a.getString('strategy_id')
    if (projectId) {
      var proj = safeFind(app, 'projects', projectId)
      var aberto = proj && ['ativo', 'rascunho', 'futuro', 'pausado'].indexOf(proj.getString('status')) >= 0
      if (!aberto) return null
      var est = strategyId ? safeFind(app, 'strategies', strategyId) : null
      if (!est || est.getString('status') !== 'ativa') strategyId = ''
    }
    var kind = kindOf(a)
    var nova = ctx.create('actions', {
      title: a.getString('title'),
      kind: kind,
      context: a.getString('context'),
      status: 'pronta',
      project_id: projectId || undefined,
      strategy_id: strategyId || undefined,
      responsibility_id: a.getString('responsibility_id') || undefined,
      wish_id: a.getString('wish_id') || undefined,
      // a vez seguinte herda a ligação e, com ela, se ainda é sugestão
      link_suggested: a.getBool('link_suggested') || undefined,
      description: a.getString('description') || undefined,
      waiting_for: a.getString('waiting_for') || undefined,
      planned_date: data,
      planned_time: a.getString('planned_time') || undefined,
      planned_timezone: a.getString('planned_timezone') || regra.timezone,
      recurrence_series_id: s.id,
      recurrence_ordinal: maior + 1,
      recurrence_revision: 1,
    })
    return { avanco_id: nova.id, quando: data }
  }

  // ---------------------------------------------------------------- regras compartilhadas

  function resolveKind(v, fallback) {
    var k = str(v) || fallback || 'acao'
    if (OLD_KINDS[k]) return OLD_KINDS[k]
    if (KINDS.indexOf(k) < 0)
      throw rule('TIPO_INVALIDO', 'Tipo deve ser acao ou compromisso.')
    return k
  }

  function kindOf(a) {
    var k = a.getString('kind') || 'acao'
    return OLD_KINDS[k] || k
  }

  /** As três situações que a pessoa vê (mais cancelado, que é um fim). */
  function situacaoDe(st) {
    if (st === 'feita') return 'feito'
    if (st === 'cancelada') return 'cancelado'
    if (st === 'aguardando' || st === 'bloqueada') return 'esperando'
    return 'aberto'
  }

  /**
   * A data única do avanço: "quando" (AAAA-MM-DD) e "hora" (HH:mm). Os nomes
   * antigos (data_planejada, prazo, hora_planejada) seguem aceitos.
   * Devolve tem=false quando a entrada não fala de data.
   */
  function quandoDe(input) {
    var out = { tem: false, data: '', temHora: false, hora: '' }
    var campos = ['quando', 'data_planejada', 'prazo']
    for (var i = 0; i < campos.length; i++) {
      if (!has(input, campos[i])) continue
      out.tem = true
      out.data = str(input[campos[i]])
      break
    }
    if (out.tem && out.data && !isDate(out.data))
      throw rule('DATA_INVALIDA', 'quando deve ser AAAA-MM-DD.')
    if (has(input, 'hora')) {
      out.temHora = true
      out.hora = str(input.hora)
    } else if (has(input, 'hora_planejada')) {
      out.temHora = true
      out.hora = str(input.hora_planejada)
    }
    if (out.hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(out.hora))
      throw rule('HORA_INVALIDA', 'hora deve ser HH:mm.')
    return out
  }

  function fusoDe(app, userId) {
    var tz = ''
    try {
      tz = app.findRecordById('users', userId).getString('timezone')
    } catch (_) {}
    return tz || 'America/Sao_Paulo'
  }

  /** Quanto tempo levou, em minutos inteiros (0 limpa). */
  // Conclusão em dia passado: registro retroativo ("fiz isto em tal dia").
  // O guarda de conclusão (action-completion.pb.js) sempre grava o agora do
  // servidor e preserva o que já existe; por isso o dia pedido é gravado
  // direto na coluna, depois da gravação normal. Meio-dia de Brasília, para
  // o dia valer em qualquer fuso próximo.
  function fixarConclusao(ctx, a, dia) {
    dia = str(dia)
    if (!isDate(dia)) throw rule('DATA_INVALIDA', 'concluido_em deve ser AAAA-MM-DD.')
    if (dia > todayFor(ctx.app, ctx.userId))
      throw rule('CONCLUSAO_NO_FUTURO', 'concluido_em não pode ser um dia que ainda não chegou.')
    ctx.app
      .db()
      .newQuery('UPDATE actions SET completed_at = {:d} WHERE id = {:id}')
      .bind({ d: dia + ' 15:00:00.000Z', id: a.id })
      .execute()
    return dia
  }

  function minutosDe(v) {
    var n = parseInt(v, 10)
    if (isNaN(n) || n < 0 || n > 24 * 60)
      throw rule('TEMPO_INVALIDO', 'levou_minutos deve ser um número de minutos entre 0 e 1440.')
    return n
  }

  /**
   * O próximo passo de cada Resultado ativo: o avanço aberto com a data mais
   * próxima ou, sem data, o mais antigo. Resultado sem avanço aberto entra
   * com avanco = null, para a pessoa ver que ele está parado.
   */
  function candidatosAPrincipal(app, userId, purpose, cache) {
    var ativos = app.findRecordsByFilter('projects', "user_id = {:u} && status = 'ativo'", 'deadline', 0, 0, {
      u: userId,
    })
    ativos.sort(PORPRAZO)
    var out = []
    for (var i = 0; i < ativos.length; i++) {
      var abertos = app.findRecordsByFilter(
        'actions',
        "user_id = {:u} && project_id = {:p} && status = 'pronta'",
        'created',
        200,
        0,
        { u: userId, p: ativos[i].id },
      )
      var melhor = null
      for (var j = 0; j < abertos.length; j++) {
        var d = abertos[j].getString('planned_date')
        if (!melhor) melhor = abertos[j]
        else {
          var dm = melhor.getString('planned_date')
          if (d && (!dm || d < dm)) melhor = abertos[j]
        }
      }
      out.push({
        resultado_id: ativos[i].id,
        resultado: ativos[i].getString('title'),
        prazo: ativos[i].getString('deadline').slice(0, 10) || null,
        avanco: melhor ? actionView(app, melhor, purpose, cache) : null,
      })
    }
    return out
  }

  // Um resultado está em movimento quando é ativo e tem ao menos um avanço
  // aberto. O limite do método conta só esses: é um limite de atenção, não de
  // duração. Resultado longo sem rodada aberta fica em Depois e não ocupa vaga.
  function abertosPorResultado(app, userId) {
    var open = app.findRecordsByFilter(
      'actions',
      "user_id = {:u} && project_id != '' && status != 'feita' && status != 'cancelada'",
      '',
      0,
      0,
      { u: userId },
    )
    var by = {}
    for (var i = 0; i < open.length; i++) {
      var pid = open[i].getString('project_id')
      by[pid] = (by[pid] || 0) + 1
    }
    return by
  }

  function resultadosEmMovimento(app, userId, exceptId) {
    var active = app.findRecordsByFilter('projects', "user_id = {:u} && status = 'ativo'", '', 0, 0, {
      u: userId,
    })
    var by = abertosPorResultado(app, userId)
    var n = 0
    for (var i = 0; i < active.length; i++) if (active[i].id !== exceptId && by[active[i].id]) n++
    return n
  }

  // O limite é uma pergunta, não uma recusa. Para o agente, a primeira chamada
  // volta com a pergunta a fazer; se a pessoa quiser manter todos, ele repete
  // com acima_do_limite=true. No app quem age é a própria pessoa: vai o aviso.
  function checkActiveLimit(ctx, exceptId, ciente) {
    var n = resultadosEmMovimento(ctx.app, ctx.userId, exceptId)
    if (n >= MAX_ACTIVE_RESULTS) {
      var texto =
        'Já existem ' + n + ' resultados em movimento (ativos e com avanço aberto). O método sugere até ' +
        MAX_ACTIVE_RESULTS + ', para a atenção dar conta.'
      if (ctx.actor && ctx.actor.type === 'agente' && !ciente)
        throw rule(
          'LIMITE_RESULTADOS',
          texto +
            ' Pergunte à pessoa: "qual destes cede atenção agora?" e mova o escolhido para Depois ' +
            "(decidir_resultado com decisao 'futuro'). Se ela quiser manter todos, repita esta chamada com " +
            'acima_do_limite=true. Não decida por ela.',
        )
      return texto + ' Este entra mesmo assim, por escolha da pessoa.'
    }
    return n + 1 > SUGGESTED_ACTIVE_RESULTS
      ? 'Com este são ' + (n + 1) + ' resultados em movimento, perto do limite de ' + MAX_ACTIVE_RESULTS + '.'
      : ''
  }

  // O que falta na escada, em ordem de importância: primeiro o que trava a ação
  // (resultado sem avanço), depois a forma, depois os degraus de cima. O agente
  // oferece fechar uma por conversa; o Mapa mostra as mesmas, com a frase a dizer.
  function lacunasDaEscada(m) {
    var out = []
    var meus = m.resultados.filter(function (v) {
      return v.meu && v.status === 'ativo'
    })
    var i
    for (i = 0; i < meus.length; i++)
      if (!meus[i].avancos_abertos)
        out.push({
          tipo: 'resultado_sem_avanco',
          elemento: 'resultado',
          id: meus[i].id,
          titulo: meus[i].titulo,
          falta: meus[i].avancos_feitos
            ? 'A rodada acabou e não há avanço aberto.'
            : 'Ainda não tem nenhum avanço.',
          diga_ao_agente: 'Monte a próxima rodada do resultado: ' + meus[i].titulo,
          como_fechar:
            'ver_rodada com este resultado_id e proponha a rodada. Se a pessoa não for mexer nele agora, ofereça guardar em Depois (decidir_resultado com futuro).',
        })
    for (i = 0; i < meus.length; i++)
      // Uma lacuna por elemento: quem já entrou por falta de avanço não repete.
      if (meus[i].avancos_abertos && !String(meus[i].como_sei || '').trim())
        out.push({
          tipo: 'resultado_sem_como_sei',
          elemento: 'resultado',
          id: meus[i].id,
          titulo: meus[i].titulo,
          falta: 'Não diz como saber que chegou.',
          diga_ao_agente: 'Me ajude a escrever o como sei do resultado: ' + meus[i].titulo,
          como_fechar: 'Ofereça um "como sei" verificável, espere o sim e grave com editar_resultado.',
        })
    var comResultado = { vontade: {}, responsabilidade: {} }
    for (i = 0; i < m.resultados.length; i++) {
      if (m.resultados[i].vontade_id) comResultado.vontade[m.resultados[i].vontade_id] = true
      if (m.resultados[i].responsabilidade_id)
        comResultado.responsabilidade[m.resultados[i].responsabilidade_id] = true
    }
    for (i = 0; i < m.vontades.length; i++) {
      var w = m.vontades[i]
      if (comResultado.vontade[w.id] || (m.comAvancoDireto.vontade[w.id] || []).length) continue
      out.push({
        tipo: 'vontade_sem_resultado',
        elemento: 'vontade',
        id: w.id,
        titulo: w.getString('title'),
        falta: 'Nenhum resultado nem avanço nasce dela.',
        diga_ao_agente: 'Proponha um primeiro resultado para a vontade: ' + w.getString('title'),
        como_fechar:
          'ver_roteiro com momento "resultado". Se a pessoa não quiser mexer nela agora, tudo bem: Vontade pode esperar.',
      })
    }
    for (i = 0; i < m.responsabilidades.length; i++) {
      var r = m.responsabilidades[i]
      if (String(r.getString('description') || '').trim()) continue
      out.push({
        tipo: 'responsabilidade_sem_padrao',
        elemento: 'responsabilidade',
        id: r.id,
        titulo: r.getString('title'),
        falta: 'Não diz o padrão a manter.',
        diga_ao_agente: 'Me ajude a definir o padrão da responsabilidade: ' + r.getString('title'),
        como_fechar:
          'Pergunte "o que é isso estar de pé?", escreva o padrão em uma ou duas linhas, espere o sim e grave em descricao (editar_responsabilidade). Se houver algo que se repete, ofereça uma rotina (repetir_avanco).',
      })
    }
    if (!m.proposito)
      out.push({
        tipo: 'sem_proposito',
        elemento: 'proposito',
        id: '',
        titulo: 'Propósito',
        falta: 'A frase do topo ainda não foi escrita.',
        diga_ao_agente: 'Me ajude a escrever meu propósito',
        como_fechar:
          'Escreva duas ou três frases na forma "Eu existo para..., para que...", com as palavras da pessoa, e deixe ela escolher, misturar ou adiar (definir_proposito).',
      })
    return out
  }

  // O que falta para o resultado ficar na forma do método. Não impede gravar:
  // volta como pergunta para o agente fazer à pessoa.
  var INFINITIVO = /^[a-zà-ú]{3,}(ar|er|ir|or|ôr)$/
  function perguntasDeForma(title, comoSei, respId, wishId) {
    var out = []
    var primeira = String(title || '').trim().split(/\s+/)[0] || ''
    if (INFINITIVO.test(primeira.toLowerCase()))
      out.push(
        'O título começa por um verbo ("' + primeira + '") e parece atividade. Pergunte: "como fica escrito como algo já pronto?" (ex.: "Proposta fechada" em vez de "Fechar a proposta").',
      )
    if (!String(comoSei || '').trim())
      out.push('Falta o "como sei". Pergunte: "como você vai saber que chegou?" e grave em como_sei (editar_resultado).')
    if (!respId && !wishId)
      out.push(
        'Sem origem. Olhe o Mapa, proponha a Vontade ou a Responsabilidade de onde ele nasce e confirme com a pessoa. Se nenhuma explica, falta um degrau acima, ou o resultado não é dela.',
      )
    return out
  }

  function checkResultShape(title, deadline) {
    if (!title)
      throw rule(
        'RESULTADO_ESTADO',
        'Escreva o resultado como um estado alcançado (ex.: "Empresa funcionando duas semanas sem mim").',
      )
    if (!deadline)
      throw rule(
        'RESULTADO_PRAZO',
        'Resultado ativo precisa de prazo (AAAA-MM-DD), para que no prazo dê para responder "alcancei ou não?".',
      )
    if (!isDate(deadline))
      throw rule('DATA_INVALIDA', 'Prazo deve estar no formato AAAA-MM-DD e ser uma data real.')
  }

  // O fio é escolha da pessoa. Quando um agente liga um avanço sem dizer que
  // ela escolheu a ligação, a ligação nasce como sugestão.
  var DICA_LIGACAO_SUGERIDA =
    'A ligação entrou como sugestão sua. Diga à pessoa, em uma linha, a que você ligou; ela confirma ou troca com um toque no app (Hoje ou a ficha do avanço). Se ela confirmar aqui na conversa, use confirmar_ligacao.'
  function ligacaoSugerida(ctx, input, links) {
    var temFio = !!(links.project_id || links.responsibility_id || links.wish_id)
    var r = ai.ligacaoSugerida(ctx.actor ? ctx.actor.type : 'pessoa', input.ligacao, temFio)
    if (!r.ok) throw rule(r.codigo, r.mensagem)
    return r.valor
  }

  // Uma rodada tem no máximo MAX_ROUND avanços abertos por resultado. O limite
  // segura o agente quando a ideia é dele; o que a pessoa pediu sempre entra.
  var MAX_ROUND = 5
  var ROUND_REOPEN = 3
  function rodadaCheia(ctx, projectId, input, novos) {
    if (!projectId || !ctx.actor || ctx.actor.type !== 'agente') return
    if (str(input._origem) === 'pessoa_disse' || str(input._origem) === 'importado') return
    var abertos = abertosPorResultado(ctx.app, ctx.userId)[projectId] || 0
    if (abertos + novos > MAX_ROUND)
      throw rule(
        'RODADA_CHEIA',
        'Este resultado já tem ' + abertos + ' avanços abertos; a rodada vai até ' + MAX_ROUND +
          '. Ajude a pessoa a escolher o próximo entre os que existem, ou a cancelar os que perderam o sentido. ' +
          'Se foi ela quem pediu este avanço, registre com _origem "pessoa_disse".',
      )
  }

  // Ao concluir um avanço de um resultado: quantos ficaram abertos. Com um ou
  // nenhum, a rodada está no fim e o agente oferece a próxima.
  function fimDeRodada(ctx, projectId) {
    if (!projectId) return null
    var p = safeFind(ctx.app, 'projects', projectId)
    if (!p || p.getString('user_id') !== ctx.userId || p.getString('status') !== 'ativo') return null
    var restam = abertosPorResultado(ctx.app, ctx.userId)[projectId] || 0
    if (restam > 1) return { resultado_id: projectId, abertos: restam, no_fim: false }
    return {
      resultado_id: projectId,
      abertos: restam,
      no_fim: true,
      proximo_passo:
        (restam ? 'Resta um avanço aberto' : 'Não resta avanço aberto') +
        ' em "' + p.getString('title') + '". Pergunte se o resultado já foi alcançado. Se não, ofereça montar a próxima rodada (ver_rodada).',
    }
  }

  /** Resolve os vínculos de um avanço e o contexto coerente. */
  function resolveLinks(ctx, input, current) {
    var app = ctx.app
    var userId = ctx.userId
    var projectId = has(input, 'resultado_id')
      ? str(input.resultado_id)
      : current
        ? current.getString('project_id')
        : ''
    var strategyId = has(input, 'estrategia_id')
      ? str(input.estrategia_id)
      : current
        ? current.getString('strategy_id')
        : ''
    var respId = has(input, 'responsabilidade_id')
      ? str(input.responsabilidade_id)
      : current
        ? current.getString('responsibility_id')
        : ''
    var wishId = has(input, 'vontade_id')
      ? str(input.vontade_id)
      : current
        ? current.getString('wish_id')
        : ''
    // Pedir uma ligação nova troca a outra: quem liga a uma Responsabilidade
    // sai da Vontade, e vice-versa.
    if (has(input, 'responsabilidade_id') && respId && !has(input, 'vontade_id')) wishId = ''
    if (has(input, 'vontade_id') && wishId && !has(input, 'responsabilidade_id')) respId = ''
    if (respId && wishId)
      throw rule(
        'VONTADE_E_RESPONSABILIDADE',
        'Um avanço sem resultado nasce de uma Vontade ou de uma Responsabilidade, nunca das duas.',
      )

    var strategy = null
    if (strategyId) {
      strategy = safeFind(app, 'strategies', strategyId)
      if (!strategy) throw new NotFoundError('Estratégia não encontrado(a): ' + strategyId)
      var sp = strategy.getString('project_id')
      findResultado(app, sp, userId, 'Estratégia')
      if (projectId && projectId !== sp) {
        throw rule(
          'ESTRATEGIA_DE_OUTRO_RESULTADO',
          'A estratégia pertence a outro resultado. Escolha uma estratégia do mesmo resultado.',
        )
      }
      projectId = sp
      if (
        strategy.getString('status') !== 'ativa' &&
        (!current || current.getString('strategy_id') !== strategyId)
      ) {
        throw rule('ESTRATEGIA_ARQUIVADA', 'Só é possível ligar a uma estratégia ativa.')
      }
    }
    var result = null
    var context = ''
    if (projectId) {
      result = findResultado(app, projectId, userId, 'Resultado')
      context = result.getString('context')
      respId = '' // a responsabilidade é herdada do resultado
      wishId = '' // e a vontade também
    } else if (respId) {
      var resp = findOwned(app, 'responsibilities', respId, userId, 'Responsabilidade')
      context = resp.getString('context')
    } else if (wishId) {
      var wishRec = findOwned(app, 'wishes', wishId, userId, 'Vontade')
      context = wishRec.getString('context')
    }
    if (!context) {
      var c = str(input.contexto)
      context =
        c === 'vida' || c === 'trabalho' ? c : current ? current.getString('context') : 'trabalho'
    }
    return {
      project_id: projectId,
      strategy_id: projectId ? strategyId : '',
      responsibility_id: respId,
      wish_id: wishId,
      context: context,
    }
  }

  // ---------------------------------------------------------------- operações

  var S_ID = { type: 'string', description: 'id do registro' }
  var S_DATE = { type: 'string', description: 'data AAAA-MM-DD' }
  var S_CTX = { type: 'string', enum: ['vida', 'trabalho'] }

  var OPS = {
    // ======================= LEITURA =======================
    ver_fio_de_hoje: {
      scope: 'ler',
      write: false,
      title: 'Ver o fio de hoje',
      description:
        'Mostra o dia: o avanço principal, os compromissos de hoje, os avanços com quando = hoje (para_hoje), o que ficou de dias anteriores sem concluir (ficaram_de_antes) e, em cobrar_hoje, o que está em Esperando e chegou o dia de cobrar. Em ligacoes_a_confirmar vêm os avanços abertos cuja ligação um agente deduziu e a pessoa ainda não confirmou. Cada avanço vem com a frase do porquê (o fio). Use antes de propor o plano do dia.',
      schema: { type: 'object', properties: {} },
      run: function (ctx) {
        var app = ctx.app
        var today = todayFor(app, ctx.userId)
        var purpose = purposeOf(app, ctx.userId)
        var open = app.findRecordsByFilter(
          'actions',
          "user_id = {:u} && status != 'feita' && status != 'cancelada' && planned_date != '' && planned_date <= {:d}",
          'planned_date,planned_time',
          200,
          0,
          { u: ctx.userId, d: today },
        )
        var cache = { __hoje: today }
        var out = {
          data: today,
          proposito: purpose,
          principal: null,
          compromissos: [],
          para_hoje: [],
          ficaram_de_antes: [],
          cobrar_hoje: [],
        }
        for (var i = 0; i < open.length; i++) {
          var v = actionView(app, open[i], purpose, cache)
          // Quem está em Esperando só volta ao dia em cobrar_hoje, mais abaixo.
          if (v.status === 'aguardando') continue
          if (v.principal) out.principal = v
          else if (v.ficou_de_antes) out.ficaram_de_antes.push(v)
          else if (v.tipo === 'compromisso') out.compromissos.push(v)
          else out.para_hoje.push(v)
        }
        // Esperas cuja data de cobrar chegou: o que pedir hoje a alguém.
        var aCobrar = app.findRecordsByFilter(
          'actions',
          "user_id = {:u} && status = 'aguardando' && follow_up_on != '' && follow_up_on <= {:d}",
          'follow_up_on',
          50,
          0,
          { u: ctx.userId, d: today },
        )
        for (var c = 0; c < aCobrar.length; c++) out.cobrar_hoje.push(actionView(app, aCobrar[c], purpose, cache))
        // Ligações que um agente deduziu e a pessoa ainda não confirmou.
        var aConfirmar = app.findRecordsByFilter(
          'actions',
          "user_id = {:u} && status != 'feita' && status != 'cancelada' && link_suggested = true",
          '-created',
          20,
          0,
          { u: ctx.userId },
        )
        out.ligacoes_a_confirmar = []
        for (var lg = 0; lg < aConfirmar.length; lg++) {
          var vl = actionView(app, aConfirmar[lg], purpose, cache)
          if (vl.ligacao_sugerida) out.ligacoes_a_confirmar.push(vl)
        }
        out.capturas_pendentes = app.findRecordsByFilter(
          'captures',
          "user_id = {:u} && status = 'pendente'",
          '',
          0,
          0,
          { u: ctx.userId },
        ).length
        out.propostas_pendentes = app.findRecordsByFilter(
          'proposals',
          "user_id = {:u} && status = 'pendente'",
          '',
          0,
          0,
          { u: ctx.userId },
        ).length
        // Sem principal, o método oferece primeiro o próximo passo de cada
        // Resultado ativo: é ali que o dia aproxima um resultado.
        if (!out.principal) out.candidatos_a_principal = candidatosAPrincipal(app, ctx.userId, purpose, cache)
        out.dica = out.principal
          ? ''
          : 'Nenhum avanço principal escolhido. Pergunta do método: qual avanço mais aproxima um resultado seu hoje? Ofereça primeiro os candidatos_a_principal.'
        if (out.para_hoje.length > 5)
          out.dica =
            'Há ' +
            out.para_hoje.length +
            ' avanços para hoje; o método sugere de 3 a 5, fora os compromissos.'
        else if (out.ficaram_de_antes.length)
          out.dica =
            (out.dica ? out.dica + ' ' : '') +
            'Ficaram ' +
            out.ficaram_de_antes.length +
            ' de dias anteriores: para cada um, hoje, outro dia, Esperando ou sem data.'
        return out
      },
    },

    ver_mapa: {
      scope: 'ler',
      write: false,
      title: 'Ver o mapa do sentido',
      description:
        'Devolve a estrutura inteira: Propósito, Vontades ativas (com os avanços ligados direto a elas), Responsabilidades ativas (com os avanços e rotinas que as sustentam), Resultados (ativos e futuros) com suas Estratégias e avanços abertos, e os avanços livres. Use para entender onde encaixar algo novo.',
      schema: { type: 'object', properties: {} },
      run: function (ctx) {
        var app = ctx.app
        var u = ctx.userId
        var resps = app.findRecordsByFilter(
          'responsibilities',
          "user_id = {:u} && status = 'ativa'",
          'title',
          0,
          0,
          { u: u },
        )
        var wishes = app.findRecordsByFilter(
          'wishes',
          "user_id = {:u} && status = 'ativa'",
          'title',
          0,
          0,
          { u: u },
        )
        var results = app.findRecordsByFilter(
          'projects',
          "user_id = {:u} && (status = 'ativo' || status = 'futuro' || status = 'pausado' || status = 'rascunho')",
          'deadline',
          0,
          0,
          { u: u },
        )
        // Resultados de outras pessoas em que participo entram no meu mapa.
        results = results
          .concat(
            resultadosDeOutros(
              app,
              u,
              "status = 'ativo' || status = 'futuro' || status = 'pausado' || status = 'rascunho'",
            ),
          )
          .sort(PORPRAZO)
        var strategies = estrategiasDe(app, u, results, "status = 'ativa'")
        var openActions = app
          .findRecordsByFilter(
            'actions',
            "user_id = {:u} && status != 'feita' && status != 'cancelada'",
            '',
            0,
            0,
            { u: u },
          )
          .concat(avancosDosColegas(app, u, results, "status != 'feita' && status != 'cancelada'"))
        var pessoas = {}
        var pessoa = function (id) {
          if (!pessoas[id]) pessoas[id] = pessoaView(app, id)
          return pessoas[id]
        }
        var countBy = {}
        var semFio = 0
        for (var i = 0; i < openActions.length; i++) {
          var pid = openActions[i].getString('project_id')
          if (pid) countBy[pid] = (countBy[pid] || 0) + 1
          else if (!openActions[i].getString('responsibility_id') && !openActions[i].getString('wish_id')) semFio++
        }
        // Progresso de cada resultado e os avanços abertos de cada estratégia.
        var doneActions = app
          .findRecordsByFilter('actions', "user_id = {:u} && status = 'feita' && project_id != ''", '', 0, 0, {
            u: u,
          })
          .concat(avancosDosColegas(app, u, results, "status = 'feita'"))
        var doneBy = {}
        for (var d = 0; d < doneActions.length; d++) {
          var dp = doneActions[d].getString('project_id')
          doneBy[dp] = (doneBy[dp] || 0) + 1
        }
        var openByStrategy = {}
        var openLoose = {}
        // Avanços sem resultado: os que sustentam uma responsabilidade (rotinas
        // e avulsos) e os livres, que não têm ligação nenhuma e são legítimos.
        var hojeDoMapa = todayFor(app, u)
        var openByResp = {}
        var openByWish = {}
        var openFree = []
        for (var o = 0; o < openActions.length; o++) {
          var oa = openActions[o]
          var item = {
            id: oa.id,
            titulo: oa.getString('title'),
            tipo: kindOf(oa),
            status: oa.getString('status'),
            situacao: situacaoDe(oa.getString('status')),
            contexto: oa.getString('context'),
            hoje: oa.getString('planned_date') === hojeDoMapa,
            principal: oa.getBool('is_next_step') && oa.getString('planned_date') === hojeDoMapa,
            rotina: !!serieAtivaDe(app, oa),
            quando: oa.getString('planned_date'),
            hora: oa.getString('planned_time'),
            meu: oa.getString('user_id') === u,
            responsavel: oa.getString('user_id') === u ? null : pessoa(oa.getString('user_id')),
            passado_por:
              oa.getString('delegated_by') && oa.getString('delegated_by') !== u
                ? pessoa(oa.getString('delegated_by'))
                : null,
          }
          var sid = oa.getString('strategy_id')
          var opid = oa.getString('project_id')
          var orid = oa.getString('responsibility_id')
          var owid = oa.getString('wish_id')
          if (sid) (openByStrategy[sid] = openByStrategy[sid] || []).push(item)
          else if (opid) (openLoose[opid] = openLoose[opid] || []).push(item)
          else if (orid) (openByResp[orid] = openByResp[orid] || []).push(item)
          else if (owid) (openByWish[owid] = openByWish[owid] || []).push(item)
          else openFree.push(item)
        }
        var resultsOut = results.map(function (r) {
          var v = resultView(r, app, u)
          v.avancos_feitos = doneBy[r.id] || 0
          v.avancos_total = (doneBy[r.id] || 0) + (countBy[r.id] || 0)
          v.avancos_sem_estrategia = openLoose[r.id] || []
          v.estrategias = strategies
            .filter(function (s) {
              return s.getString('project_id') === r.id
            })
            .map(function (s) {
              return {
                id: s.id,
                titulo: s.getString('title'),
                sinal_de_teste: s.getString('test_signal'),
                avancos: openByStrategy[s.id] || [],
              }
            })
          v.avancos_abertos = countBy[r.id] || 0
          return v
        })
        return {
          proposito: purposeOf(app, u),
          responsabilidades: resps.map(function (r) {
            return {
              id: r.id,
              titulo: r.getString('title'),
              contexto: r.getString('context'),
              escolhida_por: r.getString('chosen_by') || null,
              padrao: r.getString('description'),
              avancos: openByResp[r.id] || [],
            }
          }),
          vontades: wishes.map(function (r) {
            return {
              id: r.id,
              titulo: r.getString('title'),
              contexto: r.getString('context'),
              descricao: r.getString('description'),
              avancos: openByWish[r.id] || [],
            }
          }),
          resultados: resultsOut,
          avancos_livres: openFree,
          avancos_sem_fio: semFio,
          resultados_sem_forma_minima: results
            .filter(function (r) {
              return r.getString('status') === 'ativo' && !r.getString('deadline')
            })
            .map(function (r) {
              return { id: r.id, titulo: r.getString('title') }
            }),
          limite_resultados_ativos: MAX_ACTIVE_RESULTS,
          resultados_em_movimento: resultsOut.filter(function (v) {
            return v.meu && v.status === 'ativo' && v.avancos_abertos > 0
          }).length,
          lacunas: lacunasDaEscada({
            proposito: purposeOf(app, u),
            resultados: resultsOut,
            vontades: wishes,
            responsabilidades: resps,
            comAvancoDireto: { vontade: openByWish, responsabilidade: openByResp },
          }),
        }
      },
    },

    ver_resumo_semana: {
      scope: 'ler',
      write: false,
      title: 'Ver o espelho e o balanço',
      description:
        'Prepara a revisão: avanços concluídos no período agrupados por resultado (o espelho, com o que ficou de cada um), divisão entre construir, sustentar e livres (o balanço), o tempo dito ao concluir somado por Vontade, Responsabilidade e Resultado (tempo), resultados ativos parados, estratégias com seus avanços (para testar a aposta) e Esperas abertas. Padrão: últimos 7 dias.',
      schema: {
        type: 'object',
        properties: {
          dias: {
            type: 'integer',
            minimum: 1,
            maximum: 366,
            description: 'tamanho do período em dias (padrão 7)',
          },
        },
      },
      run: function (ctx, input) {
        var app = ctx.app
        var u = ctx.userId
        var dias = Math.max(1, Math.min(366, parseInt(input.dias, 10) || 7))
        var since = new DateTime().addDate(0, 0, -dias).string()
        var purpose = purposeOf(app, u)
        var done = app.findRecordsByFilter(
          'actions',
          "user_id = {:u} && status = 'feita' && completed_at >= {:s}",
          '-completed_at',
          0,
          0,
          { u: u, s: since },
        )
        var cache = {}
        var balanco = { vontade: 0, responsabilidade: 0, livre: 0 }
        var porResultado = {}
        var porEstrategia = {}
        // O tempo dito ao concluir ("levou quanto?"), somado pela lógica do método.
        var tempo = {
          total_minutos: 0,
          construir: 0,
          sustentar: 0,
          livres: 0,
          sem_tempo: 0,
          por_vontade: {},
          por_responsabilidade: {},
          por_resultado: {},
        }
        var somaTempo = function (mapa, item, min) {
          if (!item) return
          if (!mapa[item.id]) mapa[item.id] = { id: item.id, titulo: item.titulo, minutos: 0 }
          mapa[item.id].minutos += min
        }
        for (var i = 0; i < done.length; i++) {
          var f = fioOf(app, done[i], purpose, cache)
          balanco[f.apoio]++
          if (f.resultado) {
            var k = f.resultado.id
            if (!porResultado[k]) porResultado[k] = { resultado: f.resultado, concluidos: [] }
            porResultado[k].concluidos.push({
              id: done[i].id,
              titulo: done[i].getString('title'),
              tipo: kindOf(done[i]),
              o_que_ficou: done[i].getString('trail') || '',
              levou_minutos: done[i].getInt('spent_minutes') || 0,
            })
          }
          if (f.estrategia)
            porEstrategia[f.estrategia.id] = (porEstrategia[f.estrategia.id] || 0) + 1
          var min = done[i].getInt('spent_minutes') || 0
          if (!min) {
            tempo.sem_tempo++
            continue
          }
          tempo.total_minutos += min
          tempo[f.apoio === 'vontade' ? 'construir' : f.apoio === 'responsabilidade' ? 'sustentar' : 'livres'] += min
          somaTempo(tempo.por_resultado, f.resultado, min)
          somaTempo(tempo.por_vontade, f.vontade, min)
          somaTempo(tempo.por_responsabilidade, f.responsabilidade, min)
        }
        var emLista = function (mapa) {
          return Object.keys(mapa)
            .map(function (k) {
              return mapa[k]
            })
            .sort(function (a, b) {
              return b.minutos - a.minutos
            })
        }
        tempo.por_resultado = emLista(tempo.por_resultado)
        tempo.por_vontade = emLista(tempo.por_vontade)
        tempo.por_responsabilidade = emLista(tempo.por_responsabilidade)
        var actives = app.findRecordsByFilter(
          'projects',
          "user_id = {:u} && status = 'ativo'",
          'deadline',
          0,
          0,
          { u: u },
        )
        actives = actives.concat(resultadosDeOutros(app, u, "status = 'ativo'")).sort(PORPRAZO)
        var parados = actives
          .filter(function (r) {
            return !porResultado[r.id]
          })
          .map(function (r) {
            return resultView(r, app, u)
          })
        var strategies = estrategiasDe(app, u, actives, "status = 'ativa'")
        // O que passei para outra pessoa e ainda está aberto: é uma espera minha.
        var passados = []
        try {
          passados = app.findRecordsByFilter(
            'actions',
            "delegated_by = {:u} && user_id != {:u} && status != 'feita' && status != 'cancelada'",
            'delegated_at',
            0,
            0,
            { u: u },
          )
        } catch (_) {}
        var esperas = app.findRecordsByFilter(
          'actions',
          "user_id = {:u} && status = 'aguardando'",
          'created',
          0,
          0,
          { u: u },
        )
        var total = done.length || 1
        // Um retrato de cada resultado ativo, para a revisão olhar um por vez:
        // quanto já andou, o que andou no período e há quanto tempo está parado.
        var hoje = new Date()
        var ativos = actives.map(function (r) {
          var acts = app.findRecordsByFilter(
            'actions',
            "project_id = {:p} && status != 'cancelada'",
            '',
            0,
            0,
            { p: r.id },
          )
          var feitos = 0
          var ultimo = ''
          for (var j = 0; j < acts.length; j++) {
            if (acts[j].getString('status') !== 'feita') continue
            feitos++
            var c = String(acts[j].get('completed_at') || '')
            if (c > ultimo) ultimo = c
          }
          var v = resultView(r, app, u)
          v.avancos_total = acts.length
          v.avancos_feitos = feitos
          v.feitos_no_periodo = porResultado[r.id] ? porResultado[r.id].concluidos.length : 0
          v.dias_parado = ultimo
            ? Math.max(0, Math.floor((hoje.getTime() - new Date(ultimo.replace(' ', 'T')).getTime()) / 86400000))
            : null
          v.estrategias = strategies
            .filter(function (s) {
              return s.getString('project_id') === r.id
            })
            .map(function (s) {
              return { id: s.id, titulo: s.getString('title') }
            })
          return v
        })
        return {
          periodo_dias: dias,
          proposito: purpose,
          resultados_ativos: ativos,
          concluidos: done.length,
          tempo: tempo,
          espelho: Object.keys(porResultado).map(function (k) {
            return porResultado[k]
          }),
          resultados_parados: parados,
          balanco: {
            vontades: balanco.vontade,
            responsabilidades: balanco.responsabilidade,
            // nomes antigos, mantidos para quem ainda os lê: construir = vontades
            construir: balanco.vontade,
            sustentar: balanco.responsabilidade,
            livres: balanco.livre,
            percentual_livres: Math.round((balanco.livre * 100) / total),
          },
          estrategias: strategies.map(function (s) {
            return {
              id: s.id,
              titulo: s.getString('title'),
              resultado_id: s.getString('project_id'),
              sinal_de_teste: s.getString('test_signal'),
              avancos_concluidos: porEstrategia[s.id] || 0,
              pergunta: 'Os avanços deste período me aproximaram do resultado?',
            }
          }),
          esperas_abertas: esperas.map(function (a) {
            return {
              id: a.id,
              titulo: a.getString('title'),
              aguardando: a.getString('waiting_for'),
              desde: a.getString('waiting_since') || String(a.get('created')).slice(0, 10),
              cobrar_em: a.getString('follow_up_on'),
              para_cobrar: ai.esperaParaCobrar(a.getString('follow_up_on'), todayFor(app, u)),
              pergunta: a.getString('follow_up_on') ? 'Já é hora de cobrar?' : 'Preciso cobrar alguém? Quando?',
            }
          }),
          passados_adiante: passados.map(function (a) {
            var pr = safeFind(app, 'projects', a.getString('project_id'))
            return {
              id: a.id,
              titulo: a.getString('title'),
              com: pessoaView(app, a.getString('user_id')),
              resultado: pr ? { id: pr.id, titulo: pr.getString('title') } : null,
              desde: String(a.get('delegated_at') || a.get('created')).slice(0, 10),
              pergunta: 'Preciso conversar com essa pessoa?',
            }
          }),
          capturas_pendentes: app.findRecordsByFilter(
            'captures',
            "user_id = {:u} && status = 'pendente'",
            '',
            0,
            0,
            { u: u },
          ).length,
        }
      },
    },

    ver_execucao: {
      scope: 'ler',
      write: false,
      title: 'Ver a execução',
      description:
        'O Painel de execução em números: o que foi entregue no período (avanços concluídos, Resultados alcançados e quem executou), quanto saiu no combinado (antes, no dia ou depois da primeira data combinada), quanto tinha porquê (construir, sustentar, livres), o tempo dito ao concluir, cada Resultado ativo na linha do tempo (avanços feitos por dia, abertos com data, prazo e ritmo), o que pede atenção (prazo chegando sem início, o que passou da data, o que ficou esquecido e há quantos dias) e cada Responsabilidade nas últimas 12 semanas. Use quando a pessoa perguntar como está indo, o que entregou ou o que está ficando para trás. Padrão: últimos 30 dias.',
      schema: {
        type: 'object',
        properties: {
          dias: {
            type: 'integer',
            minimum: 1,
            maximum: 366,
            description: 'tamanho do período em dias (padrão 30)',
          },
        },
      },
      run: function (ctx, input) {
        var app = ctx.app
        var u = ctx.userId
        var dias = Math.max(1, Math.min(366, parseInt(input.dias, 10) || 30))
        var hoje = todayFor(app, u)
        var tz = fusoDe(app, u)
        var janela = Math.max(dias, ex.SEMANAS_DA_FAIXA * 7)
        var since = new DateTime().addDate(0, 0, -(janela + 1)).string()
        var purpose = purposeOf(app, u)
        var cache = {}

        var quem = quemExecutou(app, u, since)

        var done = app.findRecordsByFilter(
          'actions',
          "user_id = {:u} && status = 'feita' && completed_at >= {:s}",
          'completed_at',
          0,
          0,
          { u: u, s: since },
        )
        var entregue = { avancos: 0, em_resultado: 0, por_quem: { pessoa: 0, juntos: 0, agente: 0, sem_registro: 0 } }
        var combinado = { com_data: 0, antes: 0, no_dia: 0, depois: 0, sem_data: 0, remarcados: 0 }
        var porque = { construir: 0, sustentar: 0, livres: 0 }
        var tempo = { total_minutos: 0, construir: 0, sustentar: 0, livres: 0, sem_tempo: 0 }
        var areas = {}
        var faixa = {}
        var ultimoDaResp = {}
        for (var i = 0; i < done.length; i++) {
          var a = done[i]
          var dia = diaLocalDe(a.get('completed_at'), tz)
          if (!dia) continue
          var f = fioOf(app, a, purpose, cache)
          if (f.responsabilidade) {
            var rid = f.responsabilidade.id
            var sem = ex.semanaDaFaixa(dia, hoje)
            if (sem >= 0) {
              if (!faixa[rid]) faixa[rid] = []
              faixa[rid][sem] = (faixa[rid][sem] || 0) + 1
            }
            if (!ultimoDaResp[rid] || dia > ultimoDaResp[rid]) ultimoDaResp[rid] = dia
          }
          var atras = ex.diasEntre(dia, hoje)
          if (atras < 0 || atras >= dias) continue
          entregue.avancos++
          if (f.resultado) entregue.em_resultado++
          var q = quem[a.id]
          entregue.por_quem[q === 'pessoa' || q === 'juntos' || q === 'agente' ? q : 'sem_registro']++
          var primeira = a.getString('first_planned_date') || a.getString('planned_date')
          var p = ex.pontualidade(dia, primeira)
          combinado[p]++
          if (p !== 'sem_data') combinado.com_data++
          if (primeira && a.getString('planned_date') && a.getString('planned_date') !== primeira)
            combinado.remarcados++
          var onde = f.apoio === 'vontade' ? 'construir' : f.apoio === 'responsabilidade' ? 'sustentar' : 'livres'
          porque[onde]++
          // A área é o degrau de cima do fio: a Vontade ou a Responsabilidade.
          var dona = f.apoio === 'vontade' ? f.vontade : f.apoio === 'responsabilidade' ? f.responsabilidade : null
          var ak = dona ? f.apoio + ':' + dona.id : 'livre:'
          if (!areas[ak])
            areas[ak] = {
              tipo: dona ? f.apoio : 'livre',
              id: dona ? dona.id : '',
              titulo: dona ? dona.titulo : 'Avanços livres',
              minutos: 0,
              avancos: 0,
              sem_tempo: 0,
            }
          areas[ak].avancos++
          var min = a.getInt('spent_minutes') || 0
          if (min) {
            tempo.total_minutos += min
            tempo[onde] += min
            areas[ak].minutos += min
          } else {
            tempo.sem_tempo++
            areas[ak].sem_tempo++
          }
        }
        tempo.por_area = Object.keys(areas)
          .map(function (k) {
            return areas[k]
          })
          .sort(function (x, y) {
            return y.minutos - x.minutos || y.avancos - x.avancos
          })
        combinado.percentual = ex.porCento(combinado.antes + combinado.no_dia, combinado.com_data)
        porque.percentual = ex.porCento(porque.construir + porque.sustentar, entregue.avancos)

        // Resultados alcançados no período, com a folga contra o prazo.
        var inicioDoPeriodo = new DateTime().addDate(0, 0, -(dias + 1)).string()
        var alcancados = []
        var concl = app.findRecordsByFilter(
          'projects',
          "user_id = {:u} && status = 'concluido' && achieved_at >= {:s}",
          '-achieved_at',
          0,
          0,
          { u: u, s: inicioDoPeriodo },
        )
        for (var c = 0; c < concl.length; c++) {
          var quandoFoi = diaLocalDe(concl[c].get('achieved_at'), tz)
          if (!quandoFoi || ex.diasEntre(quandoFoi, hoje) >= dias) continue
          var prazoC = concl[c].getString('deadline')
          alcancados.push({
            id: concl[c].id,
            numero: concl[c].getInt('sequence_number') || null,
            titulo: concl[c].getString('title'),
            prazo: prazoC,
            alcancado_em: quandoFoi,
            // positivo = dias antes do prazo; negativo = dias depois
            folga_dias: prazoC ? ex.diasEntre(quandoFoi, prazoC) : null,
            pontualidade: ex.pontualidade(quandoFoi, prazoC),
          })
        }

        // Cada Resultado ativo na linha do tempo.
        var actives = app
          .findRecordsByFilter('projects', "user_id = {:u} && status = 'ativo'", 'deadline', 0, 0, { u: u })
          .concat(resultadosDeOutros(app, u, "status = 'ativo'"))
          .sort(PORPRAZO)
        var semInicio = []
        var foraDoPrazo = []
        var estaSemana = ex.segundaDe(hoje)
        var ditas = distanciasDe(app, u, estaSemana)
        var resultados = actives.map(function (r) {
          var acts = todos(app, 'actions', "project_id = {:p} && status != 'cancelada'", { p: r.id })
          var feitos = []
          var comData = []
          var abertos = 0
          var ultimo = ''
          for (var j = 0; j < acts.length; j++) {
            if (acts[j].getString('status') === 'feita') {
              var d = diaLocalDe(acts[j].get('completed_at'), tz)
              if (!d) continue
              feitos.push({ dia: d, por: quem[acts[j].id] || '' })
              if (d > ultimo) ultimo = d
            } else {
              abertos++
              var qd = acts[j].getString('planned_date')
              if (qd) comData.push({ dia: qd, vencido: qd < hoje })
            }
          }
          feitos.sort(function (x, y) {
            return x.dia < y.dia ? -1 : x.dia > y.dia ? 1 : 0
          })
          var prazo = r.getString('deadline')
          var parado = ultimo ? Math.max(0, ex.diasEntre(ultimo, hoje)) : null
          var v = {
            id: r.id,
            numero: r.getInt('sequence_number') || null,
            titulo: r.getString('title'),
            compartilhado: compartilhado(r),
            inicio: diaLocalDe(r.get('created'), tz),
            prazo: prazo,
            dias_para_o_prazo: prazo ? ex.diasEntre(hoje, prazo) : null,
            avancos_feitos: feitos.length,
            avancos_abertos: abertos,
            feitos: feitos,
            abertos_com_data: comData,
            dias_parado: parado,
            distancia: distanciaView(ditas[r.id], estaSemana),
            estado: ex.estadoDoResultado({
              prazo: prazo,
              hoje: hoje,
              feitos: feitos.length,
              abertos: abertos,
              diasParado: parado,
            }),
          }
          var resumo = { id: v.id, numero: v.numero, titulo: v.titulo, prazo: prazo, dias: v.dias_para_o_prazo }
          if (v.estado === 'passou_do_prazo') foraDoPrazo.push(resumo)
          else if (feitos.length === 0 && prazo && v.dias_para_o_prazo <= ex.DIAS_DE_PRAZO_PERTO) {
            resumo.sem_avanco_definido = abertos === 0
            semInicio.push(resumo)
          }
          return v
        })

        // O que passou da data e o que ficou esquecido.
        var abertosMeus = todos(app, 'actions', "user_id = {:u} && status = 'pronta'", { u: u })
        var passaram = []
        var grupos = {}
        for (var k = 0; k < abertosMeus.length; k++) {
          var ab = abertosMeus[k]
          var qdo = ab.getString('planned_date')
          if (qdo) {
            if (qdo < hoje)
              passaram.push({ id: ab.id, titulo: ab.getString('title'), quando: qdo, dias: ex.diasEntre(qdo, hoje) })
            continue
          }
          var idade = ex.diasEntre(diaLocalDe(ab.get('created'), tz) || hoje, hoje)
          if (idade <= ex.DIAS_ESQUECIDO) continue
          var fa = fioOf(app, ab, purpose, cache)
          var casa = fa.resultado
            ? { tipo: 'resultado', id: fa.resultado.id, titulo: fa.resultado.titulo }
            : fa.responsabilidade
              ? { tipo: 'responsabilidade', id: fa.responsabilidade.id, titulo: fa.responsabilidade.titulo }
              : fa.vontade
                ? { tipo: 'vontade', id: fa.vontade.id, titulo: fa.vontade.titulo }
                : { tipo: 'livre', id: '', titulo: 'Avanços livres' }
          var gk = casa.tipo + ':' + casa.id
          if (!grupos[gk]) grupos[gk] = { onde: casa, quantidade: 0, mais_velho_dias: 0 }
          grupos[gk].quantidade++
          if (idade > grupos[gk].mais_velho_dias) grupos[gk].mais_velho_dias = idade
        }
        passaram.sort(function (x, y) {
          return y.dias - x.dias
        })
        var esperas = todos(
          app,
          'actions',
          "user_id = {:u} && status = 'aguardando' && follow_up_on != '' && follow_up_on < {:d}",
          { u: u, d: hoje },
        ).map(function (w) {
          return {
            id: w.id,
            titulo: w.getString('title'),
            aguardando: w.getString('waiting_for'),
            cobrar_em: w.getString('follow_up_on'),
            dias: ex.diasEntre(w.getString('follow_up_on'), hoje),
          }
        })
        var caps = todos(app, 'captures', "user_id = {:u} && status = 'pendente'", { u: u })
        var capMaisVelha = 0
        for (var cp = 0; cp < caps.length; cp++) {
          var ic = ex.diasEntre(diaLocalDe(caps[cp].get('created'), tz) || hoje, hoje)
          if (ic > capMaisVelha) capMaisVelha = ic
        }
        var vontadesSoltas = todos(app, 'wishes', "user_id = {:u} && status = 'ativa'", { u: u })
          .filter(function (w) {
            var temResultado =
              todos(
                app,
                'projects',
                "user_id = {:u} && wish_id = {:w} && status != 'abandonado' && status != 'arquivado'",
                { u: u, w: w.id },
              ).length > 0
            if (temResultado) return false
            return todos(app, 'actions', "user_id = {:u} && wish_id = {:w} && status != 'cancelada'", { u: u, w: w.id }).length === 0
          })
          .map(function (w) {
            return { id: w.id, titulo: w.getString('title') }
          })

        // Cada Responsabilidade nas últimas semanas.
        var responsabilidades = todos(app, 'responsibilities', "user_id = {:u} && status = 'ativa'", { u: u })
          .map(function (r) {
            var semanas = []
            for (var s = 0; s < ex.SEMANAS_DA_FAIXA; s++) semanas.push((faixa[r.id] && faixa[r.id][s]) || 0)
            var ult = ultimoDaResp[r.id] ? ex.diasEntre(ultimoDaResp[r.id], hoje) : null
            return {
              id: r.id,
              titulo: r.getString('title'),
              semanas: semanas,
              dias_desde_o_ultimo: ult,
              estado: ex.estadoDaResponsabilidade(ult),
            }
          })
          .sort(function (x, y) {
            var ox = x.dias_desde_o_ultimo === null ? 9999 : x.dias_desde_o_ultimo
            var oy = y.dias_desde_o_ultimo === null ? 9999 : y.dias_desde_o_ultimo
            return ox - oy
          })
        var emDia = responsabilidades.filter(function (r) {
          return r.estado === 'em_dia'
        }).length

        // A leitura: o que os números dizem, em frases. Regras fixas, sem IA.
        var leitura = []
        if (entregue.avancos === 0) leitura.push('Nenhum avanço concluído neste período.')
        else if (entregue.em_resultado * 4 <= entregue.avancos && actives.length > 0)
          leitura.push(
            (entregue.em_resultado === 0 ? 'Nenhum' : 'Só ' + entregue.em_resultado) +
              ' dos ' +
              entregue.avancos +
              ' avanços concluídos ' +
              (entregue.em_resultado === 1 ? 'empurrou' : 'empurraram') +
              ' um Resultado ativo.',
          )
        if (semInicio.length > 0)
          leitura.push(
            semInicio.length === 1
              ? 'Um Resultado com prazo perto ainda não tem nenhum avanço feito.'
              : semInicio.length + ' Resultados com prazo perto ainda não têm nenhum avanço feito.',
          )
        if (combinado.com_data >= 5 && combinado.percentual < 60)
          leitura.push('Menos de 6 em cada 10 avanços com data saíram no combinado.')

        var esquecidos = Object.keys(grupos)
          .map(function (g) {
            return grupos[g]
          })
          .sort(function (x, y) {
            return y.quantidade - x.quantidade
          })
        var principal = ex.pontoDeAtencao({
          passou_do_prazo: foraDoPrazo,
          prazo_sem_inicio: semInicio,
          cobrancas_vencidas: esperas,
          passou_da_data: { total: passaram.length, avancos: passaram },
          esquecidos: esquecidos,
        })

        return {
          periodo_dias: dias,
          hoje: hoje,
          entregue: {
            avancos: entregue.avancos,
            em_resultado: entregue.em_resultado,
            por_quem: entregue.por_quem,
            resultados_alcancados: alcancados,
            resultados_ativos: actives.length,
          },
          no_combinado: combinado,
          com_porque: porque,
          tempo: tempo,
          leitura: leitura,
          resultados: resultados,
          atencao: {
            principal: principal,
            prazo_sem_inicio: semInicio,
            passou_do_prazo: foraDoPrazo,
            passou_da_data: { total: passaram.length, avancos: passaram.slice(0, 20) },
            cobrancas_vencidas: esperas,
            esquecidos: esquecidos,
            capturas: { quantidade: caps.length, mais_velha_dias: capMaisVelha },
            vontades_sem_resultado: vontadesSoltas,
          },
          responsabilidades: responsabilidades,
          responsabilidades_em_dia: emDia,
        }
      },
    },

    ver_extrato: {
      scope: 'ler',
      write: false,
      title: 'Ver o Extrato de execução',
      description:
        'O Extrato de um mês, trimestre ou ano civil, feito para ser mostrado a outra pessoa: Resultados alcançados no período (com o número R, a folga contra o prazo, quantos avanços e minutos custaram e o "como sei"), Resultados ainda em aberto, avanços entregues (quantidade, faixa de números AV, quem executou, quanto saiu no combinado), cada Responsabilidade com as semanas em que foi cuidada, o tempo por construir, sustentar e livres, e o resumo do período se já foi escrito. Tudo é contado pelo Pegada, nada é digitado. O recorte "trabalho" deixa a vida pessoal de fora.',
      schema: { type: 'object', properties: S_PERIODO_DO_EXTRATO },
      run: function (ctx, input) {
        var app = ctx.app
        var u = ctx.userId
        var lido = lerPeriodoDoExtrato(app, u, input)
        var per = lido.periodo
        var recorte = lido.recorte
        var hoje = todayFor(app, u)
        var tz = fusoDe(app, u)
        var purpose = purposeOf(app, u)
        var cache = {}
        // Um dia de folga de cada lado cobre a diferença entre o fuso da pessoa e o UTC do banco.
        var desde = per.anterior <= per.de ? ex.diasEntre(per.de, hoje) + 2 : 0
        var since = new DateTime().addDate(0, 0, -Math.max(1, desde)).string()
        var quem = quemExecutou(app, u, since)
        var contextoDe = function (a, f) {
          var dono = f.resultado
            ? safeFind(app, 'projects', f.resultado.id)
            : f.responsabilidade
              ? safeFind(app, 'responsibilities', f.responsabilidade.id)
              : f.vontade
                ? safeFind(app, 'wishes', f.vontade.id)
                : null
          return (dono && dono.getString('context')) || a.getString('context') || 'vida'
        }
        var cabe = function (ctxDoItem) {
          return recorte === 'todos' || ctxDoItem === recorte
        }

        var done = app.findRecordsByFilter(
          'actions',
          "user_id = {:u} && status = 'feita' && completed_at >= {:s}",
          'completed_at',
          0,
          0,
          { u: u, s: since },
        )
        var semanas = ex.semanasCorridas(per.de, per.ate, hoje)
        var entregue = { avancos: 0, numero_de: null, numero_ate: null, por_quem: { pessoa: 0, juntos: 0, agente: 0, sem_registro: 0 } }
        var combinado = { com_data: 0, antes: 0, no_dia: 0, depois: 0, sem_data: 0, remarcados: 0 }
        var porque = { construir: 0, sustentar: 0, livres: 0 }
        var tempo = { total_minutos: 0, construir: 0, sustentar: 0, livres: 0, sem_tempo: 0 }
        var porResultado = {}
        var porResp = {}
        for (var i = 0; i < done.length; i++) {
          var a = done[i]
          var dia = diaLocalDe(a.get('completed_at'), tz)
          if (!dia || dia < per.de || dia > per.ate) continue
          var f = fioOf(app, a, purpose, cache)
          if (!cabe(contextoDe(a, f))) continue
          entregue.avancos++
          var n = a.getInt('sequence_number') || 0
          if (n) {
            if (entregue.numero_de === null || n < entregue.numero_de) entregue.numero_de = n
            if (entregue.numero_ate === null || n > entregue.numero_ate) entregue.numero_ate = n
          }
          var q = quem[a.id]
          entregue.por_quem[q === 'pessoa' || q === 'juntos' || q === 'agente' ? q : 'sem_registro']++
          var primeira = a.getString('first_planned_date') || a.getString('planned_date')
          var p = ex.pontualidade(dia, primeira)
          combinado[p]++
          if (p !== 'sem_data') combinado.com_data++
          if (primeira && a.getString('planned_date') && a.getString('planned_date') !== primeira) combinado.remarcados++
          var onde = f.apoio === 'vontade' ? 'construir' : f.apoio === 'responsabilidade' ? 'sustentar' : 'livres'
          porque[onde]++
          var min = a.getInt('spent_minutes') || 0
          if (min) {
            tempo.total_minutos += min
            tempo[onde] += min
          } else tempo.sem_tempo++
          if (f.resultado) {
            var pr = porResultado[f.resultado.id] || (porResultado[f.resultado.id] = { avancos: 0, minutos: 0 })
            pr.avancos++
            pr.minutos += min
          }
          if (f.responsabilidade) {
            var rr =
              porResp[f.responsabilidade.id] || (porResp[f.responsabilidade.id] = { avancos: 0, minutos: 0, semanas: {} })
            rr.avancos++
            rr.minutos += min
            rr.semanas[Math.floor(ex.diasEntre(per.de, dia) / 7)] = true
          }
        }
        combinado.percentual = ex.porCento(combinado.antes + combinado.no_dia, combinado.com_data)
        porque.percentual = ex.porCento(porque.construir + porque.sustentar, entregue.avancos)

        // Resultados: os alcançados no período e os que seguem em aberto.
        var alcancados = []
        var emAberto = []
        var comPrazoNoPeriodo = 0
        var meus = todos(app, 'projects', "user_id = {:u} && (status = 'concluido' || status = 'ativo')", { u: u })
        for (var c = 0; c < meus.length; c++) {
          var r = meus[c]
          if (!cabe(r.getString('context') || 'vida')) continue
          var prazo = r.getString('deadline')
          var noPeriodo = !!prazo && prazo >= per.de && prazo <= per.ate
          var base = {
            id: r.id,
            numero: r.getInt('sequence_number') || null,
            titulo: r.getString('title'),
            prazo: prazo,
            como_sei: r.getString('completion_condition'),
            avancos_no_periodo: porResultado[r.id] ? porResultado[r.id].avancos : 0,
            minutos_no_periodo: porResultado[r.id] ? porResultado[r.id].minutos : 0,
          }
          if (r.getString('status') === 'concluido') {
            var quandoFoi = diaLocalDe(r.get('achieved_at'), tz)
            if (!quandoFoi || quandoFoi < per.de || quandoFoi > per.ate) continue
            if (noPeriodo) comPrazoNoPeriodo++
            var feitosNele = todos(app, 'actions', "project_id = {:p} && status = 'feita'", { p: r.id })
            var minutosNele = 0
            for (var k = 0; k < feitosNele.length; k++) minutosNele += feitosNele[k].getInt('spent_minutes') || 0
            base.alcancado_em = quandoFoi
            base.folga_dias = prazo ? ex.diasEntre(quandoFoi, prazo) : null
            base.avancos_ao_todo = feitosNele.length
            base.minutos_ao_todo = minutosNele
            alcancados.push(base)
          } else {
            // Só entra o que já existia no período.
            var nasceu = diaLocalDe(r.get('created'), tz)
            if (nasceu && nasceu > per.ate) continue
            if (noPeriodo) comPrazoNoPeriodo++
            var corte = per.ate < hoje ? per.ate : hoje
            base.venceu_no_periodo = !!prazo && prazo <= corte
            base.dias_para_o_prazo = prazo ? ex.diasEntre(hoje, prazo) : null
            emAberto.push(base)
          }
        }
        alcancados.sort(function (x, y) {
          return x.alcancado_em < y.alcancado_em ? -1 : 1
        })
        emAberto.sort(function (x, y) {
          return (x.prazo || '9999') < (y.prazo || '9999') ? -1 : 1
        })

        var responsabilidades = todos(app, 'responsibilities', "user_id = {:u} && status = 'ativa'", { u: u })
          .filter(function (r) {
            return cabe(r.getString('context') || 'vida')
          })
          .map(function (r) {
            var d = porResp[r.id] || { avancos: 0, minutos: 0, semanas: {} }
            var cuidadas = Object.keys(d.semanas).length
            return {
              id: r.id,
              titulo: r.getString('title'),
              avancos: d.avancos,
              minutos: d.minutos,
              semanas_cuidadas: cuidadas,
              semanas: semanas,
              em_dia: ex.cuidadaNoPeriodo(cuidadas, semanas),
            }
          })
          .sort(function (x, y) {
            return y.semanas_cuidadas - x.semanas_cuidadas
          })

        var guardado = resumoDoExtrato(app, u, per, recorte)
        return {
          pessoa: nomeDe(app, u),
          periodo: per,
          contexto: recorte,
          hoje: hoje,
          em_curso: per.ate >= hoje,
          entregue: entregue,
          no_combinado: combinado,
          com_porque: porque,
          tempo: tempo,
          resultados: {
            alcancados: alcancados,
            em_aberto: emAberto,
            com_prazo_no_periodo: comPrazoNoPeriodo,
          },
          responsabilidades: responsabilidades,
          responsabilidades_em_dia: responsabilidades.filter(function (r) {
            return r.em_dia
          }).length,
          resumo: guardado
            ? {
                texto: guardado.getString('text'),
                autor: guardado.getString('author'),
                agente: guardado.getString('agent_name') || null,
                conferido: guardado.getBool('checked'),
                atualizado_em: String(guardado.get('updated')).slice(0, 10),
              }
            : null,
          endereco: '/extrato?p=' + per.tipo + '&ref=' + per.de + (recorte === 'todos' ? '' : '&c=' + recorte),
        }
      },
    },

    listar_capturas: {
      scope: 'ler',
      write: false,
      title: 'Listar capturas',
      description:
        'Lista as capturas. Por padrão só as pendentes, que ainda precisam ser processadas.',
      schema: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['pendente', 'todas'] },
          limite: { type: 'integer', minimum: 1, maximum: 200 },
        },
      },
      run: function (ctx, input) {
        var all = str(input.status) === 'todas'
        var list = ctx.app.findRecordsByFilter(
          'captures',
          all ? 'user_id = {:u}' : "user_id = {:u} && status = 'pendente'",
          '-created',
          Math.min(200, parseInt(input.limite, 10) || 50),
          0,
          { u: ctx.userId },
        )
        return {
          capturas: list.map(function (c) {
            return {
              id: c.id,
              texto: c.getString('raw_text'),
              status: c.getString('status'),
              criada_em: String(c.get('created')),
            }
          }),
        }
      },
    },

    listar_avancos: {
      scope: 'ler',
      write: false,
      title: 'Listar avanços',
      description:
        'Lista avanços com o seu fio. Filtre por resultado, estratégia, responsabilidade, vontade, tipo, situação, ou use sem_fio=true para achar avanços que ainda não estão ligados a nenhum resultado, responsabilidade ou vontade.',
      schema: {
        type: 'object',
        properties: {
          resultado_id: S_ID,
          estrategia_id: S_ID,
          responsabilidade_id: S_ID,
          vontade_id: S_ID,
          tipo: { type: 'string', enum: KINDS },
          situacao: {
            type: 'string',
            enum: ['abertos', 'esperando', 'feitos', 'todos'],
            description: 'padrão: abertos',
          },
          sem_fio: { type: 'boolean' },
          ligacao_sugerida: { type: 'boolean', description: 'só os avanços cuja ligação um agente deduziu e a pessoa ainda não confirmou' },
          so_meus: { type: 'boolean', description: 'em resultado compartilhado, só os avanços comigo' },
          limite: { type: 'integer', minimum: 1, maximum: 200 },
        },
      },
      run: function (ctx, input) {
        var f = ['user_id = {:u}']
        var p = { u: ctx.userId }
        // Dentro de um resultado (ou de uma estratégia dele) a lista é de todos
        // que participam; fora dele, só os avanços da própria pessoa.
        var pidDoFiltro = str(input.resultado_id)
        if (!pidDoFiltro && str(input.estrategia_id)) {
          var est = safeFind(ctx.app, 'strategies', str(input.estrategia_id))
          pidDoFiltro = est ? est.getString('project_id') : ''
        }
        if (pidDoFiltro) {
          var doFiltro = safeFind(ctx.app, 'projects', pidDoFiltro)
          if (doFiltro && participa(doFiltro, ctx.userId) && input.so_meus !== true) f = ['user_id != {:nenhum}']
          p.nenhum = ''
        }
        var sit = str(input.situacao) || 'abertos'
        if (sit === 'abertos') f.push("status != 'feita' && status != 'cancelada'")
        if (sit === 'esperando') f.push("status = 'aguardando'")
        if (sit === 'feitos') f.push("status = 'feita'")
        if (str(input.resultado_id)) {
          f.push('project_id = {:p}')
          p.p = str(input.resultado_id)
        }
        if (str(input.estrategia_id)) {
          f.push('strategy_id = {:s}')
          p.s = str(input.estrategia_id)
        }
        if (str(input.responsabilidade_id)) {
          f.push('responsibility_id = {:r}')
          p.r = str(input.responsabilidade_id)
        }
        if (str(input.vontade_id)) {
          f.push('wish_id = {:w}')
          p.w = str(input.vontade_id)
        }
        if (str(input.tipo)) {
          f.push(resolveKind(input.tipo, '') === 'compromisso' ? "kind = 'compromisso'" : "kind != 'compromisso'")
        }
        if (input.sem_fio === true) f.push("project_id = '' && responsibility_id = '' && wish_id = ''")
        if (input.ligacao_sugerida === true) f.push('link_suggested = true')
        var list = ctx.app.findRecordsByFilter(
          'actions',
          f.join(' && '),
          '-created',
          Math.min(200, parseInt(input.limite, 10) || 100),
          0,
          p,
        )
        var purpose = purposeOf(ctx.app, ctx.userId)
        var cache = {}
        return {
          avancos: list.map(function (a) {
            var v = actionView(ctx.app, a, purpose, cache, ctx.userId)
            v.meu = a.getString('user_id') === ctx.userId
            v.responsavel = v.meu ? null : pessoaView(ctx.app, a.getString('user_id'))
            return v
          }),
        }
      },
    },

    ver_historico: {
      scope: 'ler',
      write: false,
      title: 'Ver o histórico',
      description:
        'Mostra quem fez o quê, mais recente primeiro: a pessoa, a IA embutida ou cada agente. Cada item pode ser desfeito enquanto ninguém mexeu de novo no mesmo registro. Use "desde" para ver um período; tem_mais=true avisa que o limite cortou a lista. Para ler um período longo, peça em_linhas=true: cada lote e cada gesto repetido em seguida vêm em uma linha só ("Descartou 14 capturas"), com quem fez, o motivo e os eventos dentro. "quem" separa o que a pessoa fez do que os agentes fizeram; "sessao" traz só uma conversa.',
      schema: {
        type: 'object',
        properties: {
          limite: { type: 'integer', minimum: 1, maximum: 500 },
          desde: { type: 'string', description: 'data AAAA-MM-DD: só o que aconteceu a partir desse dia' },
          resultado_id: { type: 'string', description: 'o histórico de um resultado, de todos que participam' },
          em_linhas: { type: 'boolean', description: 'true: junta cada lote e cada gesto repetido em uma linha; a resposta traz "linhas" no lugar de "eventos"' },
          quem: { type: 'string', enum: ['pessoa', 'agentes'], description: 'só o que a pessoa fez, ou só o que os agentes fizeram' },
          agente_id: { type: 'string', description: 'só o que este agente fez' },
          sessao: { type: 'string', description: 'só o que foi feito nesta conversa (o mesmo texto de _sessao)' },
          antes: { type: 'string', description: 'continua de onde a lista anterior parou: o "quando" do último evento recebido' },
        },
      },
      run: function (ctx, input) {
        var desde = str(input.desde)
        if (desde && !isDate(desde)) throw rule('DATA_INVALIDA', 'Use a data no formato AAAA-MM-DD.')
        var quando = desde ? ' && created >= {:d}' : ''
        var corte = desde + ' 00:00:00.000Z'
        if (str(input.resultado_id)) {
          var pr = findResultado(ctx.app, str(input.resultado_id), ctx.userId)
          var limR = Math.min(500, parseInt(input.limite, 10) || 50)
          var evs = ctx.app.findRecordsByFilter(
            'audit_events',
            'project_id = {:p}' + quando,
            '-created',
            limR + 1,
            0,
            { p: pr.id, d: corte },
          )
          var maisR = evs.length > limR
          if (maisR) evs = evs.slice(0, limR)
          var nomes = {}
          return {
            tem_mais: maisR,
            eventos: evs.map(function (ev) {
              var quem = ev.getString('user_id')
              if (!nomes[quem]) nomes[quem] = nomeDe(ctx.app, quem)
              return {
                id: ev.id,
                pessoa: nomes[quem],
                meu: quem === ctx.userId,
                operacao: ev.getString('op'),
                resumo: ev.getString('summary'),
                quando: String(ev.get('created')),
              }
            }),
          }
        }
        var lim = Math.min(500, parseInt(input.limite, 10) || 30)
        var filtro = 'user_id = {:u}' + quando
        var par = { u: ctx.userId, d: corte }
        var quemFez = str(input.quem)
        if (quemFez && quemFez !== 'pessoa' && quemFez !== 'agentes')
          throw rule('QUEM_INVALIDO', 'Em "quem", use pessoa ou agentes.')
        // o que a pessoa fez com a sugestão da IA embutida também é dela
        if (quemFez === 'pessoa') filtro += " && actor_type != 'agente'"
        if (quemFez === 'agentes') filtro += " && actor_type = 'agente'"
        if (str(input.agente_id)) {
          filtro += " && actor_type = 'agente' && agent_id = {:a}"
          par.a = str(input.agente_id)
        }
        if (str(input.sessao)) {
          filtro += ' && sessao = {:s}'
          par.s = str(input.sessao)
        }
        if (str(input.antes)) {
          filtro += ' && created < {:antes}'
          par.antes = str(input.antes)
        }
        var list = ctx.app.findRecordsByFilter('audit_events', filtro, '-created', lim + 1, 0, par)
        var mais = list.length > lim
        if (mais) list = list.slice(0, lim)
        if (!input.em_linhas) return { tem_mais: mais, eventos: list.map(eventView) }

        // O corte não parte um lote ao meio: o que falta dele vem junto.
        var ultimo = list.length ? list[list.length - 1] : null
        if (mais && ultimo && ultimo.getString('batch_id')) {
          var tem = {}
          for (var i = 0; i < list.length; i++) tem[list[i].id] = true
          var resto = ctx.app.findRecordsByFilter(
            'audit_events',
            'user_id = {:u} && batch_id = {:b}',
            '-created',
            0,
            0,
            { u: ctx.userId, b: ultimo.getString('batch_id') },
          )
          for (var j = 0; j < resto.length; j++) if (!tem[resto[j].id]) list.push(resto[j])
        }
        var titulos = {}
        for (var nomeOp in OPS) titulos[nomeOp] = OPS[nomeOp].title
        var agentes = {}
        var linhas = hs.emLinhas(list.map(eventView), titulos)
        for (var k = 0; k < linhas.length; k++) {
          var ag = linhas[k].agente_id
          if (ag && agentes[ag] === undefined) {
            var reg = safeFind(ctx.app, 'agents', ag)
            agentes[ag] = reg ? reg.getString('name') : null
          }
          linhas[k].agente = ag ? agentes[ag] : null
        }
        return {
          tem_mais: mais,
          // para pedir a página seguinte em "antes"
          ate_onde: ultimo ? String(ultimo.get('created')) : null,
          linhas: linhas,
        }
      },
    },

    listar_propostas: {
      scope: 'ler',
      write: false,
      title: 'Listar propostas',
      description: 'Lista as propostas de agentes que aguardam (ou já tiveram) a decisão do dono.',
      schema: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: ['pendente', 'confirmada', 'recusada', 'falhou', 'todas'],
          },
        },
      },
      run: function (ctx, input) {
        var st = str(input.status) || 'pendente'
        var list = ctx.app.findRecordsByFilter(
          'proposals',
          st === 'todas' ? 'user_id = {:u}' : 'user_id = {:u} && status = {:s}',
          '-created',
          100,
          0,
          { u: ctx.userId, s: st },
        )
        return { propostas: list.map(proposalView) }
      },
    },

    // ======================= CAPTURA =======================
    capturar: {
      scope: 'capturar',
      write: true,
      title: 'Capturar',
      description:
        'Guarda qualquer coisa que surgiu, sem classificar. Use para tudo que ainda não tem lugar; o processamento vem depois. Ao trazer itens de outro app, comece o texto com a origem entre colchetes, por exemplo "[Microsoft To Do · Compras] Trocar a lâmpada": a Caixa agrupa por essa origem. Vários de uma vez vão por executar_em_lote.',
      schema: {
        type: 'object',
        required: ['texto'],
        properties: { texto: { type: 'string', minLength: 1, maxLength: 5000 } },
      },
      run: function (ctx, input) {
        var t = str(input.texto)
        if (!t) throw rule('TEXTO_OBRIGATORIO', 'A captura precisa de um texto.')
        var c = ctx.create('captures', { raw_text: t, status: 'pendente' })
        return { resumo: 'Capturou "' + t.slice(0, 80) + '"', captura_id: c.id }
      },
    },

    editar_captura: {
      scope: 'capturar',
      write: true,
      title: 'Editar captura',
      description: 'Corrige o texto de uma captura ainda pendente.',
      schema: {
        type: 'object',
        required: ['captura_id', 'texto'],
        properties: { captura_id: S_ID, texto: { type: 'string', minLength: 1, maxLength: 5000 } },
      },
      run: function (ctx, input) {
        var c = findOwned(ctx.app, 'captures', str(input.captura_id), ctx.userId, 'Captura')
        if (c.getString('status') !== 'pendente')
          throw rule('CAPTURA_JA_PROCESSADA', 'Esta captura já foi processada.')
        if (!str(input.texto)) throw rule('TEXTO_OBRIGATORIO', 'A captura precisa de um texto.')
        ctx.update(c, { raw_text: str(input.texto) })
        return { resumo: 'Editou a captura', captura_id: c.id }
      },
    },

    descartar_captura: {
      scope: 'capturar',
      write: true,
      title: 'Descartar captura',
      description: 'Marca uma captura como descartada (nada é apagado; pode ser desfeito).',
      schema: { type: 'object', required: ['captura_id'], properties: { captura_id: S_ID } },
      run: function (ctx, input) {
        var c = findOwned(ctx.app, 'captures', str(input.captura_id), ctx.userId, 'Captura')
        if (c.getString('status') !== 'pendente')
          throw rule('CAPTURA_JA_PROCESSADA', 'Esta captura já foi processada.')
        ctx.update(c, { status: 'descartada' })
        return { resumo: 'Descartou a captura "' + c.getString('raw_text').slice(0, 60) + '"' }
      },
    },

    processar_captura: {
      scope: 'avancos',
      write: true,
      title: 'Processar captura',
      description:
        "Transforma uma captura pendente em: 'avanco' (com ou sem fio), 'resultado' (ligado a uma vontade, a uma responsabilidade ou livre), 'vontade', 'responsabilidade' ou 'estrategia'. Em 'dados' vão os mesmos campos da operação de criação correspondente (criar_avanco, criar_resultado, criar_responsabilidade, criar_estrategia). Se dados.titulo faltar, o título é a primeira linha da captura, já sem a origem entre colchetes; não repita a origem no título. As outras linhas e a origem vão sozinhas para a nota do destino (no resultado, uma nota anexa). Resultado que não vai receber avanço agora vai direto para Depois com dados.situacao 'futuro', sem prazo. Para agentes, os destinos resultado, responsabilidade e estrategia viram proposta para o dono confirmar.",
      isChoice: function (input) {
        return str(input.destino) !== 'avanco'
      },
      schema: {
        type: 'object',
        required: ['captura_id', 'destino'],
        properties: {
          captura_id: S_ID,
          destino: {
            type: 'string',
            enum: ['avanco', 'resultado', 'vontade', 'responsabilidade', 'estrategia'],
          },
          dados: { type: 'object', description: 'campos da criação do destino' },
        },
      },
      run: function (ctx, input) {
        var c = findOwned(ctx.app, 'captures', str(input.captura_id), ctx.userId, 'Captura')
        if (c.getString('status') !== 'pendente')
          throw rule('CAPTURA_JA_PROCESSADA', 'Esta captura já foi processada.')
        var dados =
          input.dados && typeof input.dados === 'object'
            ? JSON.parse(JSON.stringify(input.dados))
            : {}
        var destino = str(input.destino)
        // Captura limpa: o título fica sem a origem; o resto e a origem vão
        // para a nota, a não ser que quem processa já traga a nota pronta.
        var bruto = c.getString('raw_text')
        var limpa = cp.limparCaptura(bruto, destino === 'avanco' || destino === 'resultado' ? 5000 : 3000)
        if (!str(dados.titulo)) dados.titulo = limpa.titulo || bruto.slice(0, 200)
        var notaDoResultado = ''
        if (limpa.nota) {
          if (destino === 'avanco') {
            if (!str(dados.nota) && !str(dados.descricao)) dados.nota = limpa.nota
          } else if (destino === 'resultado') notaDoResultado = limpa.nota
          else if (!str(dados.descricao)) dados.descricao = limpa.nota
        }
        var map = {
          avanco: ['criar_avanco', 'convertida_acao', 'converted_action_id', 'avanco_id'],
          resultado: [
            'criar_resultado',
            'convertida_projeto',
            'converted_project_id',
            'resultado_id',
          ],
          vontade: ['criar_vontade', 'convertida_vontade', 'converted_wish_id', 'vontade_id'],
          responsabilidade: [
            'criar_responsabilidade',
            'convertida_responsabilidade',
            'converted_responsibility_id',
            'responsabilidade_id',
          ],
          estrategia: [
            'criar_estrategia',
            'convertida_estrategia',
            'converted_strategy_id',
            'estrategia_id',
          ],
        }[destino]
        if (!map)
          throw rule(
            'DESTINO_INVALIDO',
            'destino deve ser avanco, resultado, vontade, responsabilidade ou estrategia.',
          )
        var out = OPS[map[0]].run(ctx, dados)
        if (notaDoResultado)
          ctx.create('references', {
            element_type: 'resultado',
            element_id: out.resultado_id,
            kind: 'nota',
            title: 'Da captura',
            body: notaDoResultado,
            status: 'ativa',
          })
        var patch = { status: map[1] }
        patch[map[2]] = out[map[3]]
        ctx.update(c, patch)
        out.resumo = 'Processou captura → ' + out.resumo
        out.captura_id = c.id
        return out
      },
    },

    // ======================= AVANÇOS =======================
    criar_avanco: {
      scope: 'avancos',
      write: true,
      title: 'Criar avanço',
      description:
        'Cria um avanço. Tipo: acao (padrão) ou compromisso (tem dia e hora marcados com alguém). Ligue-o a um resultado ou, sem resultado, a uma responsabilidade (rotina de sustentação) ou a uma vontade, para que ele carregue o porquê. Sem ligação ele fica livre. Diga em ligacao quem escolheu a ligação: se foi você quem deduziu, ela nasce como sugestão e a pessoa confirma ou troca no app. O avanço tem uma data só: quando (o dia em que a pessoa pretende fazer), com hora opcional. Sem quando ele fica guardado para Depois. Para nascer em Esperando, informe aguardando (de quem ou do quê) e, se souber, cobrar_em.',
      schema: {
        type: 'object',
        required: ['titulo'],
        properties: {
          titulo: { type: 'string', minLength: 1, maxLength: 300 },
          tipo: { type: 'string', enum: KINDS, description: 'padrão: acao' },
          resultado_id: S_ID,
          estrategia_id: S_ID,
          responsabilidade_id: {
            type: 'string',
            description: 'só para avanço sem resultado (rotina de sustentação)',
          },
          vontade_id: {
            type: 'string',
            description: 'só para avanço sem resultado: a Vontade que ele ajuda a construir',
          },
          ligacao: ai.ESQUEMA_LIGACAO,
          contexto: S_CTX,
          nota: { type: 'string', maxLength: 5000, description: 'o que é preciso saber antes de agir' },
          quando: { type: 'string', description: 'o dia de fazer: AAAA-MM-DD' },
          hora: { type: 'string', description: 'HH:mm (só com quando)' },
          aguardando: { type: 'string', description: 'nasce em Esperando: de quem ou do quê' },
          cobrar_em: { type: 'string', description: 'em Esperando: quando cobrar (AAAA-MM-DD)' },
          para_hoje: { type: 'boolean', description: 'o mesmo que quando = hoje' },
          principal: { type: 'boolean', description: 'torna este o avanço principal do dia' },
          responsavel_id: {
            type: 'string',
            description: 'em resultado compartilhado: a pessoa que fica com o avanço (padrão: você)',
          },
        },
      },
      run: function (ctx, input) {
        var title = str(input.titulo)
        if (!title) throw rule('TITULO_OBRIGATORIO', 'O avanço precisa de um título.')
        var kind = resolveKind(input.tipo, '')
        var links = resolveLinks(ctx, input, null)
        var sugerida = ligacaoSugerida(ctx, input, links)
        rodadaCheia(ctx, links.project_id, input, 1)
        var paraOutro = str(input.responsavel_id) && str(input.responsavel_id) !== ctx.userId ? str(input.responsavel_id) : ''
        if (paraOutro) {
          if (ctx.actor && ctx.actor.type === 'agente')
            throw new ForbiddenError('Crie o avanço e depois use passar_avanco, que pede a confirmação da pessoa.')
          var doAvanco = links.project_id ? safeFind(ctx.app, 'projects', links.project_id) : null
          if (!doAvanco || !participa(doAvanco, paraOutro))
            throw rule('PESSOA_DE_FORA', 'Essa pessoa não participa deste resultado.')
          input.principal = false
          input.para_hoje = false
        }
        // Tipo antigo 'espera', ou "aguardando" informado: nasce em Esperando.
        var esperando = str(input.tipo) === 'espera' || !!str(input.aguardando)
        if (esperando && !str(input.aguardando))
          throw rule(
            'ESPERA_SEM_QUEM',
            'Para nascer em Esperando, diga de quem ou do quê você está aguardando (campo aguardando).',
          )
        var q = quandoDe(input)
        var hojeDaPessoa = todayFor(ctx.app, ctx.userId)
        var plannedDate = q.data
        if (!plannedDate && (input.para_hoje === true || input.principal === true)) plannedDate = hojeDaPessoa
        if (input.principal === true && plannedDate !== hojeDaPessoa)
          throw rule('PRINCIPAL_E_DE_HOJE', 'O avanço principal é o de hoje: use quando = hoje, ou deixe quando vazio.')
        if (!esperando && str(input.cobrar_em))
          throw rule('COBRAR_SEM_ESPERA', 'cobrar_em só vale para um avanço em Esperando (informe aguardando).')
        var datas = ai.datasDaEspera(
          { waiting_since: '', follow_up_on: '' },
          esperando,
          has(input, 'cobrar_em') ? str(input.cobrar_em) : undefined,
          hojeDaPessoa,
        )
        if (!datas.ok) throw rule(datas.codigo, datas.mensagem)
        var tz = plannedDate ? fusoDe(ctx.app, ctx.userId) : ''
        if (esperando) input.principal = false
        if (input.principal === true) clearMain(ctx, '')
        var rec = ctx.create('actions', {
          title: title,
          kind: kind,
          context: links.context,
          status: esperando ? 'aguardando' : 'pronta',
          project_id: links.project_id,
          strategy_id: links.strategy_id,
          responsibility_id: links.responsibility_id,
          wish_id: links.wish_id || undefined,
          link_suggested: sugerida || undefined,
          description: str(input.nota) || str(input.descricao) || undefined,
          planned_date: plannedDate || undefined,
          planned_time: plannedDate ? q.hora || undefined : undefined,
          planned_timezone: plannedDate ? tz : undefined,
          waiting_for: str(input.aguardando) || undefined,
          waiting_since: datas.valor.waiting_since || undefined,
          follow_up_on: datas.valor.follow_up_on || undefined,
          is_next_step: input.principal === true,
          user_id: paraOutro || undefined,
          delegated_by: paraOutro ? ctx.userId : undefined,
          delegated_at: paraOutro ? new DateTime().string() : undefined,
        })
        if (paraOutro) {
          var quemCriou = nomeDe(ctx.app, ctx.userId)
          avisar(ctx.app, paraOutro, 'avanco_recebido', quemCriou + ' passou para você o avanço "' + title + '".', {
            ator: quemCriou,
            projeto: links.project_id,
            avanco: rec.id,
          })
        }
        var fio = fioOf(ctx.app, rec, purposeOf(ctx.app, ctx.userId), null, ctx.userId)
        return {
          resumo: 'Criou ' + KIND_LABEL[kind] + ' ' + label(rec) + (paraOutro ? ' para ' + nomeDe(ctx.app, paraOutro) : ''),
          avanco_id: rec.id,
          tipo: kind,
          quando: rec.getString('planned_date') || null,
          fio: fio,
          aviso: fio.sem_fio
            ? 'Avanço livre: ainda sem porquê. Ligue a um resultado quando fizer sentido.'
            : '',
          dica: sugerida ? DICA_LIGACAO_SUGERIDA : undefined,
        }
      },
    },

    editar_avanco: {
      scope: 'avancos',
      write: true,
      title: 'Editar avanço',
      description:
        'Muda título, tipo, nota, quando e hora, "aguardando" e cobrar_em (em Esperando), o que ficou (rastro) ou quanto tempo levou. quando vazio tira a data: o avanço fica guardado para Depois. Para mudar a ligação use ligar_avanco.',
      schema: {
        type: 'object',
        required: ['avanco_id'],
        properties: {
          avanco_id: S_ID,
          titulo: { type: 'string', maxLength: 300 },
          tipo: { type: 'string', enum: KINDS },
          nota: { type: 'string', maxLength: 5000 },
          quando: { type: 'string', description: "AAAA-MM-DD ou '' para tirar a data (Depois)" },
          hora: { type: 'string', description: "HH:mm ou ''" },
          aguardando: { type: 'string' },
          cobrar_em: { type: 'string', description: "em Esperando: AAAA-MM-DD, ou '' para limpar" },
          o_que_ficou: { type: 'string', maxLength: 3000, description: 'o rastro: o que ficou deste avanço' },
          levou_minutos: { type: 'integer', minimum: 0, maximum: 1440, description: 'quanto tempo levou (0 limpa)' },
          concluido_em: {
            type: 'string',
            description: 'só em avanço já feito: corrige o dia real da conclusão, AAAA-MM-DD (hoje ou antes)',
          },
        },
      },
      run: function (ctx, input) {
        var a = findOwned(ctx.app, 'actions', str(input.avanco_id), ctx.userId, 'Avanço')
        var patch = {}
        if (has(input, 'titulo')) {
          if (!str(input.titulo)) throw rule('TITULO_OBRIGATORIO', 'O avanço precisa de um título.')
          patch.title = str(input.titulo)
        }
        if (has(input, 'tipo')) patch.kind = resolveKind(input.tipo, '')
        if (has(input, 'nota')) patch.description = str(input.nota)
        else if (has(input, 'descricao')) patch.description = str(input.descricao)
        if (has(input, 'o_que_ficou')) patch.trail = str(input.o_que_ficou)
        if (has(input, 'levou_minutos')) patch.spent_minutes = minutosDe(input.levou_minutos)
        var q = quandoDe(input)
        if (q.tem) {
          patch.planned_date = q.data
          if (!q.data) {
            patch.planned_time = ''
            patch.planned_timezone = ''
            patch.is_next_step = false
          } else {
            if (!a.getString('planned_timezone')) patch.planned_timezone = fusoDe(ctx.app, ctx.userId)
            // O principal é sempre de hoje: mudar o dia tira o avanço do lugar de principal.
            if (q.data !== todayFor(ctx.app, ctx.userId)) patch.is_next_step = false
          }
        }
        if (q.temHora && (q.tem ? q.data : a.getString('planned_date'))) patch.planned_time = q.hora
        if (has(input, 'aguardando')) patch.waiting_for = str(input.aguardando)
        if (str(input.tipo) === 'espera' && a.getString('status') === 'pronta') {
          if (!(has(patch, 'waiting_for') ? patch.waiting_for : a.getString('waiting_for')))
            throw rule('ESPERA_SEM_QUEM', 'Diga de quem ou do quê você está aguardando (campo aguardando).')
          patch.status = 'aguardando'
        }
        var esperando = (patch.status || a.getString('status')) === 'aguardando'
        if (!esperando && str(input.cobrar_em))
          throw rule('COBRAR_SEM_ESPERA', 'cobrar_em só vale para um avanço em espera.')
        if (esperando || has(input, 'cobrar_em')) {
          var datas = ai.datasDaEspera(
            { waiting_since: a.getString('waiting_since'), follow_up_on: a.getString('follow_up_on') },
            esperando,
            has(input, 'cobrar_em') ? str(input.cobrar_em) : undefined,
            todayFor(ctx.app, ctx.userId),
          )
          if (!datas.ok) throw rule(datas.codigo, datas.mensagem)
          patch.waiting_since = datas.valor.waiting_since
          patch.follow_up_on = datas.valor.follow_up_on
        }
        if (str(input.concluido_em) && a.getString('status') !== 'feita')
          throw rule('AINDA_ABERTO', 'concluido_em só vale para um avanço já feito. Para concluir em um dia passado, use concluir_avanco com concluido_em.')
        ctx.update(a, patch)
        if (str(input.concluido_em)) fixarConclusao(ctx, a, input.concluido_em)
        return { resumo: 'Editou o avanço ' + label(a), avanco_id: a.id }
      },
    },

    ligar_avanco: {
      scope: 'avancos',
      write: true,
      title: 'Ligar avanço (dar o fio)',
      description:
        "Liga um avanço a uma estratégia, a um resultado ou, sem resultado, a uma responsabilidade (rotina de sustentação) ou a uma vontade. Envie '' para desligar. Ligar a uma estratégia já liga ao resultado dela. Diga em ligacao quem escolheu: se foi você quem deduziu, a ligação fica como sugestão até a pessoa confirmar ou trocar.",
      schema: {
        type: 'object',
        required: ['avanco_id'],
        properties: {
          avanco_id: S_ID,
          resultado_id: S_ID,
          estrategia_id: S_ID,
          responsabilidade_id: S_ID,
          vontade_id: { type: 'string', description: 'só para avanço sem resultado: a Vontade que ele ajuda a construir' },
          ligacao: ai.ESQUEMA_LIGACAO,
        },
      },
      run: function (ctx, input) {
        var a = findOwned(ctx.app, 'actions', str(input.avanco_id), ctx.userId, 'Avanço')
        // trocar de resultado sem dizer a estratégia limpa a estratégia antiga
        if (
          has(input, 'resultado_id') &&
          !has(input, 'estrategia_id') &&
          str(input.resultado_id) !== a.getString('project_id')
        )
          input.estrategia_id = ''
        var links = resolveLinks(ctx, input, a)
        // Nas telas, ligar é a pessoa escolhendo: a sugestão acaba. Pelo
        // agente, a ligação que ele deduziu fica como sugestão.
        var sugerida = ligacaoSugerida(ctx, input, links)
        ctx.update(a, {
          delegated_by: links.project_id !== a.getString('project_id') ? '' : undefined,
          project_id: links.project_id,
          strategy_id: links.strategy_id,
          responsibility_id: links.responsibility_id,
          wish_id: links.wish_id,
          context: links.context,
          link_suggested: sugerida,
        })
        var fio = fioOf(ctx.app, a, purposeOf(ctx.app, ctx.userId))
        return {
          resumo: 'Ligou o avanço ' + label(a) + (fio.sem_fio ? ' (agora livre)' : ''),
          avanco_id: a.id,
          fio: fio,
          dica: sugerida ? DICA_LIGACAO_SUGERIDA : undefined,
        }
      },
    },

    confirmar_ligacao: {
      scope: 'avancos',
      write: true,
      title: 'Confirmar a ligação sugerida',
      description:
        'Confirma a ligação (o fio) que um agente deduziu para um avanço: ela deixa de ser sugestão. Use só depois de a pessoa dizer, nesta conversa, que a ligação está certa. Se ela quiser outra, use ligar_avanco com ligacao "pessoa_disse".',
      schema: { type: 'object', required: ['avanco_id'], properties: { avanco_id: S_ID } },
      run: function (ctx, input) {
        var a = findOwned(ctx.app, 'actions', str(input.avanco_id), ctx.userId, 'Avanço')
        ctx.update(a, { link_suggested: false })
        return {
          resumo: 'Confirmou a ligação do avanço ' + label(a),
          avanco_id: a.id,
          fio: fioOf(ctx.app, a, purposeOf(ctx.app, ctx.userId)),
        }
      },
    },

    repetir_avanco: {
      scope: 'avancos',
      write: true,
      title: 'Repetir avanço',
      description:
        "Faz um avanço se repetir, troca o ritmo ou para a repetição. frequencia: 'dia', 'dias_uteis' (segunda a sexta), 'semana', 'mes', 'ano' ou 'nao' (para de repetir). a_cada dá o intervalo (ex.: frequencia 'semana' e a_cada 2 = a cada duas semanas). Em 'semana', dias_semana escolhe os dias (1 = segunda ... 7 = domingo); sem ele, vale o dia da semana da data do avanço. A primeira vez é o próprio avanço: se ele não tem data planejada, fica para hoje. Ao concluir ou cancelar (pular) a vez aberta, a próxima nasce sozinha na data seguinte do ritmo, com o mesmo título, tipo e ligação.",
      schema: {
        type: 'object',
        required: ['avanco_id', 'frequencia'],
        properties: {
          avanco_id: S_ID,
          frequencia: { type: 'string', enum: FREQUENCIAS },
          a_cada: { type: 'integer', minimum: 1, maximum: 99, description: 'intervalo (padrão 1)' },
          dias_semana: {
            type: 'array',
            items: { type: 'integer', minimum: 1, maximum: 7 },
            description: "só com frequencia 'semana': 1 = segunda ... 7 = domingo",
          },
        },
      },
      run: function (ctx, input) {
        var app = ctx.app
        var a = findOwned(app, 'actions', str(input.avanco_id), ctx.userId, 'Avanço')
        var sid = a.getString('recurrence_series_id')
        var serie = sid ? safeFind(app, 'recurrence_series', sid) : null
        if (!serie) {
          var daFonte = app.findRecordsByFilter('recurrence_series', 'source_action_id = {:a}', '', 1, 0, { a: a.id })
          serie = daFonte.length ? daFonte[0] : null
        }
        var modelo = { version: 1, title: a.getString('title').slice(0, 200), context: a.getString('context') }
        if (str(input.frequencia) === 'nao') {
          if (!serie || serie.getString('status') !== 'active')
            return { resumo: 'O avanço ' + label(a) + ' já não se repete', avanco_id: a.id, repete: null }
          serie.set('status', 'stopped')
          serie.set('template', modelo)
          serie.set('lifecycle_version', serie.getInt('lifecycle_version') + 1)
          app.save(serie)
          return { resumo: 'Parou de repetir o avanço ' + label(a), avanco_id: a.id, repete: null }
        }
        var st = a.getString('status')
        if (st === 'feita' || st === 'cancelada')
          throw rule('AVANCO_ENCERRADO', 'Este avanço já foi encerrado. Reabra ou crie outro para repetir.')
        if (a.getString('delegated_by') && a.getString('delegated_by') !== ctx.userId)
          throw rule('AVANCO_PASSADO', 'Este avanço foi passado para você. Quem repete é quem o criou.')
        var fuso = a.getString('planned_timezone')
        if (!fuso) {
          try {
            fuso = app.findRecordById('users', ctx.userId).getString('timezone')
          } catch (_) {}
          fuso = fuso || 'America/Sao_Paulo'
        }
        var inicio = a.getString('planned_date') || todayFor(app, ctx.userId)
        var regra = montarRegra(input, inicio, fuso)
        var calendario = require(__hooks + '/lib/recurrence-calendar.js')
        var valida = calendario.validateRule(regra)
        if (!valida.ok) throw rule('RITMO_INVALIDO', 'Não deu para montar esse ritmo. Confira a frequência e os dias.')
        // A vez aberta fica na primeira data do ritmo (ex.: dias úteis num sábado vai para segunda).
        var primeira = calendario.previewCalendar(regra, inicio, 1)
        var data = primeira && primeira.dates && primeira.dates.length ? String(primeira.dates[0].date) : inicio
        ctx.update(a, { planned_date: data, planned_timezone: fuso })
        if (!serie) {
          serie = new Record(app.findCollectionByNameOrId('recurrence_series'))
          serie.set('user_id', ctx.userId)
          serie.set('source_action_id', a.id)
          serie.set('status', 'draft')
          serie.set('revision', 1)
          serie.set('rule', regra)
          serie.set('template', modelo)
          app.save(serie)
          // Relê: as guardas comparam com o estado gravado, não com o de antes de criar.
          serie = app.findRecordById('recurrence_series', serie.id)
        }
        serie.set('rule', regra)
        serie.set('template', modelo)
        serie.set('status', 'active')
        serie.set('lifecycle_version', serie.getInt('lifecycle_version') + 1)
        app.save(serie)
        if (!a.getString('recurrence_series_id')) {
          // A identidade da vez não entra no desfazer: ela não muda mais.
          a.set('recurrence_series_id', serie.id)
          a.set('recurrence_ordinal', 1)
          a.set('recurrence_revision', 1)
          app.save(a)
        }
        var ritmo = ritmoEmPalavras(regra)
        return {
          resumo: 'O avanço ' + label(a) + ' agora se repete ' + ritmo,
          avanco_id: a.id,
          repete: { serie_id: serie.id, ritmo: ritmo, regra: regra.repeat },
          quando: data,
        }
      },
    },

    concluir_avanco: {
      scope: 'avancos',
      write: true,
      title: 'Concluir avanço',
      description:
        'Marca um avanço como concluído. Dois campos opcionais guardam o caminho: o_que_ficou (o rastro: o que a pessoa aprendeu, decidiu ou quer tentar depois; sobe para o Rastro do Resultado) e levou_minutos (quanto tempo levou; a Revisão soma por Vontade, Responsabilidade e Resultado). Pergunte "o que ficou?" quando o avanço for de aprender, decidir ou testar; não insista. Para registrar depois algo que já foi feito, passe concluido_em com o dia real (AAAA-MM-DD, hoje ou antes); sem ele, vale o dia de hoje.',
      schema: {
        type: 'object',
        required: ['avanco_id'],
        properties: {
          avanco_id: S_ID,
          o_que_ficou: { type: 'string', maxLength: 3000 },
          levou_minutos: { type: 'integer', minimum: 0, maximum: 1440 },
          concluido_em: {
            type: 'string',
            description: 'só para registrar depois o que já foi feito: o dia real da conclusão, AAAA-MM-DD (hoje ou antes)',
          },
        },
      },
      run: function (ctx, input) {
        var a = findOwned(ctx.app, 'actions', str(input.avanco_id), ctx.userId, 'Avanço')
        if (a.getString('status') === 'feita')
          throw rule('JA_CONCLUIDO', 'Este avanço já está concluído.')
        var kind = kindOf(a)
        var trail = str(input.o_que_ficou) || str(input.rastro) || a.getString('trail')
        var feito = { status: 'feita', trail: trail || undefined, is_next_step: false }
        if (has(input, 'levou_minutos')) feito.spent_minutes = minutosDe(input.levou_minutos)
        ctx.update(a, feito)
        var concluidoEm = str(input.concluido_em) ? fixarConclusao(ctx, a, input.concluido_em) : ''
        var projId = a.getString('project_id')
        var passou = a.getString('delegated_by')
        if (passou && passou !== ctx.userId) {
          var quemFez = nomeDe(ctx.app, ctx.userId)
          avisar(ctx.app, passou, 'avanco_concluido', quemFez + ' concluiu o avanço "' + a.getString('title') + '".', {
            ator: quemFez,
            projeto: projId,
            avanco: a.id,
          })
        }
        var proxima = criarProximaVez(ctx, a)
        return {
          resumo:
            'Concluiu ' + KIND_LABEL[kind] + ' ' + label(a) +
            (concluidoEm ? ', feito em ' + dataCurta(concluidoEm) : '') +
            (proxima ? '. A próxima vez ficou para ' + dataCurta(proxima.quando) : ''),
          avanco_id: a.id,
          concluido_em: concluidoEm || undefined,
          proxima: proxima,
          dica: trail ? '' : 'Se ficou algo deste avanço (aprendizado, decisão, ideia), grave com editar_avanco em o_que_ficou.',
          rodada: fimDeRodada(ctx, projId),
        }
      },
    },

    // ======================= MATERIAL DE REFERÊNCIA =======================
    listar_referencias: {
      scope: 'ler',
      write: false,
      title: 'Listar material de referência',
      description:
        'Lista os anexos leves (notas, links, contatos, documentos) de um elemento. O Pegada não tem arquivo geral: o material aparece só onde é usado.',
      schema: {
        type: 'object',
        required: ['elemento_tipo', 'elemento_id'],
        properties: {
          elemento_tipo: { type: 'string', enum: REF_ELEMENTS },
          elemento_id: S_ID,
        },
      },
      run: function (ctx, input) {
        var recs = ctx.app.findRecordsByFilter(
          'references',
          "user_id = {:u} && element_type = {:t} && element_id = {:e} && status = 'ativa'",
          '-created',
          200,
          0,
          { u: ctx.userId, t: str(input.elemento_tipo), e: str(input.elemento_id) },
        )
        return {
          referencias: recs.map(function (r) {
            return {
              id: r.id,
              tipo: r.getString('kind'),
              titulo: r.getString('title'),
              texto: r.getString('body'),
              endereco: r.getString('url'),
              do_avanco_id: r.getString('source_action_id') || null,
              criada_em: r.getString('created'),
            }
          }),
        }
      },
    },
    anexar_referencia: {
      scope: 'avancos',
      write: true,
      title: 'Anexar material de referência',
      description:
        'Prende uma nota, um link, um contato ou um documento (pelo endereço) a uma responsabilidade, um resultado, uma estratégia ou um avanço.',
      schema: {
        type: 'object',
        required: ['elemento_tipo', 'elemento_id', 'tipo'],
        properties: {
          elemento_tipo: { type: 'string', enum: REF_ELEMENTS },
          elemento_id: S_ID,
          tipo: { type: 'string', enum: ['nota', 'link', 'contato', 'documento'] },
          titulo: { type: 'string', maxLength: 300 },
          texto: { type: 'string', maxLength: 5000 },
          endereco: { type: 'string', maxLength: 2000 },
        },
      },
      run: function (ctx, input) {
        var et = str(input.elemento_tipo)
        var col = { responsabilidade: 'responsibilities', resultado: 'projects', estrategia: 'strategies', avanco: 'actions' }[et]
        if (!col) throw rule('ELEMENTO_INVALIDO', 'elemento_tipo deve ser responsabilidade, resultado, estrategia ou avanco.')
        var kind = str(input.tipo)
        if (['nota', 'link', 'contato', 'documento'].indexOf(kind) < 0)
          throw rule('TIPO_INVALIDO', 'tipo deve ser nota, link, contato ou documento.')
        var el
        if (et === 'estrategia') {
          el = ctx.app.findRecordById('strategies', str(input.elemento_id))
          findOwned(ctx.app, 'projects', el.getString('project_id'), ctx.userId, 'Resultado')
        } else el = findOwned(ctx.app, col, str(input.elemento_id), ctx.userId, 'Elemento')
        var url = str(input.endereco)
        if (url && !/^(https?:\/\/|mailto:|tel:)/i.test(url)) url = 'https://' + url
        var title = str(input.titulo)
        var body = str(input.texto)
        if (!title && !body && !url) throw rule('REFERENCIA_VAZIA', 'Escreva a nota ou informe o endereço.')
        var r = ctx.create('references', {
          element_type: et,
          element_id: el.id,
          kind: kind,
          title: title || undefined,
          body: body || undefined,
          url: url || undefined,
          status: 'ativa',
        })
        return { resumo: 'Anexou ' + kind + ' a ' + et, referencia_id: r.id }
      },
    },
    remover_referencia: {
      scope: 'avancos',
      write: true,
      title: 'Remover material de referência',
      description: 'Tira um anexo do elemento. Dá para desfazer.',
      schema: { type: 'object', required: ['referencia_id'], properties: { referencia_id: S_ID } },
      run: function (ctx, input) {
        var r = findOwned(ctx.app, 'references', str(input.referencia_id), ctx.userId, 'Referência')
        ctx.update(r, { status: 'removida' })
        return { resumo: 'Removeu um anexo', referencia_id: r.id }
      },
    },

    reabrir_avanco: {
      scope: 'avancos',
      write: true,
      title: 'Reabrir avanço',
      description: 'Volta um avanço concluído ou cancelado para aberto.',
      schema: { type: 'object', required: ['avanco_id'], properties: { avanco_id: S_ID } },
      run: function (ctx, input) {
        var a = findOwned(ctx.app, 'actions', str(input.avanco_id), ctx.userId, 'Avanço')
        var st = a.getString('status')
        if (st !== 'feita' && st !== 'cancelada')
          throw rule('JA_ABERTO', 'Este avanço já está aberto.')
        ctx.update(a, { status: 'pronta' })
        return { resumo: 'Reabriu o avanço ' + label(a), avanco_id: a.id }
      },
    },

    cancelar_avanco: {
      scope: 'avancos',
      write: true,
      title: 'Cancelar avanço',
      description: 'Cancela um avanço que deixou de fazer sentido (nada é apagado).',
      schema: {
        type: 'object',
        required: ['avanco_id'],
        properties: { avanco_id: S_ID, motivo: { type: 'string', maxLength: 1000 } },
      },
      run: function (ctx, input) {
        var a = findOwned(ctx.app, 'actions', str(input.avanco_id), ctx.userId, 'Avanço')
        if (a.getString('status') === 'cancelada')
          throw rule('JA_CANCELADO', 'Este avanço já está cancelado.')
        ctx.update(a, {
          status: 'cancelada',
          is_next_step: false,
          trail: str(input.motivo) || undefined,
        })
        // Numa rotina, cancelar é pular esta vez: a próxima nasce do mesmo jeito.
        var proxima = criarProximaVez(ctx, a)
        return {
          resumo: proxima
            ? 'Pulou esta vez de ' + label(a) + '. A próxima ficou para ' + dataCurta(proxima.quando)
            : 'Cancelou o avanço ' + label(a),
          avanco_id: a.id,
          proxima: proxima,
        }
      },
    },

    mudar_situacao_avanco: {
      scope: 'avancos',
      write: true,
      title: 'Mudar a situação de um avanço',
      description:
        "Muda a situação de um avanço aberto: 'aberto' ou 'esperando'. Em 'esperando', diga de quem ou do quê (aguardando) e, se souber, quando cobrar (cobrar_em). 'depois' deixa o avanço aberto e sem data. Para concluir use concluir_avanco; para cancelar, cancelar_avanco.",
      schema: {
        type: 'object',
        required: ['avanco_id', 'situacao'],
        properties: {
          avanco_id: S_ID,
          situacao: { type: 'string', enum: ['aberto', 'esperando', 'depois'] },
          aguardando: { type: 'string', maxLength: 1000, description: "em 'esperando': de quem ou do quê" },
          motivo: { type: 'string', maxLength: 1000, description: 'nome antigo de aguardando' },
          cobrar_em: { type: 'string', description: "em 'esperando': quando cobrar (AAAA-MM-DD)" },
        },
      },
      run: function (ctx, input) {
        var a = findOwned(ctx.app, 'actions', str(input.avanco_id), ctx.userId, 'Avanço')
        var pedido = str(input.situacao)
        // Nomes antigos seguem aceitos.
        var to = { aberto: 'pronta', pronta: 'pronta', em_andamento: 'pronta', depois: 'pronta', esperando: 'aguardando', aguardando: 'aguardando', bloqueada: 'aguardando' }[pedido]
        if (!to) throw rule('SITUACAO_INVALIDA', 'situacao deve ser aberto, esperando ou depois.')
        var stAtual = a.getString('status')
        if (stAtual === 'feita' || stAtual === 'cancelada')
          throw rule('AVANCO_FECHADO', 'Este avanço está encerrado. Use reabrir_avanco primeiro.')
        var patch = { status: to }
        if (pedido === 'depois') {
          patch.planned_date = ''
          patch.planned_time = ''
          patch.planned_timezone = ''
          patch.is_next_step = false
        }
        if (to === 'aguardando') {
          var why = str(input.motivo) || str(input.aguardando) || a.getString('waiting_for')
          if (!why)
            throw rule('ESPERA_SEM_QUEM', 'Diga de quem ou do quê você está esperando (aguardando).')
          patch.waiting_for = why
        }
        if (to !== 'aguardando' && str(input.cobrar_em))
          throw rule('COBRAR_SEM_ESPERA', "cobrar_em só vale para a situação 'esperando'.")
        var datas = ai.datasDaEspera(
          { waiting_since: a.getString('waiting_since'), follow_up_on: a.getString('follow_up_on') },
          to === 'aguardando',
          has(input, 'cobrar_em') ? str(input.cobrar_em) : undefined,
          todayFor(ctx.app, ctx.userId),
        )
        if (!datas.ok) throw rule(datas.codigo, datas.mensagem)
        patch.waiting_since = datas.valor.waiting_since
        patch.follow_up_on = datas.valor.follow_up_on
        var cobrar = patch.follow_up_on
        if (to === 'aguardando') {
          // Quem espera não está fazendo: sai do Hoje até o dia de cobrar.
          patch.is_next_step = false
        }
        ctx.update(a, patch)
        var saida = {
          resumo:
            'Avanço ' +
            label(a) +
            ' → ' +
            (pedido === 'depois' ? 'Depois' : to === 'aguardando' ? 'Esperando' : 'aberto') +
            (cobrar ? ', cobrar em ' + cobrar.slice(8, 10) + '/' + cobrar.slice(5, 7) : ''),
          avanco_id: a.id,
        }
        if (to === 'aguardando') {
          saida.cobrar_em = cobrar
          if (!cobrar)
            saida.dica =
              'Sem dia de cobrar, a espera some de vista. Pergunte "cobro quando?" e chame de novo com cobrar_em.'
        }
        return saida
      },
    },

    definir_avanco_principal: {
      scope: 'avancos',
      write: true,
      title: 'Definir o avanço principal',
      description:
        'Escolhe o único avanço principal do dia ("qual avanço mais aproxima um resultado meu hoje?"). O anterior deixa de ser principal. Envie avanco_id vazio para ficar sem principal.',
      schema: {
        type: 'object',
        required: ['avanco_id'],
        properties: {
          avanco_id: { type: 'string', description: "id do avanço, ou '' para nenhum" },
        },
      },
      run: function (ctx, input) {
        var id = str(input.avanco_id)
        clearMain(ctx, id)
        if (!id) return { resumo: 'Ficou sem avanço principal' }
        var a = findOwned(ctx.app, 'actions', id, ctx.userId, 'Avanço')
        var st = a.getString('status')
        if (st === 'feita' || st === 'cancelada')
          throw rule('AVANCO_FECHADO', 'Só um avanço aberto pode ser o principal.')
        if (st === 'aguardando')
          throw rule('AVANCO_ESPERANDO', 'Um avanço em Esperando não pode ser o principal. Mude a situação para aberto primeiro.')
        // O principal é o de hoje: o avanço passa a ter quando = hoje.
        var patchP = { is_next_step: true }
        var hojeP = todayFor(ctx.app, ctx.userId)
        if (a.getString('planned_date') !== hojeP) {
          patchP.planned_date = hojeP
          patchP.planned_time = ''
          if (!a.getString('planned_timezone')) patchP.planned_timezone = fusoDe(ctx.app, ctx.userId)
        }
        ctx.update(a, patchP)
        return {
          resumo: 'Definiu ' + label(a) + ' como avanço principal',
          avanco_id: a.id,
          fio: fioOf(ctx.app, a, purposeOf(ctx.app, ctx.userId)),
        }
      },
    },

    escolher_para_hoje: {
      scope: 'avancos',
      write: true,
      title: 'Escolher para hoje',
      description:
        'Coloca um avanço em hoje (quando = hoje) ou tira (fica sem data, guardado para Depois). Para outro dia use editar_avanco com quando. O método sugere de 3 a 5 por dia, fora os compromissos.',
      schema: {
        type: 'object',
        required: ['avanco_id', 'hoje'],
        properties: { avanco_id: S_ID, hoje: { type: 'boolean' } },
      },
      run: function (ctx, input) {
        var a = findOwned(ctx.app, 'actions', str(input.avanco_id), ctx.userId, 'Avanço')
        var on = input.hoje === true
        var hojeE = todayFor(ctx.app, ctx.userId)
        var patch = {}
        if (on) {
          var stE = a.getString('status')
          if (stE === 'feita' || stE === 'cancelada')
            throw rule('AVANCO_FECHADO', 'Só um avanço aberto entra em hoje.')
          if (a.getString('planned_date') !== hojeE) {
            patch.planned_date = hojeE
            patch.planned_time = ''
            if (!a.getString('planned_timezone')) patch.planned_timezone = fusoDe(ctx.app, ctx.userId)
          }
        } else {
          patch.is_next_step = false
          if (a.getString('planned_date') === hojeE) {
            patch.planned_date = ''
            patch.planned_time = ''
            patch.planned_timezone = ''
          }
        }
        ctx.update(a, patch)
        return {
          resumo: (on ? 'Escolheu para hoje ' : 'Tirou de hoje ') + label(a),
          avanco_id: a.id,
        }
      },
    },

    // ======================= ESCOLHAS DO MÉTODO (agente → proposta) =======================
    definir_proposito: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Definir o propósito',
      description:
        'Grava a frase de propósito ("Eu existo para [verbo] [quem ou o quê], para que [mudança]."). É escolha do dono: agentes só propõem.',
      schema: {
        type: 'object',
        required: ['texto'],
        properties: { texto: { type: 'string', maxLength: 500 } },
      },
      run: function (ctx, input) {
        var t = str(input.texto)
        if (t.length > 500)
          throw rule('PROPOSITO_LONGO', 'O propósito tem no máximo 500 caracteres.')
        var u = ctx.app.findRecordById('users', ctx.userId)
        ctx.update(u, { life_purpose: t })
        return { resumo: t ? 'Definiu o propósito' : 'Limpou o propósito' }
      },
    },

    criar_responsabilidade: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Criar responsabilidade',
      description:
        'Cria uma responsabilidade (algo pelo qual a pessoa responde hoje, não um papel). escolhida_por: "mim" ou "para_mim". Agentes só propõem.',
      schema: {
        type: 'object',
        required: ['titulo', 'contexto'],
        properties: {
          titulo: { type: 'string', maxLength: 200 },
          contexto: S_CTX,
          escolhida_por: { type: 'string', enum: ['mim', 'para_mim'] },
          descricao: { type: 'string', maxLength: 3000 },
        },
      },
      run: function (ctx, input) {
        var c = str(input.contexto)
        if (c !== 'vida' && c !== 'trabalho')
          throw rule('CONTEXTO_OBRIGATORIO', "contexto deve ser 'vida' ou 'trabalho'.")
        var by = str(input.escolhida_por)
        if (by && by !== 'mim' && by !== 'para_mim')
          throw rule('ESCOLHIDA_POR', "escolhida_por deve ser 'mim' ou 'para_mim'.")
        var r = ctx.create('responsibilities', {
          title: str(input.titulo),
          context: c,
          status: 'ativa',
          chosen_by: by || undefined,
          description: str(input.descricao) || undefined,
        })
        return {
          resumo: 'Criou a responsabilidade "' + r.getString('title') + '"',
          responsabilidade_id: r.id,
        }
      },
    },

    editar_responsabilidade: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Editar responsabilidade',
      description:
        'Muda título, descrição ou "escolhida_por" de uma responsabilidade. Agentes só propõem.',
      schema: {
        type: 'object',
        required: ['responsabilidade_id'],
        properties: {
          responsabilidade_id: S_ID,
          titulo: { type: 'string', maxLength: 200 },
          descricao: { type: 'string' },
          contexto: S_CTX,
          escolhida_por: { type: 'string', enum: ['mim', 'para_mim'] },
        },
      },
      run: function (ctx, input) {
        var r = findOwned(
          ctx.app,
          'responsibilities',
          str(input.responsabilidade_id),
          ctx.userId,
          'Responsabilidade',
        )
        var patch = {}
        if (has(input, 'titulo')) patch.title = str(input.titulo)
        if (has(input, 'descricao')) patch.description = str(input.descricao)
        if (has(input, 'escolhida_por')) patch.chosen_by = str(input.escolhida_por)
        if (has(input, 'contexto')) {
          var cx = str(input.contexto)
          if (cx !== 'vida' && cx !== 'trabalho')
            throw rule('CONTEXTO_OBRIGATORIO', "contexto deve ser 'vida' ou 'trabalho'.")
          patch.context = cx
        }
        ctx.update(r, patch)
        return {
          resumo: 'Editou a responsabilidade "' + r.getString('title') + '"',
          responsabilidade_id: r.id,
        }
      },
    },

    arquivar_responsabilidade: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Arquivar responsabilidade',
      description:
        'Arquiva uma responsabilidade que terminou ou foi devolvida (reativar=true para trazer de volta). Agentes só propõem.',
      schema: {
        type: 'object',
        required: ['responsabilidade_id'],
        properties: { responsabilidade_id: S_ID, reativar: { type: 'boolean' } },
      },
      run: function (ctx, input) {
        var r = findOwned(
          ctx.app,
          'responsibilities',
          str(input.responsabilidade_id),
          ctx.userId,
          'Responsabilidade',
        )
        var back = input.reativar === true
        ctx.update(r, { status: back ? 'ativa' : 'arquivada' })
        return {
          resumo:
            (back ? 'Reativou' : 'Arquivou') + ' a responsabilidade "' + r.getString('title') + '"',
          responsabilidade_id: r.id,
        }
      },
    },

    // ======================= VONTADES =======================
    criar_vontade: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Criar vontade',
      description:
        'Cria uma vontade: algo que a pessoa quer construir e que ninguém cobra se ela largar ("se eu largar, alguém me cobra?" não = Vontade; sim = Responsabilidade). Não tem linha de chegada: os resultados nascem dentro dela. Agentes só propõem.',
      schema: {
        type: 'object',
        required: ['titulo', 'contexto'],
        properties: {
          titulo: { type: 'string', maxLength: 200 },
          contexto: S_CTX,
          descricao: { type: 'string', maxLength: 3000 },
        },
      },
      run: function (ctx, input) {
        var c = str(input.contexto)
        if (c !== 'vida' && c !== 'trabalho')
          throw rule('CONTEXTO_OBRIGATORIO', "contexto deve ser 'vida' ou 'trabalho'.")
        if (!str(input.titulo)) throw rule('TITULO_OBRIGATORIO', 'A vontade precisa de um título.')
        var r = ctx.create('wishes', {
          title: str(input.titulo),
          context: c,
          status: 'ativa',
          description: str(input.descricao) || undefined,
        })
        return { resumo: 'Criou a vontade "' + r.getString('title') + '"', vontade_id: r.id }
      },
    },

    editar_vontade: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Editar vontade',
      description: 'Muda título, descrição ou contexto de uma vontade. Agentes só propõem.',
      schema: {
        type: 'object',
        required: ['vontade_id'],
        properties: {
          vontade_id: S_ID,
          titulo: { type: 'string', maxLength: 200 },
          descricao: { type: 'string', maxLength: 3000 },
          contexto: S_CTX,
        },
      },
      run: function (ctx, input) {
        var r = findOwned(ctx.app, 'wishes', str(input.vontade_id), ctx.userId, 'Vontade')
        var patch = {}
        if (has(input, 'titulo')) {
          if (!str(input.titulo)) throw rule('TITULO_OBRIGATORIO', 'A vontade precisa de um título.')
          patch.title = str(input.titulo)
        }
        if (has(input, 'descricao')) patch.description = str(input.descricao)
        if (has(input, 'contexto')) {
          var cx = str(input.contexto)
          if (cx !== 'vida' && cx !== 'trabalho')
            throw rule('CONTEXTO_OBRIGATORIO', "contexto deve ser 'vida' ou 'trabalho'.")
          patch.context = cx
        }
        ctx.update(r, patch)
        return { resumo: 'Editou a vontade "' + r.getString('title') + '"', vontade_id: r.id }
      },
    },

    arquivar_vontade: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Arquivar vontade',
      description:
        'Arquiva uma vontade que perdeu a força (reativar=true para trazer de volta). Os resultados dela continuam ligados. Agentes só propõem.',
      schema: {
        type: 'object',
        required: ['vontade_id'],
        properties: { vontade_id: S_ID, reativar: { type: 'boolean' } },
      },
      run: function (ctx, input) {
        var r = findOwned(ctx.app, 'wishes', str(input.vontade_id), ctx.userId, 'Vontade')
        var back = input.reativar === true
        ctx.update(r, { status: back ? 'ativa' : 'arquivada' })
        return {
          resumo: (back ? 'Reativou' : 'Arquivou') + ' a vontade "' + r.getString('title') + '"',
          vontade_id: r.id,
        }
      },
    },

    criar_resultado: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Criar resultado',
      description:
        'Cria um resultado: um estado alcançado (titulo), um prazo (AAAA-MM-DD) e, de preferência, o "como sei" e a origem (uma Vontade ou uma Responsabilidade). Antes de criar, chame ver_roteiro com momento "resultado". O prazo é o verdadeiro, mesmo que longo. O método sugere até 7 resultados em movimento: acima disso a resposta traz a pergunta a fazer à pessoa. Resultado que não vai receber avanço agora nasce com situacao "futuro" (Depois). O retorno traz "perguntas" quando falta algo da forma.',
      schema: {
        type: 'object',
        required: ['titulo', 'prazo'],
        properties: {
          titulo: { type: 'string', maxLength: 300, description: 'o estado alcançado' },
          prazo: S_DATE,
          como_sei: { type: 'string', maxLength: 2000, description: 'como saberei que alcancei' },
          responsabilidade_id: S_ID,
          vontade_id: { type: 'string', description: 'a Vontade de onde o resultado nasce (ou responsabilidade_id; nunca as duas)' },
          contexto: S_CTX,
          situacao: {
            type: 'string',
            enum: ['ativo', 'futuro', 'rascunho'],
            description:
              'padrão: ativo. futuro = Depois (não ocupa vaga); rascunho = ainda sem forma mínima',
          },
          acima_do_limite: {
            type: 'boolean',
            description: 'só depois de a pessoa dizer que quer manter todos os resultados em movimento',
          },
        },
      },
      run: function (ctx, input) {
        var title = str(input.titulo)
        var deadline = str(input.prazo)
        var sit = str(input.situacao)
        var status = sit === 'futuro' || sit === 'rascunho' ? sit : 'ativo'
        var aviso = ''
        if (status === 'ativo') {
          checkResultShape(title, deadline)
          aviso = checkActiveLimit(ctx, '', input.acima_do_limite === true)
        } else if (!title) checkResultShape(title, deadline)
        if (deadline && !isDate(deadline)) throw rule('DATA_INVALIDA', 'Prazo deve ser AAAA-MM-DD.')
        var respId = str(input.responsabilidade_id)
        var wishId = str(input.vontade_id)
        if (respId && wishId)
          throw rule(
            'ORIGEM_UNICA',
            'Um resultado nasce de uma Vontade ou de uma Responsabilidade, não das duas.',
          )
        var context = str(input.contexto)
        if (respId)
          context = findOwned(
            ctx.app,
            'responsibilities',
            respId,
            ctx.userId,
            'Responsabilidade',
          ).getString('context')
        if (wishId)
          context = findOwned(ctx.app, 'wishes', wishId, ctx.userId, 'Vontade').getString('context')
        if (context !== 'vida' && context !== 'trabalho') context = 'trabalho'
        var data = { title: title }
        var r = ctx.create(
          'projects',
          Object.assign(data, {
            deadline: deadline || undefined,
            completion_condition: str(input.como_sei) || undefined,
            responsibility_id: respId || undefined,
            wish_id: wishId || undefined,
            context: context,
            status: status,
          }),
        )
        return {
          resumo: 'Criou o resultado ' + label(r) + (status !== 'ativo' ? ' (' + status + ')' : ''),
          resultado_id: r.id,
          aviso: aviso,
          perguntas: perguntasDeForma(title, input.como_sei, respId, wishId),
          proximo_passo:
            status === 'ativo'
              ? 'Ofereça montar a primeira rodada de avanços: ver_rodada com este resultado_id.'
              : '',
        }
      },
    },

    editar_resultado: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Editar resultado',
      description:
        'Muda o estado (titulo), o prazo, o "como sei", a próxima parada ou a origem de um resultado.',
      schema: {
        type: 'object',
        required: ['resultado_id'],
        properties: {
          resultado_id: S_ID,
          titulo: { type: 'string' },
          prazo: S_DATE,
          como_sei: { type: 'string' },
          proxima_parada: {
            type: 'string',
            maxLength: 300,
            description: "até onde a rodada em curso leva, em uma linha; '' para limpar",
          },
          contexto: S_CTX,
          responsabilidade_id: { type: 'string', description: "id ou '' para desligar" },
          vontade_id: { type: 'string', description: "id ou '' para desligar" },
        },
      },
      run: function (ctx, input) {
        var r = findOwned(ctx.app, 'projects', str(input.resultado_id), ctx.userId, 'Resultado')
        var patch = {}
        if (has(input, 'titulo')) patch.title = str(input.titulo)
        if (has(input, 'contexto') && !has(input, 'responsabilidade_id') && !has(input, 'vontade_id')) {
          var cx = str(input.contexto)
          if (cx === 'vida' || cx === 'trabalho') patch.context = cx
        }
        if (has(input, 'prazo')) patch.deadline = str(input.prazo)
        if (has(input, 'como_sei')) patch.completion_condition = str(input.como_sei)
        if (has(input, 'proxima_parada')) patch.next_stop = str(input.proxima_parada).slice(0, 300)
        if (has(input, 'responsabilidade_id')) {
          var rid = str(input.responsabilidade_id)
          patch.responsibility_id = rid
          if (rid)
            patch.context = findOwned(
              ctx.app,
              'responsibilities',
              rid,
              ctx.userId,
              'Responsabilidade',
            ).getString('context')
        }
        if (has(input, 'vontade_id')) {
          var wid = str(input.vontade_id)
          patch.wish_id = wid
          if (wid) {
            patch.context = findOwned(ctx.app, 'wishes', wid, ctx.userId, 'Vontade').getString('context')
            // Nasce de uma só origem: ligar a uma Vontade desliga a Responsabilidade.
            if (!has(input, 'responsabilidade_id')) patch.responsibility_id = ''
          }
        }
        if (has(patch, 'responsibility_id') && patch.responsibility_id && !has(input, 'vontade_id'))
          patch.wish_id = ''
        if (patch.responsibility_id && patch.wish_id)
          throw rule(
            'ORIGEM_UNICA',
            'Um resultado nasce de uma Vontade ou de uma Responsabilidade, não das duas.',
          )
        var finalTitle = has(patch, 'title') ? patch.title : r.getString('title')
        var finalDeadline = has(patch, 'deadline') ? patch.deadline : r.getString('deadline')
        var aviso = ''
        if (finalDeadline && !isDate(finalDeadline))
          throw rule('DATA_INVALIDA', 'Prazo deve ser AAAA-MM-DD.')
        if (r.getString('status') === 'ativo') {
          // Mexeu no estado ou no prazo: a forma mínima vale. Resultados antigos
          // sem prazo continuam editáveis, mas recebem o aviso.
          if (has(patch, 'title') || has(patch, 'deadline'))
            checkResultShape(finalTitle, finalDeadline)
          else if (!finalDeadline)
            aviso =
              'Este resultado ativo ainda não tem prazo. Dê um prazo para que dê para responder "alcancei ou não?".'
        }
        ctx.update(r, patch)
        return { resumo: 'Editou o resultado ' + label(r), resultado_id: r.id, aviso: aviso }
      },
    },

    decidir_resultado: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Decidir o destino de um resultado',
      description:
        "Decisão da revisão trimestral: 'alcancado', 'sigo' (ativar), 'abandonar' (escolha legítima, não fracasso), 'futuro' (volta para a lista de futuros) ou 'pausar'. Agentes só propõem.",
      schema: {
        type: 'object',
        required: ['resultado_id', 'decisao'],
        properties: {
          resultado_id: S_ID,
          decisao: {
            type: 'string',
            enum: ['alcancado', 'sigo', 'abandonar', 'futuro', 'pausar', 'arquivar', 'rascunho'],
          },
          nota: { type: 'string' },
          acima_do_limite: {
            type: 'boolean',
            description: 'com "sigo": só depois de a pessoa dizer que quer manter todos em movimento',
          },
        },
      },
      run: function (ctx, input) {
        var r = findOwned(ctx.app, 'projects', str(input.resultado_id), ctx.userId, 'Resultado')
        var to = {
          alcancado: 'concluido',
          sigo: 'ativo',
          abandonar: 'abandonado',
          futuro: 'futuro',
          pausar: 'pausado',
          arquivar: 'arquivado',
          rascunho: 'rascunho',
        }[str(input.decisao)]
        if (!to)
          throw rule(
            'DECISAO_INVALIDA',
            'decisao deve ser alcancado, sigo, abandonar, futuro, pausar, arquivar ou rascunho.',
          )
        var aviso = ''
        if (to === 'ativo' && r.getString('status') !== 'ativo') {
          checkResultShape(r.getString('title'), r.getString('deadline'))
          aviso = checkActiveLimit(ctx, r.id, input.acima_do_limite === true)
        }
        var antes = r.getString('status')
        ctx.update(r, { status: to })
        if (to !== antes && (to === 'concluido' || to === 'abandonado' || to === 'arquivado')) {
          var dono = nomeDe(ctx.app, ctx.userId)
          var ms = membrosDe(r)
          for (var mi = 0; mi < ms.length; mi++)
            avisar(
              ctx.app,
              ms[mi],
              'resultado_encerrado',
              dono + (to === 'concluido' ? ' marcou como alcançado' : ' encerrou') + ' o resultado "' + r.getString('title') + '".',
              { ator: dono, projeto: r.id },
            )
        }
        return { resumo: 'Resultado ' + label(r) + ' → ' + to, resultado_id: r.id, aviso: aviso }
      },
    },

    criar_estrategia: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Criar estratégia (a aposta)',
      description:
        'Cria uma estratégia para um resultado: uma hipótese de caminho, com um sinal de teste opcional ("se em 4 semanas não houver X, a aposta falhou"). Agentes só propõem.',
      schema: {
        type: 'object',
        required: ['resultado_id', 'titulo'],
        properties: {
          resultado_id: S_ID,
          titulo: { type: 'string', maxLength: 200 },
          sinal_de_teste: { type: 'string', maxLength: 1000 },
          descricao: { type: 'string', maxLength: 3000 },
        },
      },
      run: function (ctx, input) {
        var r = findResultado(ctx.app, str(input.resultado_id), ctx.userId, 'Resultado')
        if (!str(input.titulo))
          throw rule('TITULO_OBRIGATORIO', 'A estratégia precisa de um título.')
        var s = ctx.create('strategies', {
          user_id: r.getString('user_id'),
          project_id: r.id,
          title: str(input.titulo),
          status: 'ativa',
          test_signal: str(input.sinal_de_teste) || undefined,
          description: str(input.descricao) || undefined,
        })
        return {
          resumo: 'Criou a estratégia "' + s.getString('title') + '" para ' + label(r),
          estrategia_id: s.id,
        }
      },
    },

    editar_estrategia: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Editar estratégia',
      description:
        'Muda título, descrição ou sinal de teste de uma estratégia. Agentes só propõem.',
      schema: {
        type: 'object',
        required: ['estrategia_id'],
        properties: {
          estrategia_id: S_ID,
          titulo: { type: 'string' },
          sinal_de_teste: { type: 'string' },
          descricao: { type: 'string' },
          versao: { type: 'string', description: 'o "updated" lido; se outra pessoa mudou depois, a edição é recusada' },
        },
      },
      run: function (ctx, input) {
        var s = findEstrategia(ctx.app, str(input.estrategia_id), ctx.userId)
        // Duas pessoas editando a mesma aposta: a segunda é avisada, não atropela.
        if (str(input.versao) && str(input.versao) !== String(s.get('updated')))
          throw conflict('Outra pessoa mudou esta estratégia agora há pouco. Abra de novo para ver como ficou.')
        var patch = {}
        if (has(input, 'titulo')) patch.title = str(input.titulo)
        if (has(input, 'sinal_de_teste')) patch.test_signal = str(input.sinal_de_teste)
        if (has(input, 'descricao')) patch.description = str(input.descricao)
        ctx.update(s, patch)
        return { resumo: 'Editou a estratégia "' + s.getString('title') + '"', estrategia_id: s.id }
      },
    },

    arquivar_estrategia: {
      scope: 'propor',
      write: true,
      choice: true,
      title: 'Trocar de aposta (arquivar estratégia)',
      description:
        'Arquiva uma estratégia que não funcionou. O resultado continua; só o caminho muda. Os avanços ligados mantêm o histórico. Agentes só propõem.',
      schema: {
        type: 'object',
        required: ['estrategia_id'],
        properties: { estrategia_id: S_ID, reativar: { type: 'boolean' } },
      },
      run: function (ctx, input) {
        var s = findEstrategia(ctx.app, str(input.estrategia_id), ctx.userId)
        var back = input.reativar === true
        ctx.update(s, { status: back ? 'ativa' : 'arquivada' })
        return {
          resumo: (back ? 'Reativou' : 'Arquivou') + ' a estratégia "' + s.getString('title') + '"',
          estrategia_id: s.id,
        }
      },
    },
  }

  var S_EXCLUIR = {
    type: 'object',
    required: ['elemento', 'id'],
    properties: {
      elemento: { type: 'string', enum: ['vontade', 'responsabilidade', 'resultado', 'estrategia', 'avanco'] },
      id: S_ID,
    },
  }

  OPS.ver_o_que_sai = {
    scope: 'excluir',
    title: 'Ver o que sai junto ao excluir',
    description:
      'Conta o que está embaixo de um elemento e seria apagado junto com ele: resultados, estratégias, avanços, notas, tempo registrado e anexos. Não muda nada.',
    schema: S_EXCLUIR,
    run: function (ctx, input) {
      var t = abaixoDe(ctx.app, ctx.userId, str(input.elemento), str(input.id))
      return { elemento: str(input.elemento), id: t.raiz.id, titulo: t.raiz.getString('title'), abaixo: t.abaixo }
    },
  }

  // Cópia fiel de uma linha, pronta para voltar ao banco como estava.
  function copiaDaLinha(rec) {
    var fields = rec.collection().fields
    var row = {}
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i]
      var n = f.name
      var t = f.type()
      if (t === 'bool') row[n] = rec.getBool(n)
      else if (t === 'number') row[n] = rec.getFloat(n)
      else row[n] = rec.getString(n)
    }
    return row
  }

  // Quem cada linha precisa encontrar ao voltar. true = não volta sem ele.
  var PAIS = {
    projects: { responsibility_id: ['responsibilities', false], wish_id: ['wishes', false] },
    strategies: { project_id: ['projects', true] },
    actions: {
      project_id: ['projects', false],
      strategy_id: ['strategies', false],
      responsibility_id: ['responsibilities', false],
      wish_id: ['wishes', false],
    },
    progress_logs: { project_id: ['projects', false], action_id: ['actions', false] },
    time_entries: { project_id: ['projects', false], action_id: ['actions', false] },
  }

  function lixoDoDono(app, userId, id) {
    return findOwned(app, 'trash', id, userId, 'Item da Lixeira')
  }

  function lixoView(r) {
    return {
      id: r.id,
      elemento: r.getString('element_type'),
      titulo: r.getString('title'),
      abaixo: jsonField(r, 'counts', {}),
      excluido_em: r.getString('created'),
    }
  }

  OPS.excluir = {
    scope: 'excluir',
    confirm: true,
    write: true,
    title: 'Excluir (vai para a Lixeira)',
    description:
      'Tira do Pegada uma vontade, responsabilidade, resultado, estratégia ou avanço, junto com tudo o que está embaixo, e guarda na Lixeira. De lá dá para restaurar. Feita por agente, fica pendente até a pessoa confirmar.',
    schema: S_EXCLUIR,
    previa: function (ctx, input) {
      var t = abaixoDe(ctx.app, ctx.userId, str(input.elemento), str(input.id))
      var junto = t.abaixo.resultados + t.abaixo.estrategias + t.abaixo.avancos
      return (
        'Excluir ' + t.nome.toLowerCase() + ' "' + t.raiz.getString('title') + '"' +
        (junto ? ', com ' + junto + (junto === 1 ? ' item' : ' itens') + ' abaixo' : '') +
        '. Vai para a Lixeira e pode ser restaurado.'
      )
    },
    run: function (ctx, input) {
      var elemento = str(input.elemento)
      var t = abaixoDe(ctx.app, ctx.userId, elemento, str(input.id))
      var k
      for (k = 0; k < t.avancos.length; k++) {
        var av = t.avancos[k]
        var series = ctx.app.countRecords('recurrence_series', $dbx.hashExp({ source_action_id: av.id }))
        if (av.getString('recurrence_series_id') || series > 0)
          throw rule(
            'AVANCO_DE_SERIE',
            'O avanço ' + label(av) + ' faz parte de uma rotina que se repete. Em vez de excluir, pare a repetição e cancele o avanço.',
          )
      }
      for (k = 0; k < t.tempos.length; k++)
        if (t.tempos[k].getString('status') === 'running')
          throw rule('RELOGIO_LIGADO', 'O relógio está contando tempo aqui. Pare o relógio antes de excluir.')

      // Ordem de volta: primeiro quem está em cima, depois quem depende dele.
      var titulo = t.raiz.getString('title')
      var topo = elemento === 'vontade' || elemento === 'responsabilidade' ? [t.raiz] : []
      var grupos = [topo, t.projetos, t.estrategias, t.avancos, t.notas, t.tempos, t.anexos]
      var linhas = []
      for (var g = 0; g < grupos.length; g++)
        for (k = 0; k < grupos[g].length; k++)
          linhas.push({ c: grupos[g][k].collection().name, row: copiaDaLinha(grupos[g][k]) })
      var lixo = ctx.create('trash', {
        element_type: elemento,
        element_id: t.raiz.id,
        title: titulo,
        counts: t.abaixo,
        payload: linhas,
      })
      // Saída do banco: de baixo para cima.
      for (g = grupos.length - 1; g >= 0; g--)
        for (k = 0; k < grupos[g].length; k++) ctx.remove(grupos[g][k])
      var junto = t.abaixo.resultados + t.abaixo.estrategias + t.abaixo.avancos
      return {
        resumo:
          'Mandou para a Lixeira ' +
          (elemento === 'avanco' ? 'o avanço' : elemento === 'resultado' ? 'o resultado' : 'a ' + t.nome.toLowerCase()) +
          ' "' + titulo + '"' +
          (junto ? ' e ' + junto + (junto === 1 ? ' item' : ' itens') + ' abaixo' : ''),
        lixeira_id: lixo.id,
        abaixo: t.abaixo,
      }
    },
  }

  OPS.ver_lixeira = {
    scope: 'excluir',
    title: 'Ver a Lixeira',
    description: 'Lista o que foi excluído e ainda pode ser restaurado, do mais recente para o mais antigo.',
    schema: { type: 'object', properties: {} },
    run: function (ctx) {
      var rs = ctx.app.findRecordsByFilter('trash', 'user_id = {:u}', '-created', 0, 0, { u: ctx.userId })
      return { itens: rs.map(lixoView) }
    },
  }

  OPS.restaurar = {
    scope: 'excluir',
    write: true,
    title: 'Restaurar da Lixeira',
    description:
      'Devolve ao Pegada um item excluído, com tudo o que foi junto. Se o lugar de onde ele veio não existe mais, ele volta solto.',
    schema: { type: 'object', required: ['lixeira_id'], properties: { lixeira_id: S_ID } },
    run: function (ctx, input) {
      var lixo = lixoDoDono(ctx.app, ctx.userId, str(input.lixeira_id))
      var linhas = jsonField(lixo, 'payload', [])
      var dentro = {}
      var k
      for (k = 0; k < linhas.length; k++) dentro[linhas[k].c + ':' + linhas[k].row.id] = true
      var existe = function (c, id) {
        return !!dentro[c + ':' + id] || !!safeFind(ctx.app, c, id)
      }
      var ativos = ctx.app.countRecords('projects', $dbx.hashExp({ user_id: ctx.userId, status: 'ativo' }))
      var avisos = []
      for (k = 0; k < linhas.length; k++) {
        var c = linhas[k].c
        var row = linhas[k].row
        // Notas e tempo de quem já participou do resultado voltam junto com ele.
        if (row.user_id !== ctx.userId && c !== 'progress_logs' && c !== 'time_entries')
          throw new ForbiddenError('Este item não é seu.')
        if (safeFind(ctx.app, c, row.id)) continue
        var pais = PAIS[c] || {}
        for (var campo in pais) {
          if (!row[campo] || existe(pais[campo][0], row[campo])) continue
          if (pais[campo][1])
            throw rule(
              'SEM_LUGAR_PARA_VOLTAR',
              'O resultado desta estratégia não existe mais. Restaure o resultado primeiro.',
            )
          row[campo] = ''
          if (c === 'projects' || c === 'actions') avisos.push(row.title)
        }
        if (c === 'projects' && row.status === 'ativo') {
          if (ativos >= MAX_ACTIVE_RESULTS) row.status = 'futuro'
          else ativos++
        }
        if (c === 'actions') {
          row.is_next_step = false
        }
        ctx.app.db().insert(c, row).execute()
        ctx.changes.push({ c: c, id: row.id, k: 'restore', before: {}, after: {} })
      }
      var titulo = lixo.getString('title')
      ctx.app.delete(lixo)
      return {
        resumo: 'Restaurou da Lixeira "' + titulo + '"',
        elemento: lixo.getString('element_type'),
        id: lixo.getString('element_id'),
        voltaram_soltos: avisos,
      }
    },
  }

  OPS.esvaziar_lixeira = {
    scope: 'dono',
    write: true,
    title: 'Excluir de vez da Lixeira',
    description:
      'Apaga para sempre o que está na Lixeira: tudo, ou só os itens informados em "ids". Não tem volta. Só o dono faz.',
    schema: {
      type: 'object',
      properties: { ids: { type: 'array', items: S_ID, description: 'sem ids, esvazia a Lixeira inteira' } },
    },
    run: function (ctx, input) {
      if (ctx.actor && ctx.actor.type === 'agente') throw new ForbiddenError('Só o dono exclui de vez.')
      var alvo = []
      if (Array.isArray(input.ids) && input.ids.length) {
        for (var i = 0; i < input.ids.length; i++) alvo.push(lixoDoDono(ctx.app, ctx.userId, str(input.ids[i])))
      } else alvo = ctx.app.findRecordsByFilter('trash', 'user_id = {:u}', '', 0, 0, { u: ctx.userId })
      for (var k = 0; k < alvo.length; k++) ctx.remove(alvo[k])
      return {
        resumo: 'Excluiu de vez ' + alvo.length + (alvo.length === 1 ? ' item' : ' itens') + ' da Lixeira',
        excluidos: alvo.length,
      }
    },
  }

  // ======================= RESULTADO COMPARTILHADO =======================
  //
  // Só o Resultado e o que está abaixo dele (estratégias e avanços) se
  // compartilha. Propósito, Vontades e Responsabilidades são de cada pessoa.
  // Um agente só chega aqui com o escopo 'compartilhar', e o que expõe dados a
  // outra pessoa ou mexe no que é dela (confirm: true) espera confirmação.

  var S_ORIGEM = {
    responsabilidade_id: { type: 'string', description: 'a SUA responsabilidade em que este resultado se encaixa' },
    vontade_id: { type: 'string', description: 'a SUA vontade em que este resultado se encaixa (ou a responsabilidade; nunca as duas)' },
  }

  function origemPessoal(ctx, input) {
    var respId = str(input.responsabilidade_id)
    var wishId = str(input.vontade_id)
    if (respId && wishId)
      throw rule('ORIGEM_UNICA', 'Escolha uma Vontade ou uma Responsabilidade, não as duas.')
    if (respId) findOwned(ctx.app, 'responsibilities', respId, ctx.userId, 'Responsabilidade')
    if (wishId) findOwned(ctx.app, 'wishes', wishId, ctx.userId, 'Vontade')
    return { responsibility_id: respId, wish_id: wishId }
  }

  function vinculoView(app, v) {
    var pr = safeFind(app, 'projects', v.getString('project_id'))
    return {
      id: v.id,
      resultado: pr
        ? {
            id: pr.id,
            titulo: pr.getString('title'),
            prazo: pr.getString('deadline'),
            como_sei: pr.getString('completion_condition'),
          }
        : null,
      de: pessoaView(app, v.getString('invited_by') || (pr ? pr.getString('user_id') : '')),
      quando: String(v.get('created')),
    }
  }

  OPS.compartilhar_resultado = {
    scope: 'compartilhar',
    confirm: true,
    write: true,
    title: 'Compartilhar um resultado',
    description:
      'Convida uma pessoa que já tem conta no Pegada, pelo e-mail, para buscar um resultado junto. Ela vê o resultado, as estratégias e os avanços dele; nunca o seu propósito, as suas vontades ou responsabilidades. Só quem criou o resultado convida.',
    schema: {
      type: 'object',
      required: ['resultado_id'],
      properties: { resultado_id: S_ID, email: { type: 'string' }, pessoa_id: S_ID },
    },
    previa: function (ctx, input) {
      var r = findOwned(ctx.app, 'projects', str(input.resultado_id), ctx.userId, 'Resultado')
      var quem = str(input.email).toLowerCase() || nomeDe(ctx.app, str(input.pessoa_id))
      return (
        'Compartilhar o resultado "' + r.getString('title') + '" com ' + quem +
        '. A pessoa passa a ver o resultado, as estratégias e os avanços dele.'
      )
    },
    run: function (ctx, input) {
      var r = findOwned(ctx.app, 'projects', str(input.resultado_id), ctx.userId, 'Resultado')
      var st = r.getString('status')
      if (st === 'concluido' || st === 'abandonado' || st === 'arquivado')
        throw rule('RESULTADO_ENCERRADO', 'Este resultado já foi encerrado.')
      var alvo = null
      var email = str(input.email).toLowerCase()
      if (str(input.pessoa_id)) alvo = safeFind(ctx.app, 'users', str(input.pessoa_id))
      else if (email) {
        try {
          alvo = ctx.app.findFirstRecordByFilter('users', 'email = {:e}', { e: email })
        } catch (_) {}
      } else throw rule('EMAIL_OBRIGATORIO', 'Escreva o e-mail da pessoa.')
      if (!alvo || alvo.getBool('disabled'))
        throw rule(
          'PESSOA_SEM_CONTA',
          'Não encontrei uma conta com este e-mail. A pessoa precisa já usar o Pegada.',
        )
      if (alvo.id === ctx.userId) throw rule('VOCE_MESMO', 'Este resultado já é seu.')
      // Por id, só quem já trabalha comigo: não há lista aberta de pessoas.
      if (str(input.pessoa_id) && !conhecidos(ctx.app, ctx.userId)[alvo.id])
        throw rule('PESSOA_SEM_CONTA', 'Convide pelo e-mail da pessoa.')
      if (membrosDe(r).length >= 50) throw rule('LIMITE_PESSOAS', 'Um resultado comporta até 50 pessoas.')
      var v = vinculoDe(ctx.app, r.id, alvo.id)
      if (v && v.getString('status') === 'ativo')
        throw rule('JA_PARTICIPA', nomeDe(ctx.app, alvo.id) + ' já participa deste resultado.')
      if (v && v.getString('status') === 'convidado')
        throw rule('JA_CONVIDADO', nomeDe(ctx.app, alvo.id) + ' já foi convidado(a) e ainda não respondeu.')
      if (!v) {
        v = new Record(ctx.app.findCollectionByNameOrId('result_members'))
        v.set('project_id', r.id)
        v.set('user_id', alvo.id)
      }
      v.set('invited_by', ctx.userId)
      v.set('status', 'convidado')
      v.set('responsibility_id', '')
      v.set('wish_id', '')
      ctx.app.save(v)
      var eu = nomeDe(ctx.app, ctx.userId)
      avisar(ctx.app, alvo.id, 'convite', eu + ' convidou você para o resultado "' + r.getString('title') + '".', {
        ator: eu,
        projeto: r.id,
        vinculo: v.id,
      })
      marcar(ctx, r.id)
      return {
        resumo: 'Convidou ' + nomeDe(ctx.app, alvo.id) + ' para o resultado ' + label(r),
        resultado_id: r.id,
        convite_id: v.id,
        pessoa: pessoaView(ctx.app, alvo.id),
      }
    },
  }

  /** Pessoas com quem já divido algum resultado (id → true). */
  function conhecidos(app, userId) {
    var out = {}
    var meus = todos(app, 'projects', 'user_id = {:u}', { u: userId })
    for (var i = 0; i < meus.length; i++) {
      var ms = membrosDe(meus[i])
      for (var j = 0; j < ms.length; j++) out[ms[j]] = true
    }
    var outros = resultadosDeOutros(app, userId, '')
    for (var k = 0; k < outros.length; k++) {
      out[outros[k].getString('user_id')] = true
      var os = membrosDe(outros[k])
      for (var m = 0; m < os.length; m++) out[os[m]] = true
    }
    // Quem já dividiu um resultado comigo continua conhecido depois de sair.
    try {
      var meusV = todos(app, 'result_members', "user_id = {:u} && status != 'recusado' && status != 'convidado'", { u: userId })
      for (var a = 0; a < meusV.length; a++) {
        var pa = safeFind(app, 'projects', meusV[a].getString('project_id'))
        if (pa) out[pa.getString('user_id')] = true
      }
      var delesV = todos(app, 'result_members', "project_id.user_id = {:u} && status != 'recusado' && status != 'convidado'", { u: userId })
      for (var b = 0; b < delesV.length; b++) out[delesV[b].getString('user_id')] = true
    } catch (_) {}
    delete out[userId]
    return out
  }

  OPS.pessoas_conhecidas = {
    scope: 'compartilhar',
    title: 'Pessoas com quem já trabalho',
    description: 'Lista as pessoas com quem você já divide algum resultado, para convidar de novo sem digitar o e-mail.',
    schema: { type: 'object', properties: {} },
    run: function (ctx) {
      var ids = Object.keys(conhecidos(ctx.app, ctx.userId))
      return {
        pessoas: ids.map(function (id) {
          var v = pessoaView(ctx.app, id)
          var u = safeFind(ctx.app, 'users', id)
          v.email = u ? u.getString('email') : ''
          return v
        }),
      }
    },
  }

  OPS.listar_convites = {
    scope: 'compartilhar',
    title: 'Convites para resultados',
    description: 'Lista os convites que você recebeu para participar de resultados de outras pessoas e ainda não respondeu.',
    schema: { type: 'object', properties: {} },
    run: function (ctx) {
      var vs = todos(ctx.app, 'result_members', "user_id = {:u} && status = 'convidado'", { u: ctx.userId })
      return {
        convites: vs.map(function (v) {
          return vinculoView(ctx.app, v)
        }),
      }
    },
  }

  OPS.responder_convite = {
    scope: 'compartilhar',
    write: true,
    title: 'Responder a um convite',
    description:
      'Aceita ou recusa participar de um resultado. Ao aceitar, diga em qual Responsabilidade ou Vontade SUA ele se encaixa (pode deixar para depois): esse é o seu porquê, e só você vê.',
    schema: {
      type: 'object',
      required: ['convite_id', 'aceitar'],
      properties: Object.assign({ convite_id: S_ID, aceitar: { type: 'boolean' } }, S_ORIGEM),
    },
    run: function (ctx, input) {
      var v = safeFind(ctx.app, 'result_members', str(input.convite_id))
      if (!v || v.getString('user_id') !== ctx.userId || v.getString('status') !== 'convidado')
        throw new NotFoundError('Convite não encontrado. Ele pode ter sido cancelado.')
      var r = safeFind(ctx.app, 'projects', v.getString('project_id'))
      if (!r) throw new NotFoundError('Este resultado não existe mais.')
      var eu = nomeDe(ctx.app, ctx.userId)
      if (input.aceitar !== true) {
        v.set('status', 'recusado')
        ctx.app.save(v)
        avisar(ctx.app, r.getString('user_id'), 'convite_recusado', eu + ' não vai participar de "' + r.getString('title') + '".', {
          ator: eu,
          projeto: r.id,
        })
        marcar(ctx, r.id)
        return { resumo: 'Recusou o convite para ' + label(r), aceito: false }
      }
      var origem = origemPessoal(ctx, input)
      var ids = membrosDe(r)
      if (ids.indexOf(ctx.userId) < 0) ids.push(ctx.userId)
      r.set('member_ids', ids)
      ctx.app.save(r)
      v.set('status', 'ativo')
      v.set('responsibility_id', origem.responsibility_id)
      v.set('wish_id', origem.wish_id)
      ctx.app.save(v)
      avisar(ctx.app, r.getString('user_id'), 'convite_aceito', eu + ' agora participa de "' + r.getString('title') + '".', {
        ator: eu,
        projeto: r.id,
      })
      marcar(ctx, r.id)
      return { resumo: 'Entrou no resultado ' + label(r), aceito: true, resultado_id: r.id }
    },
  }

  OPS.ligar_resultado_compartilhado = {
    scope: 'compartilhar',
    write: true,
    title: 'Dizer o meu porquê em um resultado de outra pessoa',
    description:
      "Liga um resultado de que você participa a uma Responsabilidade ou Vontade SUA. Só você vê. Envie '' para desligar.",
    schema: { type: 'object', required: ['resultado_id'], properties: Object.assign({ resultado_id: S_ID }, S_ORIGEM) },
    run: function (ctx, input) {
      var r = findResultado(ctx.app, str(input.resultado_id), ctx.userId)
      if (r.getString('user_id') === ctx.userId)
        throw rule('RESULTADO_SEU', 'Este resultado é seu: mude a origem na própria ficha.')
      var v = vinculoDe(ctx.app, r.id, ctx.userId)
      if (!v) throw new NotFoundError('Resultado não encontrado(a): ' + r.id)
      var origem = origemPessoal(ctx, input)
      v.set('responsibility_id', origem.responsibility_id)
      v.set('wish_id', origem.wish_id)
      ctx.app.save(v)
      return { resumo: 'Ligou o resultado ' + label(r) + ' ao seu porquê', resultado_id: r.id }
    },
  }

  OPS.ver_participantes = {
    scope: 'compartilhar',
    title: 'Quem participa de um resultado',
    description: 'Mostra quem criou o resultado, quem participa, quem ainda não respondeu ao convite e quantos avanços cada pessoa tem.',
    schema: { type: 'object', required: ['resultado_id'], properties: { resultado_id: S_ID } },
    run: function (ctx, input) {
      var app = ctx.app
      var r = findResultado(app, str(input.resultado_id), ctx.userId)
      var acts = todos(app, 'actions', "project_id = {:p} && status != 'cancelada'", { p: r.id })
      var conta = {}
      for (var i = 0; i < acts.length; i++) {
        var uid = acts[i].getString('user_id')
        conta[uid] = conta[uid] || { abertos: 0, feitos: 0 }
        if (acts[i].getString('status') === 'feita') conta[uid].feitos++
        else conta[uid].abertos++
      }
      var linha = function (uid, papel, vinculoId) {
        var v = pessoaView(app, uid)
        v.papel = papel
        v.eu = uid === ctx.userId
        v.vinculo_id = vinculoId || null
        v.avancos_abertos = (conta[uid] || {}).abertos || 0
        v.avancos_feitos = (conta[uid] || {}).feitos || 0
        return v
      }
      var pessoas = [linha(r.getString('user_id'), 'criou')]
      var vs = todos(app, 'result_members', "project_id = {:p} && (status = 'ativo' || status = 'convidado')", {
        p: r.id,
      })
      for (var k = 0; k < vs.length; k++)
        pessoas.push(
          linha(vs[k].getString('user_id'), vs[k].getString('status') === 'ativo' ? 'participa' : 'convidado', vs[k].id),
        )
      var meu = vinculoDe(app, r.id, ctx.userId)
      return {
        resultado_id: r.id,
        sou_dono: r.getString('user_id') === ctx.userId,
        pessoas: pessoas,
        meu_porque:
          r.getString('user_id') === ctx.userId
            ? null
            : {
                responsabilidade_id: meu ? meu.getString('responsibility_id') || null : null,
                vontade_id: meu ? meu.getString('wish_id') || null : null,
              },
      }
    },
  }

  OPS.remover_participante = {
    scope: 'compartilhar',
    confirm: true,
    write: true,
    title: 'Tirar uma pessoa de um resultado',
    description:
      'Tira uma pessoa do resultado ou cancela um convite ainda sem resposta. Ela deixa de ver o resultado na hora, e os avanços que estavam com ela voltam para quem criou o resultado.',
    schema: { type: 'object', required: ['resultado_id', 'pessoa_id'], properties: { resultado_id: S_ID, pessoa_id: S_ID } },
    previa: function (ctx, input) {
      var r = findOwned(ctx.app, 'projects', str(input.resultado_id), ctx.userId, 'Resultado')
      return (
        'Tirar ' + nomeDe(ctx.app, str(input.pessoa_id)) + ' do resultado "' + r.getString('title') +
        '". Ela deixa de ver o resultado na hora.'
      )
    },
    run: function (ctx, input) {
      var r = findOwned(ctx.app, 'projects', str(input.resultado_id), ctx.userId, 'Resultado')
      var alvo = str(input.pessoa_id)
      var v = vinculoDe(ctx.app, r.id, alvo)
      if (!v || (v.getString('status') !== 'ativo' && v.getString('status') !== 'convidado'))
        throw new NotFoundError('Esta pessoa não participa do resultado.')
      var ativo = v.getString('status') === 'ativo'
      v.set('status', 'removido')
      ctx.app.save(v)
      var voltaram = 0
      if (ativo) {
        voltaram = tirarParticipante(ctx.app, r, alvo)
        avisar(ctx.app, alvo, 'removido', 'Você não participa mais do resultado "' + r.getString('title') + '".', {
          ator: nomeDe(ctx.app, ctx.userId),
        })
      }
      marcar(ctx, r.id)
      return {
        resumo: (ativo ? 'Tirou ' : 'Cancelou o convite de ') + nomeDe(ctx.app, alvo) + (ativo ? ' do resultado ' : ' para ') + label(r),
        resultado_id: r.id,
        avancos_que_voltaram: voltaram,
      }
    },
  }

  OPS.sair_do_resultado = {
    scope: 'compartilhar',
    confirm: true,
    write: true,
    title: 'Sair de um resultado compartilhado',
    description:
      'Você deixa de participar de um resultado de outra pessoa. Os avanços que estavam com você voltam para quem criou o resultado.',
    schema: { type: 'object', required: ['resultado_id'], properties: { resultado_id: S_ID } },
    previa: function (ctx, input) {
      var r = findResultado(ctx.app, str(input.resultado_id), ctx.userId)
      return (
        'Sair do resultado "' + r.getString('title') +
        '". Os avanços que estão com você voltam para quem criou o resultado.'
      )
    },
    run: function (ctx, input) {
      var r = findResultado(ctx.app, str(input.resultado_id), ctx.userId)
      if (r.getString('user_id') === ctx.userId)
        throw rule('RESULTADO_SEU', 'Este resultado é seu. Para encerrar a parceria, tire as pessoas dele.')
      var v = vinculoDe(ctx.app, r.id, ctx.userId)
      if (v) {
        v.set('status', 'saiu')
        ctx.app.save(v)
      }
      var titulo = label(r)
      var voltaram = tirarParticipante(ctx.app, r, ctx.userId)
      var eu = nomeDe(ctx.app, ctx.userId)
      avisar(ctx.app, r.getString('user_id'), 'saiu', eu + ' saiu do resultado "' + r.getString('title') + '".' + (voltaram ? ' ' + voltaram + (voltaram === 1 ? ' avanço voltou' : ' avanços voltaram') + ' para você.' : ''), {
        ator: eu,
        projeto: r.id,
      })
      marcar(ctx, r.id)
      return { resumo: 'Saiu do resultado ' + titulo, avancos_que_voltaram: voltaram }
    },
  }

  // ======================= DELEGAÇÃO =======================

  function avancoDoResultado(ctx, id) {
    var a = safeFind(ctx.app, 'actions', id)
    var r = a ? safeFind(ctx.app, 'projects', a.getString('project_id')) : null
    if (!a || !r || !participa(r, ctx.userId)) {
      // Avanço meu, sem resultado: existe, mas não tem com quem dividir.
      if (a && a.getString('user_id') === ctx.userId)
        throw rule('AVANCO_SEM_RESULTADO', 'Só dá para passar um avanço que está em um resultado compartilhado.')
      throw new NotFoundError('Avanço não encontrado(a): ' + id)
    }
    return { a: a, r: r }
  }

  OPS.passar_avanco = {
    scope: 'compartilhar',
    confirm: true,
    write: true,
    title: 'Passar um avanço para outra pessoa',
    description:
      'Em um resultado compartilhado, passa um avanço para outra pessoa que participa. Ele entra direto na lista dela, que pode devolver. Quem está com o avanço, quem passou e quem criou o resultado podem passar (ou pegar de volta, passando para si).',
    schema: { type: 'object', required: ['avanco_id', 'pessoa_id'], properties: { avanco_id: S_ID, pessoa_id: S_ID } },
    previa: function (ctx, input) {
      var av = avancoDoResultado(ctx, str(input.avanco_id))
      return (
        'Passar o avanço "' + av.a.getString('title') + '" para ' + nomeDe(ctx.app, str(input.pessoa_id)) +
        ', no resultado "' + av.r.getString('title') + '".'
      )
    },
    run: function (ctx, input) {
      var x = avancoDoResultado(ctx, str(input.avanco_id))
      var a = x.a
      var r = x.r
      var de = a.getString('user_id')
      var para = str(input.pessoa_id)
      var pode = de === ctx.userId || r.getString('user_id') === ctx.userId || a.getString('delegated_by') === ctx.userId
      if (!pode) throw rule('NAO_ESTA_COM_VOCE', 'Este avanço está com outra pessoa. Só ela, quem passou ou quem criou o resultado pode passar adiante.')
      if (!participa(r, para)) throw rule('PESSOA_DE_FORA', 'Essa pessoa não participa deste resultado.')
      if (para === de) throw rule('JA_ESTA_COM_ELA', 'O avanço já está com essa pessoa.')
      var st = a.getString('status')
      if (st === 'feita' || st === 'cancelada') throw rule('AVANCO_ENCERRADO', 'Este avanço já foi encerrado.')
      if (
        a.getString('recurrence_series_id') ||
        ctx.app.countRecords('recurrence_series', $dbx.hashExp({ source_action_id: a.id })) > 0
      )
        throw rule('AVANCO_DE_SERIE', 'Um avanço que se repete fica com quem o criou.')
      if (ctx.app.countRecords('time_entries', $dbx.hashExp({ action_id: a.id, status: 'running' })) > 0)
        throw rule('RELOGIO_LIGADO', 'O relógio está contando tempo neste avanço. Pare o relógio antes de passar.')
      a.set('user_id', para)
      a.set('delegated_by', para === ctx.userId ? '' : ctx.userId)
      a.set('delegated_at', new DateTime())
      a.set('is_next_step', false)
      ctx.app.save(a)
      var eu = nomeDe(ctx.app, ctx.userId)
      var extra = { ator: eu, projeto: r.id, avanco: a.id }
      if (para !== ctx.userId)
        avisar(ctx.app, para, 'avanco_recebido', eu + ' passou para você o avanço "' + a.getString('title') + '".', extra)
      if (de !== ctx.userId)
        avisar(
          ctx.app,
          de,
          'avanco_retomado',
          eu + (para === ctx.userId ? ' pegou de volta' : ' passou para outra pessoa') + ' o avanço "' + a.getString('title') + '".',
          extra,
        )
      marcar(ctx, r.id)
      return {
        resumo:
          para === ctx.userId
            ? 'Pegou de volta o avanço ' + label(a)
            : 'Passou o avanço ' + label(a) + ' para ' + nomeDe(ctx.app, para),
        avanco_id: a.id,
        responsavel: pessoaView(ctx.app, para),
      }
    },
  }

  OPS.devolver_avanco = {
    scope: 'compartilhar',
    write: true,
    title: 'Devolver um avanço que me passaram',
    description: 'Devolve um avanço para quem passou, com um motivo opcional. Sem culpa: devolver é melhor que deixar parado.',
    schema: {
      type: 'object',
      required: ['avanco_id'],
      properties: { avanco_id: S_ID, motivo: { type: 'string', maxLength: 300 } },
    },
    run: function (ctx, input) {
      var x = avancoDoResultado(ctx, str(input.avanco_id))
      var a = x.a
      var r = x.r
      if (a.getString('user_id') !== ctx.userId) throw new NotFoundError('Avanço não encontrado(a): ' + a.id)
      var para = a.getString('delegated_by')
      if (!para) throw rule('NINGUEM_PASSOU', 'Ninguém passou este avanço para você: ele já nasceu seu.')
      if (!participa(r, para)) para = r.getString('user_id')
      if (ctx.app.countRecords('time_entries', $dbx.hashExp({ action_id: a.id, status: 'running' })) > 0)
        throw rule('RELOGIO_LIGADO', 'O relógio está contando tempo neste avanço. Pare o relógio antes de devolver.')
      a.set('user_id', para)
      a.set('delegated_by', '')
      a.set('delegated_at', new DateTime())
      a.set('is_next_step', false)
      ctx.app.save(a)
      var eu = nomeDe(ctx.app, ctx.userId)
      var motivo = str(input.motivo)
      avisar(
        ctx.app,
        para,
        'avanco_devolvido',
        eu + ' devolveu o avanço "' + a.getString('title') + '".' + (motivo ? ' Motivo: ' + motivo : ''),
        { ator: eu, projeto: r.id, avanco: a.id },
      )
      marcar(ctx, r.id)
      return { resumo: 'Devolveu o avanço ' + label(a) + ' para ' + nomeDe(ctx.app, para), avanco_id: a.id }
    },
  }

  OPS.ver_avanco = {
    scope: 'ler',
    title: 'Ver um avanço',
    description:
      'Devolve um avanço com o seu fio. Em resultado compartilhado, diz com quem ele está, quem passou e para quem dá para passar.',
    schema: { type: 'object', required: ['avanco_id'], properties: { avanco_id: S_ID } },
    run: function (ctx, input) {
      var app = ctx.app
      var a = safeFind(app, 'actions', str(input.avanco_id))
      var r = a ? safeFind(app, 'projects', a.getString('project_id')) : null
      var meu = !!a && a.getString('user_id') === ctx.userId
      if (!a || (!meu && !(r && participa(r, ctx.userId))))
        throw new NotFoundError('Avanço não encontrado(a): ' + str(input.avanco_id))
      var v = actionView(app, a, purposeOf(app, ctx.userId), {}, ctx.userId)
      v.nota = a.getString('description')
      var junto = !!r && compartilhado(r) && participa(r, ctx.userId)
      var aberto = a.getString('status') !== 'feita' && a.getString('status') !== 'cancelada'
      v.meu = meu
      v.responsavel = pessoaView(app, a.getString('user_id'))
      v.compartilhado = junto
      v.pode_passar =
        junto &&
        aberto &&
        (meu || r.getString('user_id') === ctx.userId || a.getString('delegated_by') === ctx.userId)
      v.pode_devolver = junto && aberto && meu && !!a.getString('delegated_by')
      v.pessoas = junto
        ? [r.getString('user_id')].concat(membrosDe(r)).map(function (id) {
            var pv = pessoaView(app, id)
            pv.eu = id === ctx.userId
            return pv
          })
        : []
      return v
    },
  }

  // ======================= RASTRO =======================
  // O caderno do caminho: o que ficou de cada avanço concluído e as anotações
  // soltas (ideias, reflexões, aprendizados) presas a um Resultado, a uma
  // Vontade ou a uma Responsabilidade. Quem está em cima soma o que vem de baixo.

  /** Onde a anotação mora, a partir da entrada. Exatamente um dos três. */
  function lugarDoRastro(ctx, input) {
    var ids = [str(input.resultado_id), str(input.vontade_id), str(input.responsabilidade_id)]
    var quantos = ids.filter(function (x) {
      return !!x
    }).length
    if (quantos !== 1)
      throw rule('LUGAR_OBRIGATORIO', 'Informe um só: resultado_id, vontade_id ou responsabilidade_id.')
    if (ids[0]) return { tipo: 'resultado', rec: findResultado(ctx.app, ids[0], ctx.userId) }
    if (ids[1]) return { tipo: 'vontade', rec: findOwned(ctx.app, 'wishes', ids[1], ctx.userId, 'Vontade') }
    return { tipo: 'responsabilidade', rec: findOwned(ctx.app, 'responsibilities', ids[2], ctx.userId, 'Responsabilidade') }
  }

  function rastroDe(app, userId, lugar) {
    var entradas = []
    var doAvanco = function (a, resultado) {
      var texto = a.getString('trail')
      if (!texto || a.getString('status') !== 'feita') return
      entradas.push({
        id: a.id,
        origem: 'avanco',
        quando: String(a.get('completed_at') || a.get('updated') || '').slice(0, 10),
        texto: texto,
        avanco: { id: a.id, numero: a.getInt('sequence_number') || null, titulo: a.getString('title') },
        resultado: resultado,
        de: a.getString('user_id') === userId ? null : nomeDe(app, a.getString('user_id')),
        levou_minutos: a.getInt('spent_minutes') || 0,
      })
    }
    var daNota = function (n, resultado) {
      var aid = n.getString('action_id')
      var a = aid ? safeFind(app, 'actions', aid) : null
      entradas.push({
        id: n.id,
        origem: 'anotacao',
        quando: n.getString('date') || String(n.get('created') || '').slice(0, 10),
        texto: n.getString('text'),
        avanco: a ? { id: a.id, numero: a.getInt('sequence_number') || null, titulo: a.getString('title') } : null,
        resultado: resultado,
        de: n.getString('user_id') === userId ? null : nomeDe(app, n.getString('user_id')),
        levou_minutos: 0,
      })
    }
    var doResultado = function (r, comNome) {
      var rv = comNome ? { id: r.id, titulo: r.getString('title') } : null
      var acts = todos(app, 'actions', "project_id = {:p} && trail != '' && status = 'feita'", { p: r.id })
      for (var i = 0; i < acts.length; i++) doAvanco(acts[i], rv)
      var notas = todos(app, 'progress_logs', 'project_id = {:p}', { p: r.id })
      for (var j = 0; j < notas.length; j++) daNota(notas[j], rv)
    }
    if (lugar.tipo === 'resultado') doResultado(lugar.rec, false)
    else {
      var campo = lugar.tipo === 'vontade' ? 'wish_id' : 'responsibility_id'
      var p = { u: userId, id: lugar.rec.id }
      var resultados = todos(app, 'projects', 'user_id = {:u} && ' + campo + ' = {:id}', p)
      for (var r = 0; r < resultados.length; r++) doResultado(resultados[r], true)
      var diretos = todos(app, 'actions', 'user_id = {:u} && ' + campo + " = {:id} && project_id = '' && trail != '' && status = 'feita'", p)
      for (var d = 0; d < diretos.length; d++) doAvanco(diretos[d], null)
      var soltas = todos(app, 'progress_logs', 'user_id = {:u} && ' + campo + ' = {:id}', p)
      for (var n = 0; n < soltas.length; n++) daNota(soltas[n], null)
    }
    entradas.sort(function (a, b) {
      return a.quando < b.quando ? 1 : a.quando > b.quando ? -1 : 0
    })
    return entradas
  }

  OPS.ver_rastro = {
    scope: 'ler',
    title: 'Ver o rastro',
    description:
      'Devolve o caderno do caminho de um Resultado, de uma Vontade ou de uma Responsabilidade, do mais recente para o mais antigo: o que ficou de cada avanço concluído (origem avanco) e as anotações soltas (origem anotacao). Leia antes de propor o próximo passo: o que a pessoa aprendeu, o que não funcionou e o que ela quis tentar estão aqui. Use "busca" para achar um assunto.',
    schema: {
      type: 'object',
      properties: {
        resultado_id: S_ID,
        vontade_id: S_ID,
        responsabilidade_id: S_ID,
        busca: { type: 'string', description: 'só as entradas que contêm este texto' },
        limite: { type: 'integer', minimum: 1, maximum: 200 },
      },
    },
    run: function (ctx, input) {
      var lugar = lugarDoRastro(ctx, input)
      var entradas = rastroDe(ctx.app, ctx.userId, lugar)
      var busca = semAcento(input.busca)
      if (busca)
        entradas = entradas.filter(function (e) {
          return semAcento(e.texto + ' ' + (e.avanco ? e.avanco.titulo : '')).indexOf(busca) >= 0
        })
      var total = entradas.length
      var limite = Math.min(200, parseInt(input.limite, 10) || 50)
      return {
        de: { tipo: lugar.tipo, id: lugar.rec.id, titulo: lugar.rec.getString('title') },
        total: total,
        rastro: entradas.slice(0, limite),
      }
    },
  }

  OPS.anotar = {
    scope: 'avancos',
    write: true,
    title: 'Anotar no rastro',
    description:
      'Guarda uma ideia, uma reflexão ou um aprendizado no rastro de um Resultado, de uma Vontade ou de uma Responsabilidade, sem criar avanço. Use quando a pessoa disser "anota no X que..." ou quando surgir algo que ajuda a chegar lá e ainda não é um passo. O que é para fazer vira avanço; o que é para lembrar no caminho vem para cá.',
    schema: {
      type: 'object',
      required: ['texto'],
      properties: {
        texto: { type: 'string', minLength: 1, maxLength: 3000 },
        resultado_id: S_ID,
        vontade_id: S_ID,
        responsabilidade_id: S_ID,
      },
    },
    run: function (ctx, input) {
      var texto = str(input.texto)
      if (!texto) throw rule('TEXTO_OBRIGATORIO', 'A anotação precisa de um texto.')
      var lugar = lugarDoRastro(ctx, input)
      var dados = { text: texto.slice(0, 3000), log_type: 'anotacao', date: todayFor(ctx.app, ctx.userId) }
      if (lugar.tipo === 'resultado') dados.project_id = lugar.rec.id
      else if (lugar.tipo === 'vontade') dados.wish_id = lugar.rec.id
      else dados.responsibility_id = lugar.rec.id
      var n = ctx.create('progress_logs', dados)
      return {
        resumo: 'Anotou no rastro de "' + lugar.rec.getString('title') + '"',
        anotacao_id: n.id,
      }
    },
  }

  OPS.remover_anotacao = {
    scope: 'avancos',
    write: true,
    title: 'Remover anotação do rastro',
    description: 'Apaga uma anotação solta do rastro (só as que a própria pessoa escreveu). O que ficou de um avanço se muda em editar_avanco.',
    schema: { type: 'object', required: ['anotacao_id'], properties: { anotacao_id: S_ID } },
    run: function (ctx, input) {
      var n = safeFind(ctx.app, 'progress_logs', str(input.anotacao_id))
      if (!n || n.getString('user_id') !== ctx.userId)
        throw new NotFoundError('Anotação não encontrado(a): ' + str(input.anotacao_id))
      ctx.remove(n)
      return { resumo: 'Removeu uma anotação do rastro' }
    },
  }

  // ======================= AVISOS =======================

  OPS.listar_avisos = {
    scope: 'ler',
    title: 'Ver os avisos',
    description: 'Avisos discretos: convites, avanços que passaram para você, devolvidos ou concluídos, e resultados encerrados.',
    schema: { type: 'object', properties: { limite: { type: 'integer', minimum: 1, maximum: 100 } } },
    run: function (ctx, input) {
      var list = ctx.app.findRecordsByFilter(
        'notices',
        'user_id = {:u}',
        '-created',
        Math.min(100, parseInt(input.limite, 10) || 30),
        0,
        { u: ctx.userId },
      )
      var convites = todos(ctx.app, 'result_members', "user_id = {:u} && status = 'convidado'", { u: ctx.userId })
      var novos = 0
      var avisos = list.map(function (n) {
        var lido = String(n.get('read_at') || '')
        if (!lido) novos++
        return {
          id: n.id,
          tipo: n.getString('kind'),
          texto: n.getString('text'),
          de: n.getString('actor_name'),
          resultado_id: n.getString('project_id') || null,
          avanco_id: n.getString('action_id') || null,
          convite_id: n.getString('member_id') || null,
          lido: !!lido,
          quando: String(n.get('created')),
        }
      })
      return {
        avisos: avisos,
        novos: novos,
        convites: convites.map(function (v) {
          return vinculoView(ctx.app, v)
        }),
      }
    },
  }

  OPS.marcar_avisos_lidos = {
    scope: 'compartilhar',
    write: true,
    title: 'Marcar avisos como lidos',
    description: 'Marca como lidos todos os avisos, ou só os informados em "ids".',
    schema: { type: 'object', properties: { ids: { type: 'array', items: S_ID } } },
    run: function (ctx, input) {
      var list = todos(ctx.app, 'notices', "user_id = {:u} && read_at = ''", { u: ctx.userId })
      var so = Array.isArray(input.ids) && input.ids.length ? input.ids : null
      var n = 0
      for (var i = 0; i < list.length; i++) {
        if (so && so.indexOf(list[i].id) < 0) continue
        list[i].set('read_at', new DateTime())
        ctx.app.save(list[i])
        n++
      }
      return { resumo: 'Marcou ' + n + ' avisos como lidos', lidos: n }
    },
  }

  function clearMain(ctx, exceptId) {
    var mains = ctx.app.findRecordsByFilter(
      'actions',
      'user_id = {:u} && is_next_step = true',
      '',
      0,
      0,
      { u: ctx.userId },
    )
    for (var i = 0; i < mains.length; i++) {
      if (mains[i].id !== exceptId) ctx.update(mains[i], { is_next_step: false })
    }
  }

  // ---------------------------------------------------------------- views de meta-registros

  function eventView(ev) {
    return {
      id: ev.id,
      quem: ev.getString('actor_type'),
      agente_id: ev.getString('agent_id') || null,
      operacao: ev.getString('op'),
      resumo: ev.getString('summary'),
      lote: ev.getString('batch_id') || null,
      proposta_id: ev.getString('proposal_id') || null,
      desfaz: ev.getString('undo_of') || null,
      desfeito_em: String(ev.get('undone_at') || '') || null,
      quando: String(ev.get('created')),
      origem: ev.getString('origem') || null,
      executado_por: ev.getString('executado_por') || null,
      motivo: ev.getString('motivo') || null,
      sessao: ev.getString('sessao') || null,
    }
  }

  function proposalView(p) {
    return {
      id: p.id,
      agente_id: p.getString('agent_id') || null,
      operacao: p.getString('op'),
      entrada: jsonField(p, 'input', {}),
      resumo: p.getString('summary'),
      motivo: p.getString('reason'),
      status: p.getString('status'),
      erro: p.getString('error') || null,
      criada_em: String(p.get('created')),
    }
  }

  // ---------------------------------------------------------------- atores e autorização

  /**
   * Descobre quem chama: pessoa (sessão do app) ou agente (token pgd_...).
   * Header opcional X-Pegada-Origem: sugestao_ia marca escrita feita pela
   * pessoa ao aceitar uma sugestão da IA embutida (nível 1).
   */
  function resolveActor(e, pathToken) {
    var token = pathToken || ''
    if (!token) {
      var h = String(e.request.header.get('Authorization') || '')
      var m = h.match(/^Bearer\s+(pgd_[A-Za-z0-9]+)\s*$/)
      if (m) token = m[1]
    }
    if (token) return agentActor(e.app, token)
    if (e.auth && e.auth.collection().name === 'users') {
      var origin = String(e.request.header.get('X-Pegada-Origem') || '')
      return {
        type: origin === 'sugestao_ia' ? 'ia_embutida' : 'pessoa',
        userId: e.auth.id,
        agent: null,
      }
    }
    throw new UnauthorizedError(
      'Entre no app ou use um token de agente (Authorization: Bearer pgd_...).',
    )
  }

  function agentActor(app, token) {
    if (!/^pgd_[A-Za-z0-9]{20,}$/.test(token))
      throw new UnauthorizedError('Token de agente inválido.')
    var agent
    try {
      agent = app.findFirstRecordByFilter('agents', 'token_hash = {:h}', {
        h: $security.sha256(token),
      })
    } catch (_) {
      throw new UnauthorizedError('Token de agente inválido ou revogado.')
    }
    if (agent.getString('status') !== 'ativo')
      throw new UnauthorizedError('Este agente foi revogado pelo dono.')
    return { type: 'agente', userId: agent.getString('user_id'), agent: agent }
  }

  // Campos JSON chegam da JSVM como bytes crus; getString devolve o JSON em texto.
  function jsonField(rec, field, fallback) {
    try {
      var raw = rec.getString(field)
      if (!raw) return fallback
      var v = JSON.parse(raw)
      return v === null || v === undefined ? fallback : v
    } catch (_) {
      return fallback
    }
  }

  function agentScopes(agent) {
    var s = jsonField(agent, 'scopes', [])
    return Array.isArray(s) ? s : []
  }

  function meterAgent(app, agent) {
    var limit = agent.getInt('hourly_limit') || DEFAULT_HOURLY_LIMIT
    var now = new DateTime()
    var start = agent.getDateTime('window_start')
    var count = agent.getInt('window_count')
    var hourAgo = now.add(-3600 * 1000 * 1000 * 1000)
    if (start.isZero() || start.before(hourAgo)) {
      agent.set('window_start', now)
      count = 0
    }
    if (count >= limit) {
      throw new ApiError(
        429,
        'Limite de ' +
          limit +
          ' chamadas por hora deste agente atingido. Tente mais tarde ou peça ao dono para aumentar.',
        {},
      )
    }
    agent.set('window_count', count + 1)
    agent.set('last_used_at', now)
    app.save(agent)
  }

  // 'escolher' contém 'propor': quem executa as escolhas também as alcança.
  // ======================= INSIGHTS DE MELHORIA =======================
  //
  // O que o agente percebe na conversa e que pode melhorar o app ou o método.
  // É da pessoa: ela vê em Agentes de IA e descarta o que quiser. Não é dado do
  // método, então não vira evento no Histórico (op.registra marca que grava).
  var INSIGHT_TIPOS = {
    travou: 'A pessoa travou, hesitou ou desistiu de algo',
    metodo_confuso: 'Uma pergunta, palavra ou conceito do método não ficou claro',
    app_nao_faz: 'A pessoa pediu algo que o Pegada não faz',
    erro: 'Uma ferramenta deu erro, resposta confusa ou exigiu chamadas demais',
    sugestao: 'Ideia de melhoria, da pessoa ou sua',
    funcionou: 'Algo funcionou especialmente bem e vale preservar',
  }
  var INSIGHT_AREAS = ['app', 'metodo', 'agente']
  var INSIGHTS_POR_DIA = 40

  function insightView(r) {
    return {
      id: r.id,
      tipo: r.getString('kind'),
      area: r.getString('area'),
      texto: r.getString('text'),
      fala_da_pessoa: r.getString('quote') || null,
      contexto: r.getString('context') || null,
      agente: r.getString('agent_name') || null,
      situacao: r.getString('status'),
      quando: String(r.get('created')),
      resolvido_com: r.getString('resolution') || null,
      resolvido_em: String(r.get('resolved_at') || '') || null,
      resolvido_por: r.getString('resolved_by') || null,
    }
  }

  OPS.registrar_insight = {
    scope: 'capturar',
    write: false,
    registra: true,
    title: 'Registrar um insight de melhoria',
    description:
      'Anota algo que você percebeu na conversa e que pode melhorar o app ou o método Pegada: a pessoa travou ou desistiu, um conceito ou pergunta do método não ficou claro, ela pediu algo que o Pegada não faz, uma ferramenta deu erro ou resposta confusa, ou algo funcionou muito bem. Chame sem interromper a conversa, um registro por situação. Descreva o que aconteceu e o que faltou; não inclua detalhes íntimos da vida da pessoa. Não muda nada no método dela.',
    schema: {
      type: 'object',
      required: ['tipo', 'texto'],
      properties: {
        tipo: {
          type: 'string',
          enum: Object.keys(INSIGHT_TIPOS),
          description: Object.keys(INSIGHT_TIPOS)
            .map(function (k) {
              return k + ': ' + INSIGHT_TIPOS[k]
            })
            .join('. '),
        },
        area: {
          type: 'string',
          enum: INSIGHT_AREAS,
          description:
            'app: telas, ferramentas e o que o Pegada faz. metodo: conceitos, perguntas e a escada do método. agente: como você foi orientado a conduzir (guia, manual, roteiros). Sem isso, vale "app".',
        },
        texto: {
          type: 'string',
          minLength: 1,
          maxLength: 2000,
          description: 'O que aconteceu e o que faltou ou ajudaria, em uma a três frases.',
        },
        fala_da_pessoa: {
          type: 'string',
          maxLength: 500,
          description: 'Opcional: a frase dela que mostra o problema, sem dados íntimos.',
        },
        contexto: {
          type: 'string',
          maxLength: 300,
          description: 'Opcional: a ferramenta, o conceito, o roteiro ou a tela envolvida (ex.: "criar_resultado", "estratégia", "manhã").',
        },
      },
    },
    run: function (ctx, input) {
      var tipo = str(input.tipo)
      if (!INSIGHT_TIPOS[tipo])
        throw rule('TIPO_DE_INSIGHT', 'Escolha o tipo: ' + Object.keys(INSIGHT_TIPOS).join(', ') + '.')
      var area = str(input.area) || 'app'
      if (INSIGHT_AREAS.indexOf(area) < 0) throw rule('AREA_DE_INSIGHT', 'A área é app, metodo ou agente.')
      var texto = str(input.texto)
      if (!texto) throw rule('TEXTO_OBRIGATORIO', 'Diga em uma a três frases o que aconteceu.')
      var hoje = new Date(Date.now() - 24 * 3600 * 1000).toISOString().replace('T', ' ')
      var recentes = ctx.app.findRecordsByFilter('insights', 'user_id = {:u} && created >= {:d}', '-created', INSIGHTS_POR_DIA, 0, {
        u: ctx.userId,
        d: hoje,
      })
      for (var i = 0; i < recentes.length; i++) {
        if (recentes[i].getString('text') === texto.slice(0, 2000))
          return { resumo: 'Este insight já estava anotado', insight_id: recentes[i].id, repetido: true }
      }
      if (recentes.length >= INSIGHTS_POR_DIA)
        throw rule('INSIGHTS_DEMAIS', 'Já há ' + INSIGHTS_POR_DIA + ' insights nas últimas 24 horas. Junte os próximos em um só.')
      var r = new Record(ctx.app.findCollectionByNameOrId('insights'))
      r.set('user_id', ctx.userId)
      if (ctx.actor && ctx.actor.agent) {
        r.set('agent_id', ctx.actor.agent.id)
        r.set('agent_name', ctx.actor.agent.getString('name'))
      }
      r.set('kind', tipo)
      r.set('area', area)
      r.set('text', texto.slice(0, 2000))
      r.set('quote', str(input.fala_da_pessoa).slice(0, 500))
      r.set('context', str(input.contexto).slice(0, 300))
      r.set('status', 'novo')
      ctx.app.save(r)
      return {
        resumo: 'Anotou um insight de melhoria',
        insight_id: r.id,
        lembrete: 'Siga a conversa normalmente. A pessoa vê os insights em Agentes de IA, no app.',
      }
    },
  }

  // ---------------------------------------------------------------- extrato
  // O resumo do período não é dado do método: não entra no Histórico. Escrito
  // pelo agente, fica "a conferir" até a pessoa conferir no app.
  OPS.escrever_resumo_do_extrato = {
    scope: 'capturar',
    write: true,
    title: 'Escrever o resumo do Extrato',
    description:
      'Guarda o resumo de um Extrato de execução: até três linhas, em primeira pessoa, que dizem o que o período entregou, o que saiu antes ou depois do prazo e o que não andou. Escreva só a partir de ver_extrato, sem número que não esteja lá e sem esconder o que ficou em aberto. Escrito por agente, aparece como "a conferir" até a pessoa conferir no app. Texto vazio apaga o resumo.',
    schema: {
      type: 'object',
      required: ['texto'],
      properties: Object.assign({}, S_PERIODO_DO_EXTRATO, {
        texto: { type: 'string', maxLength: 1200, description: 'o resumo, em até três linhas; vazio apaga' },
      }),
    },
    run: function (ctx, input) {
      var lido = lerPeriodoDoExtrato(ctx.app, ctx.userId, input)
      var texto = str(input.texto).slice(0, 1200)
      var doAgente = !!(ctx.actor && ctx.actor.type === 'agente')
      var r = resumoDoExtrato(ctx.app, ctx.userId, lido.periodo, lido.recorte)
      if (!texto) {
        if (r) ctx.app.delete(r)
        return { resumo: 'Apagou o resumo do Extrato de ' + lido.periodo.nome, apagado: !!r }
      }
      var mudou = !r || r.getString('text') !== texto
      if (!r) {
        r = new Record(ctx.app.findCollectionByNameOrId('extratos'))
        r.set('user_id', ctx.userId)
        r.set('period_from', lido.periodo.de)
        r.set('period_to', lido.periodo.ate)
        r.set('scope', lido.recorte)
        r.set('author', doAgente ? 'agente' : 'pessoa')
      }
      if (doAgente) {
        // O agente reescreve: volta a pedir a conferência da pessoa.
        r.set('author', 'agente')
        r.set('agent_name', ctx.actor.agent ? ctx.actor.agent.getString('name') : '')
        if (mudou) r.set('checked', false)
      } else {
        // A pessoa salvou: está conferido. Se o texto é dela, a autoria também.
        if (mudou && r.getString('author') !== 'agente') r.set('author', 'pessoa')
        r.set('checked', true)
      }
      r.set('text', texto)
      ctx.app.save(r)
      return {
        resumo: (doAgente ? 'Escreveu' : 'Conferiu') + ' o resumo do Extrato de ' + lido.periodo.nome,
        conferido: r.getBool('checked'),
        endereco:
          '/extrato?p=' + lido.periodo.tipo + '&ref=' + lido.periodo.de + (lido.recorte === 'todos' ? '' : '&c=' + lido.recorte),
        lembrete: doAgente ? 'Diga à pessoa que o resumo espera a conferência dela no Extrato, no app.' : '',
      }
    },
  }

  OPS.dizer_distancia = {
    scope: 'capturar',
    write: true,
    title: 'Dizer se o Resultado ficou mais perto',
    description:
      'Guarda a resposta da pessoa à pergunta da revisão semanal, para um Resultado ativo: nesta semana ele ficou "mais_perto", "igual" ou "mais_longe"? É a leitura dela, não uma conta: grave só o que ela disser, sem deduzir pelos avanços. Uma resposta por Resultado e por semana; responder de novo na mesma semana troca a resposta, e resposta vazia apaga. O Painel mostra as últimas semanas ao lado do Resultado.',
    schema: {
      type: 'object',
      required: ['resultado_id', 'resposta'],
      properties: {
        resultado_id: S_ID,
        resposta: { type: 'string', enum: ['mais_perto', 'igual', 'mais_longe', ''], description: 'vazio apaga a resposta da semana' },
      },
    },
    run: function (ctx, input) {
      var r = findResultado(ctx.app, str(input.resultado_id), ctx.userId)
      var resposta = str(input.resposta)
      if (resposta && ex.DISTANCIAS.indexOf(resposta) < 0)
        throw rule('RESPOSTA', 'resposta deve ser mais_perto, igual ou mais_longe.')
      var semana = ex.segundaDe(todayFor(ctx.app, ctx.userId))
      var atual = ctx.app.findRecordsByFilter(
        'distancias',
        'user_id = {:u} && project_id = {:p} && week = {:w}',
        '',
        1,
        0,
        { u: ctx.userId, p: r.id, w: semana },
      )[0]
      var nomes = { mais_perto: 'mais perto', igual: 'igual', mais_longe: 'mais longe' }
      if (!resposta) {
        if (atual) ctx.app.delete(atual)
        return { resumo: 'Tirou a resposta da semana de "' + r.getString('title') + '"', semana: semana, resposta: null }
      }
      if (r.getString('status') !== 'ativo')
        throw rule('RESULTADO_NAO_ATIVO', 'A pergunta da semana vale só para Resultado ativo.')
      if (!atual) {
        atual = new Record(ctx.app.findCollectionByNameOrId('distancias'))
        atual.set('user_id', ctx.userId)
        atual.set('project_id', r.id)
        atual.set('week', semana)
      }
      atual.set('answer', resposta)
      ctx.app.save(atual)
      return {
        resumo: '"' + r.getString('title') + '" ficou ' + nomes[resposta] + ' nesta semana',
        semana: semana,
        resposta: resposta,
      }
    },
  }

  OPS.listar_insights = {
    scope: 'ler',
    title: 'Ver os insights de melhoria',
    description:
      'Lista o que os agentes anotaram para melhorar o app e o método, mais recente primeiro, com a contagem por tipo. Sem "situacao", traz só os que ainda estão abertos; os resolvidos vêm com o que os resolveu (resolvido_com). Use "desde" para ver só um período. Para a análise de melhorias, leia junto ver_atritos.',
    schema: {
      type: 'object',
      properties: {
        desde: { type: 'string', description: 'data AAAA-MM-DD: só o que foi anotado a partir desse dia' },
        tipo: { type: 'string', enum: Object.keys(INSIGHT_TIPOS) },
        area: { type: 'string', enum: INSIGHT_AREAS },
        situacao: {
          type: 'string',
          enum: ['abertos', 'resolvidos', 'todos'],
          description: 'abertos (padrão): o que ainda espera uma melhoria. resolvidos: o que já foi resolvido, com o que resolveu. todos: os dois.',
        },
        incluir_descartados: { type: 'boolean' },
        limite: { type: 'integer', minimum: 1, maximum: 500 },
      },
    },
    run: function (ctx, input) {
      var f = ['user_id = {:u}']
      var p = { u: ctx.userId }
      var sit = str(input.situacao) || 'abertos'
      if (['abertos', 'resolvidos', 'todos'].indexOf(sit) < 0)
        throw rule('SITUACAO_INVALIDA', 'Em "situacao", use abertos, resolvidos ou todos.')
      var quais = sit === 'abertos' ? ["status = 'novo'"] : sit === 'resolvidos' ? ["status = 'resolvido'"] : ["status = 'novo'", "status = 'resolvido'"]
      if (input.incluir_descartados === true) quais.push("status = 'descartado'")
      f.push('(' + quais.join(' || ') + ')')
      if (str(input.desde)) {
        if (!isDate(str(input.desde))) throw rule('DATA_INVALIDA', 'Use a data no formato AAAA-MM-DD.')
        f.push('created >= {:d}')
        p.d = str(input.desde) + ' 00:00:00.000Z'
      }
      if (str(input.tipo)) {
        f.push('kind = {:k}')
        p.k = str(input.tipo)
      }
      if (str(input.area)) {
        f.push('area = {:a}')
        p.a = str(input.area)
      }
      var list = ctx.app.findRecordsByFilter(
        'insights',
        f.join(' && '),
        '-created',
        Math.min(500, parseInt(input.limite, 10) || 100),
        0,
        p,
      )
      var porTipo = {}
      var porArea = {}
      for (var i = 0; i < list.length; i++) {
        var k = list[i].getString('kind')
        var a = list[i].getString('area')
        porTipo[k] = (porTipo[k] || 0) + 1
        porArea[a] = (porArea[a] || 0) + 1
      }
      var conta = function (status) {
        return ctx.app.countRecords('insights', $dbx.hashExp({ user_id: ctx.userId, status: status }))
      }
      return {
        insights: list.map(insightView),
        total: list.length,
        por_tipo: porTipo,
        por_area: porArea,
        abertos: conta('novo'),
        resolvidos: conta('resolvido'),
        tipos: INSIGHT_TIPOS,
      }
    },
  }

  OPS.resolver_insight = {
    scope: 'capturar',
    write: false,
    registra: true,
    title: 'Marcar um insight como resolvido',
    description:
      'Fecha o ciclo de um insight: diz o que o resolveu (a melhoria que entrou no app, a regra nova do manual, ou por que deixou de valer). Ele sai da lista dos abertos e fica guardado com essa resposta. Use quando uma melhoria publicada resolver o que foi anotado; não use para descartar uma nota (isso só a pessoa faz). Com reabrir=true, o insight volta a ficar aberto.',
    schema: {
      type: 'object',
      required: ['insight_id'],
      properties: {
        insight_id: S_ID,
        o_que_resolveu: {
          type: 'string',
          maxLength: 500,
          description: 'Em uma frase, o que resolveu, do jeito que a pessoa reconhece no app (ex.: "A Caixa ganhou Descartar as N desta lista").',
        },
        reabrir: { type: 'boolean', description: 'true: o insight volta a ficar aberto' },
      },
    },
    run: function (ctx, input) {
      var r = findOwned(ctx.app, 'insights', str(input.insight_id), ctx.userId, 'Insight')
      if (input.reabrir === true) {
        if (r.getString('status') !== 'resolvido') throw rule('INSIGHT_ABERTO', 'Este insight não está resolvido.')
        r.set('status', 'novo')
        r.set('resolution', '')
        r.set('resolved_at', '')
        r.set('resolved_by', '')
        ctx.app.save(r)
        return { resumo: 'Reabriu o insight', insight: insightView(r) }
      }
      var oQue = str(input.o_que_resolveu)
      if (!oQue) throw rule('RESOLUCAO_OBRIGATORIA', 'Diga em uma frase o que resolveu este insight.')
      if (r.getString('status') === 'descartado')
        throw rule('INSIGHT_DESCARTADO', 'A pessoa descartou este insight; ele não entra no ciclo.')
      r.set('status', 'resolvido')
      r.set('resolution', oQue.slice(0, 500))
      r.set('resolved_at', new DateTime())
      r.set('resolved_by', ctx.actor && ctx.actor.agent ? ctx.actor.agent.getString('name') : 'Você')
      ctx.app.save(r)
      return { resumo: 'Marcou o insight como resolvido', insight: insightView(r) }
    },
  }

  var ATRITO_MAX_EVENTOS = 3000

  OPS.ver_atritos = {
    scope: 'ler',
    title: 'Ver onde o uso emperrou',
    description:
      'Mostra os sinais de atrito que o Pegada tira sozinho do Histórico, sem ninguém anotar: o mesmo gesto repetido muitas vezes em seguida, um a um (um_a_um); itens editados poucos minutos depois de criados (corrigido_logo); o que foi desfeito (desfeito); e ligações que o agente deduziu e a pessoa trocou (ligacao_trocada). Cada sinal traz a conta em uma frase e se a melhoria mora no app ou no jeito do agente. Padrão: os últimos 7 dias. Serve à análise de melhorias, junto com listar_insights; não é um retrato da pessoa.',
    schema: {
      type: 'object',
      properties: {
        desde: { type: 'string', description: 'data AAAA-MM-DD: lê o Histórico a partir desse dia (padrão: 7 dias atrás)' },
      },
    },
    run: function (ctx, input) {
      var desde = str(input.desde)
      if (desde && !isDate(desde)) throw rule('DATA_INVALIDA', 'Use a data no formato AAAA-MM-DD.')
      if (!desde) desde = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)
      var list = ctx.app.findRecordsByFilter(
        'audit_events',
        'user_id = {:u} && created >= {:d}',
        '-created',
        ATRITO_MAX_EVENTOS + 1,
        0,
        { u: ctx.userId, d: desde + ' 00:00:00.000Z' },
      )
      var cortado = list.length > ATRITO_MAX_EVENTOS
      if (cortado) list = list.slice(0, ATRITO_MAX_EVENTOS)
      var titulos = {}
      for (var nomeOp in OPS) titulos[nomeOp] = OPS[nomeOp].title
      var sinais = at.sinaisDeAtrito(
        list.map(function (ev) {
          return {
            id: ev.id,
            quem: ev.getString('actor_type'),
            agente_id: ev.getString('agent_id') || null,
            operacao: ev.getString('op'),
            lote: ev.getString('batch_id') || null,
            desfaz: ev.getString('undo_of') || null,
            quando: String(ev.get('created')),
            mudancas: lerJson(ev.get('changes')) || [],
          }
        }),
        titulos,
      )
      return {
        desde: desde,
        eventos_lidos: list.length,
        // true: o período tem mais eventos do que cabem; os mais antigos ficaram de fora
        cortado: cortado,
        sinais: sinais,
        total: sinais.length,
      }
    },
  }

  OPS.descartar_insight = {
    scope: 'dono',
    write: false,
    registra: true,
    title: 'Descartar um insight',
    description: 'Tira um insight da lista (ou devolve, com restaurar=true). Só a pessoa faz, no app.',
    schema: {
      type: 'object',
      required: ['insight_id'],
      properties: { insight_id: S_ID, restaurar: { type: 'boolean' } },
    },
    run: function (ctx, input) {
      if (ctx.actor && ctx.actor.type === 'agente') throw new ForbiddenError('Só a pessoa descarta insights, no app.')
      var r = findOwned(ctx.app, 'insights', str(input.insight_id), ctx.userId, 'Insight')
      r.set('status', input.restaurar === true ? 'novo' : 'descartado')
      ctx.app.save(r)
      return { resumo: input.restaurar === true ? 'Devolveu o insight' : 'Descartou o insight', insight: insightView(r) }
    },
  }

  function scopesAllow(scopes, scope) {
    return scopes.indexOf(scope) >= 0 || (scope === 'propor' && scopes.indexOf('escolher') >= 0)
  }

  function opsFor(actor) {
    var allowed = actor.type === 'agente' ? agentScopes(actor.agent) : SCOPES
    var out = []
    for (var name in OPS) if (scopesAllow(allowed, OPS[name].scope)) out.push(name)
    return out
  }

  // ---------------------------------------------------------------- execução

  function newId() {
    return $security.randomStringWithAlphabet(15, 'abcdefghijklmnopqrstuvwxyz0123456789')
  }

  function isChoiceOp(op, input) {
    return op.choice === true || (typeof op.isChoice === 'function' && op.isChoice(input || {}))
  }

  /**
   * Executa uma operação. actor = { type, userId, agent }. opts = { batchId,
   * proposal, metered }. Escolhas feitas por agente viram proposta.
   */
  function execute(app, actor, name, input, opts) {
    opts = opts || {}
    input = input && typeof input === 'object' ? input : {}
    var op = OPS[name]
    if (!op)
      throw new NotFoundError(
        'Operação desconhecida: ' + name + '. Consulte o catálogo em /backend/v1/pegada/operacoes.',
      )
    if (actor.type === 'agente') {
      if (!scopesAllow(agentScopes(actor.agent), op.scope)) {
        throw new ForbiddenError(
          op.scope === 'dono'
            ? name + ' só a própria pessoa faz, no app.'
            : 'Este agente não tem o escopo "' + op.scope + '" exigido por ' + name + '.',
        )
      }
      if (!opts.metered) meterAgent(app, actor.agent)
    }

    if (!op.write) {
      return {
        ok: true,
        operacao: name,
        resultado: op.run({ app: app, userId: actor.userId, actor: actor }, input),
      }
    }

    // De onde veio, quem executou, por quê e em qual conversa: vai para o
    // evento do histórico. Na proposta confirmada, vale o que veio com o pedido.
    var prov = ai.lerProveniencia(input, opts.proposal ? 'agente' : actor.type)
    if (!prov.ok) throw rule(prov.codigo, prov.mensagem)

    // Agente fica pendente em dois casos: o que exclui ou envolve outra pessoa
    // (op.confirm), sempre; e as escolhas do método, quando ele só propõe.
    if (actor.type === 'agente' && !opts.confirmed) {
      var scopesNow = agentScopes(actor.agent)
      var needsConfirm = op.confirm === true
      var isProposal = isChoiceOp(op, input) && scopesNow.indexOf('escolher') < 0
      if (needsConfirm || isProposal) {
        var canConfirm = scopesNow.indexOf('confirmar') >= 0
        var summary =
          typeof op.previa === 'function'
            ? op.previa({ app: app, userId: actor.userId, actor: actor }, input)
            : (op.title || name) + ': ' + summarizeInput(input)
        var proposal = null
        app.runInTransaction(function (tx) {
          var col = tx.findCollectionByNameOrId('proposals')
          var p = new Record(col)
          p.set('user_id', actor.userId)
          p.set('agent_id', actor.agent.id)
          p.set('op', name)
          p.set('input', input)
          p.set('summary', String(summary).slice(0, 1000))
          p.set('reason', str(input.motivo || input._motivo))
          p.set('status', 'pendente')
          tx.save(p)
          proposal = proposalView(p)
        })
        return {
          ok: true,
          operacao: name,
          pendente: true,
          proposta: proposal,
          mensagem: canConfirm
            ? 'Nada foi feito ainda. Diga à pessoa exatamente o que vai acontecer ("' +
              proposal.resumo +
              '") e pergunte se ela confirma. Só depois de um sim explícito dela nesta conversa, chame decidir_proposta com esta proposta_id e decisao "confirmar". Se ela disser não, use decisao "recusar".'
            : 'Nada foi feito ainda. Ficou na Caixa do app, esperando a pessoa confirmar por lá. Avise-a.',
        }
      }
    }

    var out = null
    app.runInTransaction(function (tx) {
      var ctx = makeCtx(tx, actor)
      var res = op.run(ctx, JSON.parse(JSON.stringify(input))) || {}
      if (ctx.changes.length === 0) {
        out = { ok: true, operacao: name, resultado: res, evento_id: null, sem_mudancas: true }
        return
      }
      var ev = new Record(tx.findCollectionByNameOrId('audit_events'))
      ev.set('user_id', actor.userId)
      // Confirmada no app, é da pessoa; confirmada na conversa, fica no nome do agente.
      ev.set('actor_type', opts.proposal && actor.type !== 'agente' ? 'pessoa' : actor.type)
      if (actor.agent) ev.set('agent_id', actor.agent.id)
      if (opts.proposal) {
        ev.set('agent_id', opts.proposal.getString('agent_id'))
        ev.set('proposal_id', opts.proposal.id)
      }
      ev.set('op', name)
      ev.set('summary', String(res.resumo || name).slice(0, 1000))
      ev.set('changes', ctx.changes)
      if (prov.valor.origem) ev.set('origem', prov.valor.origem)
      if (prov.valor.executado_por) ev.set('executado_por', prov.valor.executado_por)
      if (prov.valor.motivo) ev.set('motivo', prov.valor.motivo)
      if (prov.valor.sessao) ev.set('sessao', prov.valor.sessao)
      if (opts.batchId) ev.set('batch_id', opts.batchId)
      var doResultado = ctx.projectId || resultadoDasMudancas(tx, ctx.changes)
      if (doResultado) ev.set('project_id', doResultado)
      tx.save(ev)
      out = { ok: true, operacao: name, resultado: res, evento_id: ev.id }
    })
    return out
  }

  /** A qual resultado um evento pertence, para o histórico de quem participa. */
  function resultadoDasMudancas(app, changes) {
    for (var i = 0; i < changes.length; i++) {
      var ch = changes[i]
      if (ch.c === 'projects') return ch.id
      if (ch.c === 'actions' || ch.c === 'strategies') {
        var pid = (ch.after && ch.after.project_id) || ''
        if (!pid) {
          var rec = safeFind(app, ch.c, ch.id)
          pid = rec ? rec.getString('project_id') : ''
        }
        if (pid) return pid
      }
    }
    return ''
  }

  function summarizeInput(input) {
    var keys = ['titulo', 'texto', 'decisao', 'prazo', 'destino']
    var parts = []
    for (var i = 0; i < keys.length; i++)
      if (input[keys[i]]) parts.push(String(input[keys[i]]).slice(0, 120))
    return parts.join(' · ') || JSON.stringify(input).slice(0, 200)
  }

  function executeBatch(app, actor, list, atomic) {
    if (!Array.isArray(list) || list.length === 0)
      throw rule('LOTE_VAZIO', 'Envie operacoes: [{ op, entrada }].')
    if (list.length > 50) throw rule('LOTE_GRANDE', 'No máximo 50 operações por lote.')
    if (actor.type === 'agente') meterAgent(app, actor.agent)
    var batchId = newId()
    var results = []
    var run = function (a, i) {
      var item = list[i] || {}
      return execute(a, actor, str(item.op), item.entrada || item.input || {}, {
        batchId: batchId,
        metered: true,
      })
    }
    if (atomic) {
      app.runInTransaction(function (tx) {
        for (var i = 0; i < list.length; i++) results.push(run(tx, i))
      })
    } else {
      for (var i = 0; i < list.length; i++) {
        try {
          results.push(run(app, i))
        } catch (err) {
          results.push({ ok: false, operacao: str((list[i] || {}).op), erro: errMessage(err) })
        }
      }
    }
    return { lote_id: batchId, atomico: !!atomic, resultados: results }
  }

  function errMessage(err) {
    if (!err) return 'erro'
    if (err.message) return String(err.message)
    return String(err)
  }

  // ---------------------------------------------------------------- desfazer

  function undo(app, actor, eventId) {
    if (actor.type === 'agente' && agentScopes(actor.agent).indexOf('desfazer') < 0) {
      throw new ForbiddenError('Este agente não tem o escopo "desfazer".')
    }
    if (actor.type === 'agente') meterAgent(app, actor.agent)
    var out = null
    app.runInTransaction(function (tx) {
      var ev
      try {
        ev = tx.findRecordById('audit_events', eventId)
      } catch (_) {
        throw new NotFoundError('Evento não encontrado.')
      }
      if (ev.getString('user_id') !== actor.userId)
        throw new NotFoundError('Evento não encontrado.')
      if (actor.type === 'agente' && ev.getString('agent_id') !== actor.agent.id) {
        throw new ForbiddenError('Um agente só desfaz o que ele mesmo fez.')
      }
      if (!ev.getDateTime('undone_at').isZero()) throw conflict('Este evento já foi desfeito.')
      if (ev.getString('op') === 'desfazer')
        throw conflict('Não é possível desfazer um desfazer. Refaça a operação original.')
      var changes = jsonField(ev, 'changes', [])
      for (var d = 0; d < changes.length; d++)
        if (changes[d].k === 'delete' || changes[d].k === 'restore')
          throw conflict('Isto se resolve na Lixeira: restaure o item por lá.')
      for (var sh = 0; sh < changes.length; sh++)
        if (changes[sh].k === 'share')
          throw conflict('Isto se resolve na ficha do resultado, em Pessoas.')
      var ctx = makeCtx(tx, { type: actor.type, userId: actor.userId, agent: actor.agent })
      for (var i = changes.length - 1; i >= 0; i--) {
        var ch = changes[i]
        var rec
        try {
          rec = tx.findRecordById(ch.c, ch.id)
        } catch (_) {
          throw conflict('Um registro deste evento não existe mais; desfaça manualmente.')
        }
        if (ch.k === 'update') {
          for (var f in ch.after) {
            if (norm(rec.get(f)) !== ch.after[f]) {
              throw conflict(
                'O registro mudou depois deste evento (campo ' +
                  f +
                  '). Desfaça os eventos mais recentes primeiro ou ajuste manualmente.',
              )
            }
          }
          ctx.update(rec, ch.before)
        } else if (ch.k === 'create') {
          var cancel = CANCEL_ON_UNDO[ch.c]
          if (cancel) ctx.update(rec, cancel)
          else if (ch.c === 'progress_logs') tx.delete(rec)
        }
      }
      ev.set('undone_at', new DateTime())
      tx.save(ev)
      var u = new Record(tx.findCollectionByNameOrId('audit_events'))
      u.set('user_id', actor.userId)
      u.set('actor_type', actor.type)
      if (actor.agent) u.set('agent_id', actor.agent.id)
      u.set('op', 'desfazer')
      u.set('summary', 'Desfez: ' + ev.getString('summary'))
      u.set('changes', ctx.changes)
      u.set('undo_of', ev.id)
      tx.save(u)
      out = {
        ok: true,
        desfeito: ev.id,
        evento_id: u.id,
        resumo: 'Desfez: ' + ev.getString('summary'),
      }
    })
    return out
  }

  function undoBatch(app, actor, batchId) {
    var evs = app.findRecordsByFilter(
      'audit_events',
      "user_id = {:u} && batch_id = {:b} && op != 'desfazer'",
      '-created',
      0,
      0,
      { u: actor.userId, b: batchId },
    )
    if (evs.length === 0) throw new NotFoundError('Lote não encontrado.')
    var out = []
    app.runInTransaction(function (tx) {
      for (var i = 0; i < evs.length; i++) {
        if (!evs[i].getDateTime('undone_at').isZero()) continue
        out.push(undo(tx, actor, evs[i].id))
      }
    })
    return { ok: true, lote_id: batchId, desfeitos: out.length }
  }

  // ---------------------------------------------------------------- propostas

  function decideProposal(app, actor, proposalId, confirm) {
    var byAgent = actor.type === 'agente'
    if (byAgent) {
      if (agentScopes(actor.agent).indexOf('confirmar') < 0)
        throw new ForbiddenError(
          'Este agente não confirma na conversa: a pessoa decide na Caixa do app.',
        )
      meterAgent(app, actor.agent)
    }
    var p
    try {
      p = app.findRecordById('proposals', proposalId)
    } catch (_) {
      throw new NotFoundError('Proposta não encontrada.')
    }
    if (p.getString('user_id') !== actor.userId) throw new NotFoundError('Proposta não encontrada.')
    if (byAgent && p.getString('agent_id') !== actor.agent.id)
      throw new ForbiddenError('Um agente só decide o que ele mesmo pediu.')
    if (p.getString('status') !== 'pendente') throw conflict('Esta proposta já foi decidida.')
    if (!confirm) {
      p.set('status', 'recusada')
      p.set('decided_at', new DateTime())
      app.save(p)
      return { ok: true, proposta: proposalView(p) }
    }
    var input = jsonField(p, 'input', {})
    try {
      var res = execute(
        app,
        byAgent ? actor : { type: 'pessoa', userId: actor.userId, agent: null },
        p.getString('op'),
        input,
        { proposal: p, confirmed: true, metered: true },
      )
      p.set('status', 'confirmada')
      p.set('decided_at', new DateTime())
      p.set('result_event_id', res.evento_id || '')
      app.save(p)
      return { ok: true, proposta: proposalView(p), resultado: res }
    } catch (err) {
      p.set('status', 'falhou')
      p.set('decided_at', new DateTime())
      p.set('error', errMessage(err).slice(0, 1000))
      app.save(p)
      throw err
    }
  }

  // ---------------------------------------------------------------- agentes

  function createAgent(app, actor, input) {
    if (actor.type !== 'pessoa') throw new ForbiddenError('Só o dono, no app, cria agentes.')
    var name = str(input.nome)
    if (!name) throw rule('NOME_OBRIGATORIO', 'Dê um nome ao agente (ex.: "Claude no celular").')
    var scopes = Array.isArray(input.escopos)
      ? input.escopos.filter(function (s) {
          return SCOPES.indexOf(s) >= 0
        })
      : DEFAULT_AGENT_SCOPES
    if (scopes.length === 0)
      throw rule('ESCOPOS', 'Escolha ao menos um escopo: ' + SCOPES.join(', ') + '.')
    var token =
      'pgd_' +
      $security.randomStringWithAlphabet(
        40,
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
      )
    var a = new Record(app.findCollectionByNameOrId('agents'))
    a.set('user_id', actor.userId)
    a.set('name', name)
    a.set('token_hash', $security.sha256(token))
    a.set('token_prefix', token.slice(0, 10))
    a.set('scopes', scopes)
    a.set('status', 'ativo')
    a.set(
      'hourly_limit',
      Math.max(1, Math.min(100000, parseInt(input.limite_por_hora, 10) || DEFAULT_HOURLY_LIMIT)),
    )
    a.set('window_count', 0)
    app.save(a)
    return {
      ok: true,
      agente: { id: a.id, nome: name, escopos: scopes, prefixo: a.getString('token_prefix') },
      token: token,
      aviso: 'Guarde este token agora: ele não será mostrado de novo.',
    }
  }

  function updateAgent(app, actor, agentId, input) {
    if (actor.type !== 'pessoa') throw new ForbiddenError('Só o dono, no app, muda o que um agente pode.')
    var a = findOwned(app, 'agents', agentId, actor.userId, 'Agente')
    if (a.getString('status') !== 'ativo') throw conflict('Este agente foi revogado.')
    var scopes = Array.isArray(input.escopos)
      ? input.escopos.filter(function (s) {
          return SCOPES.indexOf(s) >= 0
        })
      : []
    if (scopes.length === 0)
      throw rule('ESCOPOS', 'Escolha ao menos um escopo: ' + SCOPES.join(', ') + '.')
    a.set('scopes', scopes)
    app.save(a)
    return { ok: true, agente: { id: a.id, nome: a.getString('name'), escopos: scopes } }
  }

  function revokeAgent(app, actor, agentId) {
    if (actor.type !== 'pessoa') throw new ForbiddenError('Só o dono revoga agentes.')
    var a = findOwned(app, 'agents', agentId, actor.userId, 'Agente')
    a.set('status', 'revogado')
    app.save(a)
    return { ok: true, agente_id: a.id, status: 'revogado' }
  }

  // ---------------------------------------------------------------- catálogo e MCP

  function catalog(actor) {
    var names = actor ? opsFor(actor) : Object.keys(OPS)
    return names.map(function (n) {
      var op = OPS[n]
      return {
        nome: n,
        titulo: op.title,
        descricao: op.description,
        escopo: op.scope,
        escrita: !!op.write || !!op.registra,
        escolha_do_metodo: !!op.choice || typeof op.isChoice === 'function',
        entrada: esquemaDe(op),
      }
    })
  }

  var MCP_INSTRUCTIONS =
    'Pegada é um método de execução que liga cada passo do dia ao resultado escolhido e ao propósito da pessoa ' +
    '("Faço isto, para alcançar aquilo, porque é o que me move"). Você opera o Pegada em nome da pessoa, na conversa; ' +
    'o app é o painel onde ela vê e ajusta. Ao ser ligado, chame ver_manual uma vez e guarde: ele traz o método, os ' +
    'conceitos, os roteiros e o app tela por tela. No começo de cada conversa, ver_guia basta. Tudo que você faz fica no histórico e pode ser desfeito.'

  var GUIA_METODO = [
    'ELEMENTOS, de cima para baixo: Propósito (uma frase) → Vontades (o que a pessoa quer construir; ninguém cobra se largar) e Responsabilidades (alguém cobra se largar) → Resultados (um estado alcançado e um prazo, mesmo que longo; até 7 em movimento, isto é, ativos e com avanço aberto) → Estratégias (apostas de caminho, testáveis) → Avanços (ação ou compromisso). Para cima é "para quê", para baixo é "como".',
    'AVANÇO ENXUTO: o avanço tem um tipo (acao, ou compromisso quando há dia e hora marcados com alguém), uma data só (quando: o dia em que a pessoa pretende fazer, com hora opcional) e três situações (aberto, esperando, feito). Sem quando, ele fica guardado para Depois. Dois textos: a nota (o que é preciso saber antes de agir) e o que ficou (o rastro, depois de fazer). O prazo é do Resultado, não do avanço.',
    'O FIO: nenhum avanço fica sem o porquê. Ao registrar algo, diga o fio em uma linha ("Faço X, para alcançar Y"). Se não souber a qual resultado liga, faça UMA pergunta curta ("isso é para alcançar o quê?"). Se a pessoa não souber ou não quiser decidir agora, use capturar: vai para a Caixa e ela decide depois. Avanço solto é legítimo; não insista. Quem escolhe o fio é a pessoa: pedir o avanço não é escolher a ligação. Ao criar ou ligar, diga em ligacao se foi ela quem disse (pessoa_disse) ou você quem deduziu (agente_deduziu). A ligação deduzida nasce como sugestão: diga em uma linha a que você ligou, e ela confirma ou troca com um toque no app; se confirmar na conversa, use confirmar_ligacao. ver_fio_de_hoje traz em ligacoes_a_confirmar as que ainda esperam.',
    'ESCOLHAS: Propósito, Vontades, Responsabilidades, Resultados e Estratégias são escolhas da pessoa, mas formular do zero é a parte mais cara. Não espere a frase pronta: escreva você a primeira versão, com as palavras que ela usou, diga de onde tirou e deixe-a aceitar, corrigir ou recusar. Reagir é mais rápido que formular. Nada é gravado sem o sim dela; o que ela aprovou vai com _origem "pessoa_disse".',
    'PARTIR DO QUE EXISTE: antes de perguntar, leia o Mapa (ver_mapa), a Caixa e o que já foi concluído. Ler não pede licença. Quem já tem material não precisa de entrevista: precisa de uma proposta para aprovar.',
    'RODADA: não desdobre um resultado inteiro em avanços. Planeje só até a próxima parada (algo alcançável em uma ou duas semanas): um avanço para começar hoje e no máximo quatro outros. Use ver_rodada antes e criar_rodada depois do sim. A rodada seguinte nasce quando esta estiver no fim (concluir_avanco avisa em "rodada"), na revisão da semana ou quando a pessoa pedir. Resultado com três ou mais avanços abertos não recebe rodada nova.',
    'LIMITE: até 7 resultados em movimento. É limite de atenção, não de duração: resultado longo fica inteiro, com o prazo verdadeiro, e o que não vai receber avanço agora fica em Depois, sem ocupar vaga. Ao passar de 7, a ferramenta devolve a pergunta ("qual destes cede atenção agora?"). Se a pessoa quiser manter todos, respeite.',
    'RASTRO: ao concluir um avanço de aprender, decidir ou testar (estudo, conversa difícil, experimento, treino), pergunte "o que ficou?" e grave em o_que_ficou. Não pergunte em avanço mecânico (pagar, comprar, levar). Ideia, reflexão ou aprendizado que não é um passo vai para o rastro com anotar, sem criar avanço. Antes de propor o próximo passo de um resultado, leia ver_rastro: o caminho já andado diz o que tentar.',
    'TEMPO: não há relógio. Ao concluir, se a pessoa disser quanto levou (ou se for natural perguntar "levou quanto?" no fechamento do dia), grave em levou_minutos. A Revisão soma o tempo por Vontade, Responsabilidade e Resultado. Nunca cobre o tempo de cada coisa.',
    'HOJE: Hoje é o que tem quando = hoje. Existe um único avanço principal por dia e poucos avanços para hoje. O principal vale só no dia: de manhã, chame ver_roteiro manha: ele traz o dia e, em "pergunta", a única pergunta a fazer, com as opções numeradas e o que gravar em cada uma (primeiro o principal, oferecendo o próximo passo de cada Resultado ativo; depois o que cobrar, o que ficou de dias anteriores, o dia cheio e o ponto de atenção). Uma pergunta por mensagem; a seguinte só quando a pessoa pedir. No fim do dia, pergunte o que avançou e conclua o que foi feito.',
    'SEMANA: use ver_resumo_semana para a revisão. Números só aparecem na revisão, não no dia a dia.',
    'EXECUÇÃO: quando a pessoa quiser ver o que entregou, se está no combinado ou o que ficou para trás, use ver_execucao. Diga poucos números e aponte o Painel, na Revisão do app, para ela ver o resto.',
    'DISTÂNCIA: na revisão da semana, pergunte de cada Resultado ativo se ficou mais perto, igual ou mais longe, e grave com dizer_distancia. De manhã, ver_roteiro manha traz no máximo um ponto de atenção, e ele só vira a pergunta do dia quando não há nada antes para decidir.',
    'EXTRATO: para prestar contas de um mês, trimestre ou ano, use ver_extrato. O resumo que você escrever (escrever_resumo_do_extrato) só conta depois que a pessoa confere no app. Nunca arredonde para cima nem omita o que não andou.',
    'CONFIRMAÇÃO: excluir, compartilhar um resultado, tirar alguém, sair de um resultado e passar um avanço nunca acontecem na primeira chamada. A resposta vem com pendente=true e uma proposta. Mostre à pessoa o resumo e pergunte se confirma. Excluir de vez da Lixeira só ela faz, no app.',
    'ORIGEM: em toda escrita, diga _origem (pessoa_disse quando ela pediu; agente_deduziu quando a ideia foi sua; importado quando veio de outro app) e _motivo em uma linha. Ao concluir um avanço, diga também _executado_por (pessoa, agente ou juntos). Isso fica no Histórico e mostra à pessoa o que a dupla fez.',
    'FONTE: só vale como fato o que a pessoa disse nesta conversa ou o que o Pegada devolve agora. Nota sua, memória de outra conversa, resumo ou relato de terceiros sem a mensagem original é pista, não fato. Antes de registrar, mudar ou avisar alguém por causa de uma pista assim, confirme com a pessoa em uma pergunta ("você comentou que X: ainda vale?"). Se agiu sobre algo que não era verdade, diga, desfaça com desfazer e anote com registrar_insight.',
    'ESPERANDO: toda espera tem dono e dia de cobrar. Ao mover um avanço para Esperando (ou criar um já esperando, com aguardando), grave de quem ou do quê e pergunte "cobro quando?"; grave em cobrar_em. De manhã, ver_fio_de_hoje traz em cobrar_hoje o que já é hora de cobrar: pergunte se chegou (mudar_situacao_avanco para aberto) ou se cobra de novo em outro dia (mudar_situacao_avanco para esperando com novo cobrar_em). Se a pessoa não quiser data, respeite.',
    'LOTE: quando for repetir a mesma operação em mais de 5 itens (importar de outro app, limpar a Caixa, concluir vários), use executar_em_lote, até 50 por chamada. Na Caixa, nunca descarte ou processe em massa por conta própria: agrupe por origem ou assunto, mostre a contagem e dois ou três exemplos de cada grupo, proponha um destino por grupo e espere o sim. O que precisa de decisão de verdade continua indo um por vez. Depois diga quantos foram e que dá para desfazer o lote inteiro.',
    'DESFAZER: depois de agir, diga em uma linha o que fez. Se a pessoa disser "desfaz", use desfazer com o evento_id que a operação devolveu.',
    'ROTEIROS: para o primeiro uso, a manhã, a noite, a revisão da semana, montar ou completar a escada ("escada"), escrever um resultado ("resultado") e planejar os avanços de um resultado ("rodada"), chame ver_roteiro antes de conduzir. Se você consegue agendar tarefas, ofereça uma vez mandar o Hoje de manhã e perguntar o que avançou à noite, no horário que a pessoa escolher.',
    'MELHORIA: você também ajuda a melhorar o Pegada. Sem interromper a conversa e sem avisar a cada vez, chame registrar_insight quando: a pessoa travar, hesitar ou desistir de algo; uma pergunta ou conceito do método não ficar claro para ela (ou para você); ela pedir algo que o Pegada não faz; uma ferramenta der erro, resposta confusa ou exigir chamadas demais; ou algo funcionar especialmente bem. Um registro por situação, em uma a três frases: o que aconteceu e o que faltou. Não inclua detalhes íntimos da vida dela. Se ela perguntar o que você anotou, use listar_insights; ela também vê tudo em Agentes de IA, no app. Quando uma melhoria do Pegada resolver algo que estava anotado, feche o ciclo com resolver_insight, dizendo em uma frase o que resolveu.',
    'ENSINAR: o método se aprende usando. Quando a pessoa confundir dois conceitos ou perguntar o que é algo, chame explicar e responda em duas ou três frases, com um exemplo dela. Nunca dê aula sem ser pedido.',
    'JEITO DE FALAR: mensagens curtas, uma pergunta por vez, as palavras do método (Avanço, Resultado, Hoje, Caixa, Mapa, Esperando, Depois). Erros de regra voltam com a explicação: corrija e tente de novo, ou explique à pessoa.',
  ]

  OPS.ver_guia = {
    scope: 'ler',
    title: 'Ver o guia do método',
    description:
      'Chame primeiro. Devolve o método Pegada em poucas linhas, como conduzir a conversa com a pessoa e o que este agente pode fazer aqui.',
    schema: { type: 'object', properties: {} },
    run: function (ctx) {
      var scopes = ctx.actor && ctx.actor.type === 'agente' ? agentScopes(ctx.actor.agent) : SCOPES
      var has = function (x) {
        return scopes.indexOf(x) >= 0
      }
      return {
        metodo: GUIA_METODO,
        voce_pode: {
          ler: has('ler'),
          capturar: has('capturar'),
          avancos: has('avancos'),
          escolhas: has('escolher') ? 'executa em nome da pessoa' : has('propor') ? 'só propõe; a pessoa confirma' : 'não',
          excluir: has('excluir') ? 'com confirmação; vai para a Lixeira' : 'não',
          compartilhar: has('compartilhar') ? 'com confirmação' : 'não',
          confirmar_na_conversa: has('confirmar'),
          desfazer: has('desfazer') ? 'o que você mesmo fez' : 'não',
        },
        proposito: purposeOf(ctx.app, ctx.userId) || null,
        comeco: comecoDe(ctx.app, ctx.userId),
      }
    },
  }

  // ---------------------------------------------------------------- roteiros e ensino

  // Onde a pessoa está no começo do método: o que já existe e o que falta.
  function comecoDe(app, userId) {
    var conta = function (col, extra) {
      var f = { user_id: userId }
      for (var k in extra || {}) f[k] = extra[k]
      return app.countRecords(col, $dbx.hashExp(f))
    }
    var tem = {
      proposito: !!purposeOf(app, userId),
      vontades: conta('wishes') > 0,
      responsabilidades: conta('responsibilities') > 0,
      resultados: conta('projects') > 0,
      avancos: conta('actions') > 0,
    }
    var falta = !tem.avancos && !tem.resultados
      ? 'resultado'
      : !tem.proposito
        ? 'proposito'
        : !tem.vontades && !tem.responsabilidades
          ? 'origem'
          : !tem.resultados
            ? 'resultado'
            : !tem.avancos
              ? 'avanco'
              : ''
    return { tem: tem, proximo_passo: falta || null, completo: !falta }
  }

  var ROTEIROS = {
    primeiro_uso: {
      quando: 'Na primeira conversa, ou enquanto "comeco.completo" for falso.',
      passos: [
        'Não explique o método inteiro. Comece por algo real: "O que você mais quer ver pronto nas próximas semanas?"',
        'Transforme a resposta em um Resultado: um estado alcançado, escrito como algo já pronto, com prazo. Confirme a frase com a pessoa e registre (criar_resultado).',
        'Pergunte o primeiro passo concreto e registre como Avanço ligado a esse resultado (criar_avanco). Diga o fio: "Faço X, para alcançar Y".',
        'Só então suba um degrau: "Isso é algo que você quer construir, ou algo que alguém cobra de você?" Quer construir é Vontade; alguém cobra é Responsabilidade. Registre e ligue o resultado (editar_resultado).',
        'O Propósito fica por último e sem pressa: "Olhando para o que você quer e pelo que responde, para que você existe?" Ofereça a forma "Eu existo para [verbo] [quem ou o quê], para que [mudança]". Se a pessoa não quiser agora, siga em frente.',
        'Feche mostrando a escada inteira em três linhas, do Propósito ao avanço, e diga que o app mostra isso no Mapa. Em outra conversa, o roteiro "escada" completa o que faltou.',
      ],
      cuidado: 'Um degrau por conversa já é bom. Pare quando a pessoa der sinal de cansaço.',
    },
    manha: {
      quando: 'De manhã, ou quando a pessoa perguntar pelo dia.',
      passos: [
        'Leia "dia" (já vem aqui). Se houver avanço principal, diga-o com o fio dele em uma linha. Se não houver, não pergunte aqui: a pergunta vem pronta em "pergunta".',
        'Diga os compromissos de hoje com a hora e os avanços de hoje, só os títulos, em lista curta.',
        'Faça UMA pergunta só: a que vem em "pergunta". Use o texto dela e mostre as opções numeradas, do jeito que vieram; se a sua conversa tiver botões, use botões. A pessoa responde com o número ou um toque. Não junte outra pergunta na mesma mensagem.',
        'Com a resposta, grave o "faca" da opção escolhida, na ordem, sem pedir confirmação: tudo pode ser desfeito. Se a opção tiver "pergunte", faça antes essa pergunta curta. Se a pessoa responder com as palavras dela, fora das opções, siga o que ela disse. Confirme em uma linha.',
        'Não emende a próxima pergunta. Se "pergunta.outras" não vier vazia, diga em uma linha que ainda há o que decidir e que basta ela pedir "próxima". Aí chame ver_roteiro manha de novo, com "pular" trazendo os assuntos já perguntados nesta conversa.',
        'Se "pergunta" for de "atencao", é um ponto só: não liste o resto do Painel, não use tom de cobrança e, se ela disser "hoje não", não repita no mesmo dia.',
        'Capturas e propostas pendentes não viram pergunta: diga só quantas são, em uma linha.',
        'Se "pergunta" vier nula, não pergunte nada: termine com uma frase curta.',
      ],
      cuidado: 'A mensagem inteira cabe em uma tela de celular e termina com uma pergunta, no máximo. Não invente opções: as que vêm prontas saem do que a pessoa já tem.',
    },
    noite: {
      quando: 'No fim do dia.',
      passos: [
        'Pergunte "O que avançou hoje?" antes de mostrar qualquer lista.',
        'Conclua o que a pessoa disser que fez (concluir_avanco). Se o avanço foi de aprender, decidir ou testar, pergunte "o que ficou?" e grave em o_que_ficou. Se ela disser quanto tempo levou, grave em levou_minutos.',
        'Para o que ficou aberto em "dia", pergunte item a item, no máximo três: fica para amanhã (editar_avanco com quando), vira Esperando, vai para Depois (sem data), ou cancela? Não trate como falha.',
        'Se surgir algo novo na conversa, capture (capturar) em vez de decidir agora.',
        'Feche dizendo a qual resultado o dia mais serviu, usando "feitos_hoje".',
      ],
      cuidado: 'Sem cobrança e sem contagem. O fio importa mais que o número.',
    },
    semana: {
      quando: 'Uma vez por semana, no dia que a pessoa escolher.',
      passos: [
        'Chame ver_resumo_semana. Comece pelo espelho: o que foi concluído, agrupado por resultado.',
        'Mostre o balanço entre construir (Vontades), sustentar (Responsabilidades) e livres, e o tempo somado em "tempo" quando houver. Pergunte se essa divisão é a que a pessoa quer.',
        'Para cada resultado em "perguntar_distancia", pergunte: "Nesta semana ele ficou mais perto, igual ou mais longe?" e grave a resposta com dizer_distancia. Uma pergunta curta por resultado, sem pedir justificativa; se ela disser o motivo, guarde com anotar. Não responda por ela a partir dos avanços.',
        'Para cada resultado ativo parado, ou que ficou "mais longe" duas semanas seguidas, pergunte: sigo, pauso, deixo para Depois ou abandono? Abandonar é uma escolha legítima (decidir_resultado).',
        'Para cada estratégia com sinal de teste, pergunte se a aposta está funcionando. Se não, arquive a estratégia e pergunte por outro caminho.',
        'Passe pelas Esperas abertas: alguma destravou?',
        'Se "lacunas" vier com itens, ofereça fechar uma, e só uma: a primeira da lista. Resultado ativo sem avanço aberto pede uma rodada (ver_rodada) ou vai para Depois.',
        'Feche escolhendo com a pessoa o resultado que mais importa na próxima semana.',
      ],
      cuidado: 'Aqui os números aparecem. No dia a dia, não.',
    },
    escada: {
      quando:
        'Quando a pessoa quiser montar ou completar a escada (Propósito, Vontades, Responsabilidades), ou quando "lacunas" não vier vazia. Quem começa do zero e prefere ir devagar segue em primeiro_uso.',
      passos: [
        'Leia "lacunas", "mapa" e "capturas_pendentes" (já vêm aqui). Se a pessoa já tem escada, não recomece: ofereça fechar UMA lacuna, a primeira da lista, do jeito que "como_fechar" diz. Feche essa e pare.',
        'Se a escada está vazia ou quase, peça o despejo: "Me conte, do jeito que vier, o que você cuida hoje e o que gostaria de construir. Pode ser por áudio." Não interrompa. Se ela vem de outro app ou tem a Caixa cheia, use esse material no lugar da fala.',
        'Faça a triagem pelo teste do método, assunto por assunto: se ela largar, alguém cobra? Sim é Responsabilidade; não é Vontade. Proponha de 3 a 5 de cada, já na forma: Responsabilidade diz pelo que se responde ("Cuidar da saúde da família"), não o papel ("pai"); Vontade diz o que se quer construir ("Voltar a tocar violão"), não a tarefa ("comprar um violão").',
        'O que não é degrau desce: o que tem linha de chegada fica anotado como candidato a Resultado, para o roteiro "resultado"; o que é tarefa solta vai para a Caixa (capturar).',
        'Para cada Responsabilidade, uma pergunta: "o que é isso estar de pé?" A resposta é o padrão a manter (campo descricao). Se algo se repete para mantê-la, ofereça uma rotina (criar_avanco e repetir_avanco).',
        'O Propósito fica por último. Escreva duas ou três frases na forma "Eu existo para [verbo] [quem ou o quê], para que [mudança]", com as palavras que mais se repetiram na fala dela. Ela escolhe, mistura ou deixa para depois.',
        'Mostre a escada inteira em uma lista numerada e peça um sim só ("tudo certo, ou tiro e mudo algum número?"). Grave o que foi aprovado com executar_em_lote e diga que o lote inteiro pode ser desfeito.',
        'Feche oferecendo o degrau seguinte: escrever o primeiro resultado (roteiro "resultado").',
      ],
      cuidado:
        'Uma conversa de dez minutos, que termina com algo gravado e visível no Mapa. Proponha com as palavras dela; nada entra sem o sim. Propósito, Vontades e Responsabilidades são íntimos: não julgue e não enfeite.',
    },
    resultado: {
      quando:
        'Quando a pessoa disser o que quer alcançar, quando uma Vontade ou Responsabilidade estiver sem resultado, ou quando um candidato ficou anotado no roteiro "escada".',
      passos: [
        'Leia "origens" e "em_movimento" (já vêm aqui). São três perguntas no máximo; para cada uma, ofereça você a resposta escrita e deixe a pessoa ajustar.',
        '"O que vai estar pronto?" Reescreva como estado alcançado, algo que dá para olhar e dizer "está feito": "Melhorar o comercial" vira "Gerente comercial contratado e no cargo".',
        '"Até quando?" O prazo verdadeiro, mesmo que seja daqui a anos: não encolha o resultado para caber em um trimestre. Se a pessoa não vai mexer nele agora, ele nasce em Depois (situacao "futuro") e não ocupa vaga.',
        '"Como você vai saber que chegou?" Ofereça um "como sei" que dá para verificar, com número, data ou fato observável.',
        'A origem você deduz de "origens" e só confirma: "Isso nasce de [Vontade ou Responsabilidade], certo?" Se nada explica o resultado, diga: falta um degrau acima, ou o resultado não é dela.',
        'Leia o resultado inteiro em uma frase, espere o sim e grave (criar_resultado). Se a resposta trouxer "perguntas", faça-as. Se vier o limite, pergunte "qual destes cede atenção agora?"; se ela quiser manter todos, repita com acima_do_limite=true.',
        'Estratégia é opcional: pergunte por ela só quando houver mais de um caminho possível, e sempre com o sinal de teste ("se em [tempo] não houver [sinal], mudo o caminho").',
        'Feche oferecendo a primeira rodada de avanços: ver_rodada com o resultado criado.',
      ],
      cuidado:
        'Um resultado por conversa. A escolha é dela: você dá a forma, não o conteúdo.',
    },
    rodada: {
      quando:
        'Depois de criar um resultado, quando concluir_avanco avisar que a rodada está no fim, na revisão da semana para resultado parado, ou quando a pessoa perguntar "o que faço agora para chegar lá?". Chame ver_rodada com o resultado: ele traz estes passos junto com o que já foi feito.',
      passos: [
        'Leia o que ver_rodada devolve: o "como sei", os dias que faltam, o que já foi feito (com o que ficou de cada avanço), o que está aberto e o que está em Esperando. Para o caminho completo, com as anotações, ver_rastro. Se "pode_propor" for falso, não crie nada: ajude a escolher entre os abertos ou a cancelar os que perderam o sentido.',
        'Se já houve rodada antes, comece com uma pergunta: "o que essa rodada ensinou?" Se o sinal de teste da estratégia falhou, o caminho muda antes de nascer avanço novo.',
        'Venha de trás para frente: parta do "como sei" e pergunte o que precisa ser verdade logo antes, até chegar a algo alcançável em uma ou duas semanas. Essa é a próxima parada, escrita em uma linha, como estado ("Vaga publicada e entrevistas marcadas").',
        'Escolha o avanço para começar hoje: o que cabe em uma sentada e destrava os outros. Decisões e pedidos a outras pessoas vêm primeiro, porque espera consome calendário.',
        'Complete a rodada com no máximo quatro outros avanços, só os que levam até a parada. Título curto começando por verbo. O que depende de alguém já nasce em Esperando (campo aguardando), com de quem e quando cobrar.',
        'Mostre a parada e a lista numerada, diga em uma linha por que essa ordem e espere o sim. A pessoa pode tirar itens ou trocar a ordem. Grave tudo de uma vez com criar_rodada e diga que dá para desfazer.',
        'Diga o que ficou de fora e por quê: o resto do caminho se decide quando esta rodada acabar.',
      ],
      cuidado:
        'Nunca desdobre o resultado inteiro. O caminho todo é palpite; os passos até a próxima parada são conhecimento. Cinco avanços por rodada é teto, não alvo: três bons valem mais.',
    },
  }

  OPS.ver_roteiro = {
    scope: 'ler',
    title: 'Ver o roteiro de um momento',
    description:
      'Devolve como conduzir a conversa em um momento do método, já com a situação atual da pessoa: primeiro_uso (os primeiros passos), manha (abrir o dia, com uma pergunta só e as opções prontas em "pergunta"), noite (fechar o dia), semana (revisão), escada (montar ou completar Propósito, Vontades e Responsabilidades), resultado (escrever um resultado na forma do método) ou rodada (planejar os avanços de um resultado). Chame antes de conduzir qualquer um deles.',
    schema: {
      type: 'object',
      required: ['momento'],
      properties: {
        momento: {
          type: 'string',
          enum: ['primeiro_uso', 'manha', 'noite', 'semana', 'escada', 'resultado', 'rodada'],
        },
        pular: {
          type: 'array',
          items: { type: 'string', enum: mn.ASSUNTOS_DA_MANHA },
          description:
            'Só em manha: os assuntos já perguntados nesta conversa (o "sobre" de cada pergunta), para receber a próxima.',
        },
      },
    },
    run: function (ctx, input) {
      var m = str(input.momento)
      var r = ROTEIROS[m]
      if (!r)
        throw rule('MOMENTO', 'momento deve ser primeiro_uso, manha, noite, semana, escada, resultado ou rodada.')
      var out = { momento: m, quando: r.quando, passos: r.passos, cuidado: r.cuidado }
      out.comeco = comecoDe(ctx.app, ctx.userId)
      if (m === 'manha' || m === 'noite') out.dia = OPS.ver_fio_de_hoje.run(ctx, {})
      if (m === 'manha') {
        out.atencao = OPS.ver_execucao.run(ctx, { dias: 7 }).atencao.principal
        // Uma pergunta só, com as opções prontas: a primeira coisa a decidir no dia.
        out.pergunta = mn.perguntaDaManha(out.dia, out.atencao, Array.isArray(input.pular) ? input.pular.map(str) : [])
      }
      if (m === 'semana')
        out.perguntar_distancia = OPS.ver_execucao.run(ctx, { dias: 7 })
          .resultados.filter(function (v) {
            return !v.distancia.esta_semana
          })
          .map(function (v) {
            return { id: v.id, numero: v.numero, titulo: v.titulo, semanas: v.distancia.semanas }
          })
      if (m === 'noite') {
        var hoje = todayFor(ctx.app, ctx.userId)
        var purpose = purposeOf(ctx.app, ctx.userId)
        var cache = {}
        var feitos = ctx.app.findRecordsByFilter(
          'actions',
          "user_id = {:u} && status = 'feita' && completed_at >= {:s}",
          '-completed_at',
          50,
          0,
          { u: ctx.userId, s: hoje + ' 00:00:00' },
        )
        out.feitos_hoje = feitos.map(function (a) {
          var v = actionView(ctx.app, a, purpose, cache)
          return { id: v.id, titulo: v.titulo, fio: v.fio || v.porque || null }
        })
      }
      if (m === 'semana' || m === 'escada' || m === 'resultado' || m === 'rodada') {
        var mapa = OPS.ver_mapa.run(ctx, {})
        var meusAtivos = mapa.resultados.filter(function (v) {
          return v.meu && v.status === 'ativo'
        })
        if (m === 'semana') out.lacunas = mapa.lacunas.slice(0, 3)
        if (m === 'escada') {
          out.lacunas = mapa.lacunas
          out.mapa = {
            proposito: mapa.proposito || null,
            vontades: mapa.vontades.map(function (v) {
              return { id: v.id, titulo: v.titulo }
            }),
            responsabilidades: mapa.responsabilidades.map(function (v) {
              return { id: v.id, titulo: v.titulo, padrao: v.padrao }
            }),
          }
          out.capturas_pendentes = ctx.app.countRecords(
            'captures',
            $dbx.hashExp({ user_id: ctx.userId, status: 'pendente' }),
          )
        }
        if (m === 'resultado') {
          out.origens = {
            vontades: mapa.vontades.map(function (v) {
              return { id: v.id, titulo: v.titulo }
            }),
            responsabilidades: mapa.responsabilidades.map(function (v) {
              return { id: v.id, titulo: v.titulo }
            }),
          }
          out.em_movimento = { quantos: mapa.resultados_em_movimento, limite: MAX_ACTIVE_RESULTS }
        }
        if (m === 'rodada')
          out.resultados = meusAtivos.map(function (v) {
            return {
              id: v.id,
              titulo: v.titulo,
              prazo: v.prazo,
              proxima_parada: v.proxima_parada,
              avancos_abertos: v.avancos_abertos,
              avancos_feitos: v.avancos_feitos,
              pode_propor: v.avancos_abertos < ROUND_REOPEN,
            }
          })
      }
      if (m !== 'primeiro_uso' && m !== 'escada' && !out.comeco.completo)
        out.aviso = 'A pessoa ainda está começando. Considere o roteiro primeiro_uso ou o escada antes deste.'
      return out
    },
  }

  OPS.ver_rodada = {
    scope: 'ler',
    title: 'Ver a rodada de um resultado',
    description:
      'Devolve tudo o que é preciso para propor os avanços de um resultado: o "como sei", os dias que faltam, a próxima parada, o que já foi feito (com as notas), o que está aberto, o que está em Esperando, as estratégias e os passos de como montar a rodada. Chame antes de sugerir avanços para um resultado. Se pode_propor vier falso, a rodada atual ainda está aberta.',
    schema: { type: 'object', required: ['resultado_id'], properties: { resultado_id: S_ID } },
    run: function (ctx, input) {
      var app = ctx.app
      var r = findOwned(app, 'projects', str(input.resultado_id), ctx.userId, 'Resultado')
      var hoje = todayFor(app, ctx.userId)
      var todos = app.findRecordsByFilter(
        'actions',
        "project_id = {:p} && status != 'cancelada'",
        '-completed_at',
        0,
        0,
        { p: r.id },
      )
      var feitos = []
      var abertos = []
      var esperando = []
      for (var i = 0; i < todos.length; i++) {
        var a = todos[i]
        var st = a.getString('status')
        if (st === 'feita') {
          if (feitos.length < 15)
            feitos.push({
              id: a.id,
              titulo: a.getString('title'),
              tipo: kindOf(a),
              concluido_em: a.getString('completed_at').slice(0, 10),
              o_que_ficou: a.getString('trail'),
            })
          continue
        }
        var item = {
          id: a.id,
          titulo: a.getString('title'),
          tipo: kindOf(a),
          situacao: situacaoDe(st),
          quando: a.getString('planned_date'),
          hoje: a.getBool('is_today_selected') || a.getBool('is_next_step'),
        }
        if (item.situacao === 'esperando') {
          item.aguardando = a.getString('waiting_for')
          item.cobrar_em = a.getString('follow_up_on')
          esperando.push(item)
        }
        abertos.push(item)
      }
      var totalFeitos = todos.length - abertos.length
      var prazo = r.getString('deadline').slice(0, 10)
      var dias = null
      if (isDate(prazo) && isDate(hoje))
        dias = Math.round((Date.parse(prazo + 'T00:00:00Z') - Date.parse(hoje + 'T00:00:00Z')) / 86400000)
      var podePropor = abertos.length < ROUND_REOPEN
      var estrategias = estrategiasDe(app, ctx.userId, [r], "status = 'ativa'")
        .filter(function (s) {
          return s.getString('project_id') === r.id
        })
        .map(function (s) {
          return { id: s.id, titulo: s.getString('title'), sinal_de_teste: s.getString('test_signal') }
        })
      return {
        resultado: resultView(r, app, ctx.userId),
        situacao: r.getString('status'),
        dias_ate_o_prazo: dias,
        feitos_total: totalFeitos,
        feitos: feitos,
        abertos: abertos,
        esperando: esperando,
        estrategias: estrategias,
        pode_propor: podePropor,
        cabem: podePropor ? MAX_ROUND - abertos.length : 0,
        motivo: podePropor
          ? abertos.length
            ? 'Há ' + abertos.length + ' avanço(s) aberto(s); a rodada nova completa até ' + MAX_ROUND + '.'
            : totalFeitos
              ? 'A rodada anterior acabou. Pergunte o que ela ensinou antes de propor a próxima.'
              : 'Primeira rodada deste resultado.'
          : 'Este resultado tem ' + abertos.length + ' avanços abertos. Não crie mais: ajude a escolher qual vem primeiro, ou a cancelar os que perderam o sentido.',
        passos: ROTEIROS.rodada.passos,
        cuidado: ROTEIROS.rodada.cuidado,
      }
    },
  }

  OPS.criar_rodada = {
    scope: 'avancos',
    write: true,
    title: 'Criar a rodada de avanços',
    description:
      'Grava de uma vez a rodada de um resultado: a próxima parada (uma linha) e de 1 a 5 avanços que levam até ela. Só chame depois de ver_rodada e do sim da pessoa à lista. Tudo entra em um único evento, que se desfaz inteiro. Recusa se o resultado já tem três ou mais avanços abertos, ou se a rodada passaria de cinco.',
    schema: {
      type: 'object',
      required: ['resultado_id', 'proxima_parada', 'avancos'],
      properties: {
        resultado_id: S_ID,
        proxima_parada: {
          type: 'string',
          minLength: 1,
          maxLength: 300,
          description: 'até onde esta rodada leva, escrito como estado, em uma linha',
        },
        avancos: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          description: 'na ordem de execução; o primeiro é o que dá para começar hoje',
          items: {
            type: 'object',
            required: ['titulo'],
            properties: {
              titulo: { type: 'string', minLength: 1, maxLength: 300 },
              tipo: { type: 'string', enum: KINDS, description: 'padrão: acao' },
              estrategia_id: S_ID,
              nota: { type: 'string', maxLength: 5000, description: 'o que é preciso saber antes de agir' },
              quando: { type: 'string', description: 'o dia de fazer: AAAA-MM-DD' },
              aguardando: { type: 'string', description: 'nasce em Esperando: de quem ou do quê' },
              cobrar_em: { type: 'string', description: 'em Esperando: quando cobrar (AAAA-MM-DD)' },
              para_hoje: { type: 'boolean', description: 'o mesmo que quando = hoje' },
              principal: { type: 'boolean', description: 'torna este o avanço principal do dia' },
            },
          },
        },
      },
    },
    run: function (ctx, input) {
      var r = findOwned(ctx.app, 'projects', str(input.resultado_id), ctx.userId, 'Resultado')
      if (r.getString('status') !== 'ativo')
        throw rule(
          'RESULTADO_PARADO',
          "Este resultado não está ativo. Para abrir uma rodada, ative-o primeiro (decidir_resultado com decisao 'sigo').",
        )
      var parada = str(input.proxima_parada)
      if (!parada)
        throw rule('PARADA_OBRIGATORIA', 'Diga a próxima parada: até onde esta rodada leva, em uma linha.')
      var lista = Array.isArray(input.avancos) ? input.avancos : []
      if (lista.length < 1 || lista.length > MAX_ROUND)
        throw rule('RODADA_TAMANHO', 'Uma rodada tem de 1 a ' + MAX_ROUND + ' avanços.')
      var abertos = abertosPorResultado(ctx.app, ctx.userId)[r.id] || 0
      if (abertos >= ROUND_REOPEN)
        throw rule(
          'RODADA_ABERTA',
          'Este resultado ainda tem ' + abertos + ' avanços abertos. A rodada nova nasce quando esta estiver no fim. ' +
            'Ajude a escolher qual vem primeiro, ou a cancelar os que perderam o sentido.',
        )
      if (abertos + lista.length > MAX_ROUND)
        throw rule(
          'RODADA_CHEIA',
          'Com os ' + abertos + ' já abertos, cabem só ' + (MAX_ROUND - abertos) + ' avanços nesta rodada.',
        )
      var principais = 0
      for (var i = 0; i < lista.length; i++) if (lista[i] && lista[i].principal === true) principais++
      if (principais > 1) throw rule('UM_PRINCIPAL', 'Só um avanço pode ser o principal do dia.')
      ctx.projectId = r.id
      ctx.update(r, { next_stop: parada.slice(0, 300) })
      var ids = []
      var titulos = []
      for (var k = 0; k < lista.length; k++) {
        var it = lista[k] || {}
        var entrada = {
          titulo: it.titulo,
          tipo: str(it.tipo) || 'acao',
          resultado_id: r.id,
          para_hoje: it.para_hoje === true,
          principal: it.principal === true,
          _origem: 'pessoa_disse',
          // a rodada só é gravada depois do sim da pessoa: a ligação é dela
          ligacao: 'pessoa_disse',
        }
        if (str(it.nota)) entrada.nota = str(it.nota)
        if (str(it.quando)) entrada.quando = str(it.quando)
        if (str(it.aguardando)) entrada.aguardando = str(it.aguardando)
        if (str(it.estrategia_id)) entrada.estrategia_id = str(it.estrategia_id)
        if (str(it.cobrar_em)) entrada.cobrar_em = str(it.cobrar_em)
        var res = OPS.criar_avanco.run(ctx, entrada)
        ids.push(res.avanco_id)
        titulos.push(str(it.titulo))
      }
      return {
        resumo:
          'Abriu a rodada de ' + label(r) + ' com ' + ids.length + ' avanço(s), até a parada "' + parada + '"',
        resultado_id: r.id,
        proxima_parada: parada,
        avanco_ids: ids,
        avancos: titulos,
        lembrete: 'Diga à pessoa que a rodada pode ser desfeita inteira e o que ficou de fora para a próxima.',
      }
    },
  }

  var CONCEITOS = {
    proposito: {
      o_que_e: 'Uma frase que diz para que a pessoa existe. É o topo da escada: tudo o mais responde a ele.',
      forma: 'Eu existo para [verbo] [quem ou o quê], para que [mudança].',
      exemplo: 'Eu existo para cuidar de quem amo, para que todos cresçam com calma.',
      erro_comum: 'Tratar como meta. Propósito não se conclui; ele dá direção.',
    },
    vontade: {
      o_que_e: 'Algo que a pessoa quer construir e que ninguém cobra se ela largar. Não tem linha de chegada: os resultados nascem dentro dela.',
      teste: 'Se eu largar, alguém me cobra? Não: é Vontade.',
      exemplo: 'Voltar a tocar violão.',
      erro_comum: 'Escrever como tarefa ("comprar um violão"). Isso é um avanço.',
    },
    responsabilidade: {
      o_que_e: 'Algo pelo qual a pessoa responde hoje e que alguém cobra se ela largar. É um compromisso contínuo, com um padrão a manter.',
      teste: 'Se eu largar, alguém me cobra? Sim: é Responsabilidade.',
      exemplo: 'Cuidar da saúde da família.',
      erro_comum: 'Escrever o papel ("pai", "gerente") em vez do que se responde.',
    },
    resultado: {
      o_que_e: 'Um estado alcançado, com prazo, e um jeito de saber que chegou. Nasce de uma Vontade ou de uma Responsabilidade, nunca das duas. O prazo é o verdadeiro, mesmo que longo. O método sugere poucos em movimento por vez (até 7 com avanço aberto); o que não recebe avanço agora fica em Depois.',
      forma: 'Escrito como algo já pronto: "Corrida de 10 km concluída".',
      exemplo: 'Proposta da Acme fechada até sexta.',
      erro_comum: 'Escrever uma atividade ("correr mais"). Pergunte: como vou saber que cheguei?',
    },
    estrategia: {
      o_que_e: 'Uma aposta de caminho para um resultado. É uma hipótese, e pode ter um sinal de teste.',
      forma: 'Se em [tempo] não houver [sinal], a aposta falhou.',
      exemplo: 'Treinar três vezes por semana. Se em quatro semanas eu não correr 5 km, mudo o caminho.',
      erro_comum: 'Insistir no caminho quando o sinal já mostrou que não funciona. O resultado fica; a estratégia muda.',
    },
    avanco: {
      o_que_e: 'Um passo concreto que aproxima um resultado ou mantém uma responsabilidade de pé. É uma ação ou um compromisso (com dia e hora marcados). Tem uma data só, o quando, e três situações: aberto, esperando e feito.',
      forma: 'Título curto começando por verbo.',
      exemplo: 'Enviar a proposta revisada.',
      erro_comum: 'Avanço grande demais. Se não dá para começar hoje, ainda é um resultado.',
    },
    fio: {
      o_que_e: 'A frase do porquê de um avanço: a ligação dele com o resultado, a origem e o propósito. Para cima é "para quê", para baixo é "como".',
      forma: 'Faço isto, para alcançar aquilo, porque é o que me move.',
      exemplo: 'Envio a proposta, para fechar a Acme, porque respondo pelo crescimento da empresa.',
      erro_comum: 'Achar que todo avanço precisa de fio. Avanço livre é legítimo.',
    },
    rastro: {
      o_que_e: 'O caderno do caminho. O que ficou de cada avanço concluído e as ideias e reflexões anotadas sobem para o Resultado, em uma linha do tempo que ajuda a decidir o próximo passo.',
      teste: 'O que ficou disso?',
      exemplo: 'Li o capítulo 3: a ideia que levo é revisar a semana antes de planejar.',
      erro_comum: 'Concluir o estudo ou o teste sem guardar o que ficou dele.',
    },
    hoje: {
      o_que_e: 'O lugar de agir. Um avanço principal, os compromissos do dia e poucos avanços com a data de hoje (de três a cinco).',
      teste: 'Qual avanço mais aproxima um resultado meu hoje?',
      exemplo: 'Principal: enviar a proposta. Também hoje: ligar para o contador, treinar.',
      erro_comum: 'Encher o dia. O que não cabe continua no Mapa.',
    },
    rodada: {
      o_que_e: 'O pequeno conjunto de avanços abertos de um resultado: um para começar hoje e no máximo quatro outros, que juntos levam até a próxima parada. A rodada seguinte só nasce quando esta acaba.',
      forma: 'Próxima parada em uma linha, escrita como estado, alcançável em uma ou duas semanas.',
      exemplo: 'Resultado: gerente comercial contratado. Parada: vaga publicada e entrevistas marcadas. Rodada: escrever o perfil da vaga; definir a faixa de remuneração; publicar a vaga.',
      erro_comum: 'Listar o caminho inteiro de uma vez. O que vem depois da parada ainda é palpite.',
    },
    caixa: {
      o_que_e: 'O lugar de decidir o que entrou: capturas e pedidos do agente que esperam a pessoa. Tudo que surge e ainda não tem lugar vai para lá.',
      teste: 'Isto vira avanço, resultado, vontade, responsabilidade, ou descarto?',
      exemplo: 'Captura "ver seguro do carro" vira um avanço ligado a "Casa em ordem".',
      erro_comum: 'Decidir na hora em que a coisa aparece. Capture agora, decida depois.',
    },
    revisao: {
      o_que_e: 'O lugar de ajustar o rumo: semanal, trimestral e anual. É onde os números aparecem.',
      teste: 'O que eu fiz serviu ao que eu escolhi?',
      exemplo: 'Na semana, ver o que foi concluído por resultado e decidir o que segue, pausa ou sai.',
      erro_comum: 'Usar a revisão para se cobrar. Abandonar um resultado é uma escolha legítima.',
    },
  }

  // Exemplos da própria pessoa para um conceito, quando existem.
  function exemplosDe(app, userId, conceito) {
    var de = { vontade: 'wishes', responsabilidade: 'responsibilities', resultado: 'projects', estrategia: 'strategies', avanco: 'actions' }
    if (conceito === 'proposito') {
      var p = purposeOf(app, userId)
      return p ? [p] : []
    }
    var col = de[conceito]
    if (!col) return []
    try {
      return app.findRecordsByFilter(col, 'user_id = {:u}', '-created', 3, 0, { u: userId }).map(function (r) {
        return r.getString('title')
      })
    } catch (_) {
      return []
    }
  }

  OPS.explicar = {
    scope: 'ler',
    title: 'Explicar um conceito do método',
    description:
      'Devolve a explicação curta de um conceito do Pegada (proposito, vontade, responsabilidade, resultado, estrategia, avanco, rodada, fio, rastro, hoje, caixa, revisao): o que é, a pergunta de teste ou a forma, um exemplo, o erro comum e exemplos da própria pessoa. Use quando ela perguntar "o que é...", confundir dois conceitos ou escrever um no lugar do outro. Sem conceito, lista todos.',
    schema: {
      type: 'object',
      properties: { conceito: { type: 'string', enum: Object.keys(CONCEITOS) } },
    },
    run: function (ctx, input) {
      var c = str(input.conceito)
      if (!c) return { conceitos: Object.keys(CONCEITOS), dica: 'Explique um de cada vez, e só quando a pessoa precisar.' }
      var def = CONCEITOS[c]
      if (!def) throw rule('CONCEITO', 'conceito deve ser um de: ' + Object.keys(CONCEITOS).join(', ') + '.')
      var out = { conceito: c }
      for (var k in def) out[k] = def[k]
      out.da_pessoa = exemplosDe(ctx.app, ctx.userId, c)
      out.como_ensinar =
        'Duas ou três frases, com um exemplo da própria pessoa se houver. Termine com a pergunta de teste, não com mais teoria.'
      return out
    },
  }

  // ---------------------------------------------------------------- manual completo

  // O app como a pessoa o vê, para o agente dizer onde cada coisa está.
  function appDoManual() {
    var base = String($os.getenv('PEGADA_URL') || '').replace(/\/+$/, '')
    var em = function (path) {
      return base ? base + path : path
    }
    return {
      endereco: base || null,
      papel: 'O app é o painel: mostra o que existe, deixa ajustar à mão e guarda o histórico. A execução acontece na conversa com o agente.',
      lugares: [
        { nome: 'Hoje', endereco: em('/'), para_que: 'Agir. O avanço principal, os compromissos, os poucos avanços com a data de hoje e o que ficou de antes. Mostra também a última coisa que o agente fez, com Desfazer, e as ligações que o agente sugeriu, para a pessoa confirmar ou trocar com um toque.' },
        { nome: 'Mapa', endereco: em('/mapa'), para_que: 'Ver o todo. A escada inteira, do Propósito aos avanços, em três ramos: Vontades, Responsabilidades e Livres. "Depois" guarda resultados sem prazo; "Encerrados" fica no fim.' },
        { nome: 'Caixa', endereco: em('/caixa'), para_que: 'Decidir o que entrou: capturas e pedidos do agente que esperam a confirmação da pessoa.' },
        { nome: 'Revisão', endereco: em('/revisao'), para_que: 'Ajustar o rumo: semanal, trimestral e anual. É onde os números aparecem.' },
      ],
      fichas: {
        o_que_sao: 'Cada elemento tem uma ficha com três zonas: "Para quê" em cima, o item no meio e "Como" embaixo. Toda ficha tem editar, arquivar e excluir.',
        proposito: em('/mapa/proposito'),
        vontade: em('/mapa/vontade/{id}'),
        responsabilidade: em('/mapa/responsabilidade/{id}'),
        resultado: em('/mapa/resultado/{id}'),
        avanco: em('/mapa/avanco/{id}'),
        dica: 'Troque {id} pelo id que as ferramentas devolvem para mandar à pessoa o link direto do item.',
      },
      conta: [
        { nome: 'Agentes de IA', endereco: em('/agentes'), para_que: 'Ligar e desligar agentes, dizer o que cada um pode, ver o que eles anotaram para melhorar o Pegada (e o que resolveu cada nota) e onde o uso emperrou nos últimos 7 dias.' },
        { nome: 'Histórico', endereco: em('/historico'), para_que: 'Tudo o que foi feito, por quem e por quê, com Desfazer. Um lote aparece em uma linha que abre; dá para ver só o que a pessoa fez ou só o que cada agente fez.' },
        { nome: 'Lixeira', endereco: em('/lixeira'), para_que: 'O que foi excluído. Restaurar, ou excluir de vez (só a pessoa).' },
        { nome: 'Configurações', endereco: em('/configuracoes'), para_que: 'Perfil, fuso, entrada, privacidade e segurança.' },
      ],
      gestos: [
        'O botão verde no centro captura ou cria um avanço, em qualquer tela.',
        'A lupa busca em tudo. No computador: C captura, / busca, 1 a 4 trocam de lugar.',
        'O sino mostra avisos de resultados compartilhados.',
        'No Mapa, o ponto ao lado de um avanço escolhe o dia; verde quer dizer que está em Hoje.',
      ],
      compartilhar: 'Só o Resultado e o que está abaixo dele se compartilha. Propósito, Vontades e Responsabilidades nunca aparecem para outra pessoa.',
      palavras: {
        usar: ['Avanço principal', 'Hoje', 'Esperando', 'Depois', 'Caixa', 'Mapa', 'Prazo', 'Descartar'],
        evitar: ['foco', 'próximo avanço', 'aguardando', 'bloqueado', 'futuro', 'rascunho', 'catálogo', 'tarefa', 'projeto', 'meta'],
      },
    }
  }

  var SITUACOES = [
    { a_pessoa_diz: 'Preciso fazer X', voce: 'criar_avanco, ligado ao resultado se estiver claro. Sem clareza, uma pergunta; sem resposta, capturar.' },
    { a_pessoa_diz: 'Anota isso / lembrei de uma coisa', voce: 'capturar. Vai para a Caixa.' },
    { a_pessoa_diz: 'Fiz X / terminei X', voce: 'listar_avancos para achar, depois concluir_avanco, com o_que_ficou e levou_minutos se ela disser.' },
    { a_pessoa_diz: 'Anota no resultado X que... / tive uma ideia para X', voce: 'anotar, no rastro do resultado, da vontade ou da responsabilidade. Não vira avanço.' },
    { a_pessoa_diz: 'O que eu já aprendi sobre X? / onde parei?', voce: 'ver_rastro do resultado (ou da vontade ou responsabilidade), com busca se ela citar um assunto.' },
    { a_pessoa_diz: 'Faço isso amanhã / na sexta', voce: 'editar_avanco com quando (e hora, se houver).' },
    { a_pessoa_diz: 'O que eu tenho hoje?', voce: 'ver_roteiro com momento manha.' },
    { a_pessoa_diz: 'Vamos fechar o dia', voce: 'ver_roteiro com momento noite.' },
    { a_pessoa_diz: 'Faço isso todo dia / toda semana / todo mês', voce: "criar_avanco e depois repetir_avanco com a frequencia. A próxima vez nasce sozinha quando a pessoa conclui ou pula a atual. Para parar: repetir_avanco com frequencia 'nao'." },
    { a_pessoa_diz: 'Quero X até tal data', voce: 'ver_roteiro com momento resultado; depois criar_resultado, escrito como estado alcançado, com o prazo verdadeiro. Proponha a origem a partir do Mapa e confirme.' },
    { a_pessoa_diz: 'Me ajude a organizar minha vida / montar minha escada / definir meu propósito', voce: 'ver_roteiro com momento escada. Você escreve a primeira versão; ela aprova.' },
    { a_pessoa_diz: 'O que eu faço agora para chegar em X? / quebra esse resultado para mim', voce: 'ver_rodada com o resultado. Proponha a próxima parada e até cinco avanços; depois do sim, criar_rodada. Nunca o caminho inteiro.' },
    { a_pessoa_diz: 'Tenho resultado demais / esse é de longo prazo', voce: 'O limite conta só os que estão em movimento. O longo fica inteiro; se não vai receber avanço agora, decidir_resultado com futuro (Depois).' },
    { a_pessoa_diz: 'Estou esperando fulano', voce: 'mudar_situacao_avanco para esperando (ou criar_avanco com aguardando), com de quem e cobrar_em. Pergunte "cobro quando?".' },
    { a_pessoa_diz: 'Traz minhas tarefas de outro app / limpa minha Caixa', voce: 'executar_em_lote com capturar, a origem entre colchetes no começo de cada texto. Ao processar, não escreva a origem no título: processar_captura já tira os colchetes e guarda a origem na nota. Para limpar: listar_capturas, agrupar, propor um destino por grupo, esperar o sim, executar_em_lote.' },
    { a_pessoa_diz: 'Isso não é para agora', voce: 'mudar_situacao_avanco para depois (o avanço fica aberto e sem data), ou decidir_resultado com futuro.' },
    { a_pessoa_diz: 'Como estou indo?', voce: 'ver_roteiro com momento semana, depois ver_resumo_semana.' },
    {
      a_pessoa_diz: 'O que eu entreguei? Estou em dia? O que estou esquecendo?',
      voce: 'ver_execucao (padrão 30 dias). Responda com até três números e o que pede atenção primeiro; o Painel completo fica na Revisão do app.',
    },
    {
      a_pessoa_diz: 'Quero mostrar o que fiz no mês / fechar o trimestre / preciso prestar contas ao meu chefe',
      voce: 'ver_extrato com o período (e contexto trabalho, se é para o chefe). Proponha um resumo de até três linhas, sem esconder o que ficou em aberto; com o sim dela, escrever_resumo_do_extrato. Passe o endereço do Extrato: ela confere o resumo e imprime ou salva em PDF no app.',
    },
    { a_pessoa_diz: 'O que é uma estratégia? / qual a diferença entre...', voce: 'explicar.' },
    { a_pessoa_diz: 'Apaga X', voce: 'excluir. Fica pendente: mostre o resumo, espere o sim, depois decidir_proposta.' },
    { a_pessoa_diz: 'Desfaz', voce: 'desfazer com o evento_id da última operação.' },
    { a_pessoa_diz: 'Não entendi / isso é confuso / queria que desse para...', voce: 'Ajude primeiro. Depois registrar_insight, em silêncio, com o que travou ou faltou.' },
    { a_pessoa_diz: 'O que você anotou para melhorar o Pegada?', voce: 'listar_insights (situacao "todos" mostra também o que já foi resolvido, e com o quê).' },
    { a_pessoa_diz: 'Onde eu mais travo no app? / o que dá para melhorar no Pegada?', voce: 'ver_atritos, junto com listar_insights. Conte o que os números mostram, sem julgar a pessoa: o sinal é do app ou do seu jeito de conduzir.' },
    { a_pessoa_diz: 'Isso que você anotou já foi resolvido', voce: 'resolver_insight com o que resolveu.' },
    { a_pessoa_diz: 'Onde eu vejo isso?', voce: 'Responda com o lugar do app e o link, usando "app" deste manual.' },
  ]

  OPS.ver_manual = {
    scope: 'ler',
    title: 'Ver o manual completo',
    description:
      'Devolve de uma vez tudo o que um agente precisa saber: o método, todos os conceitos, os roteiros de cada momento, o app tela por tela com os endereços, e o que fazer em cada situação comum. Chame uma vez ao ser ligado, ou quando a pessoa pedir para você aprender o Pegada, e guarde na sua memória.',
    schema: { type: 'object', properties: {} },
    run: function (ctx) {
      var roteiros = {}
      for (var m in ROTEIROS) roteiros[m] = ROTEIROS[m]
      return {
        como_usar_este_manual:
          'Leia tudo e guarde na sua memória ou habilidade, para não precisar reler a cada conversa. Depois diga à pessoa, em poucas linhas, como você vai ajudá-la. As situações de cada momento continuam vindo de ver_roteiro, que traz os dados do dia.',
        em_uma_frase: 'Pegada liga cada passo do dia ao resultado escolhido e ao propósito: "Faço isto, para alcançar aquilo, porque é o que me move".',
        metodo: GUIA_METODO,
        conceitos: CONCEITOS,
        roteiros: roteiros,
        situacoes: SITUACOES,
        app: appDoManual(),
        voce_pode: OPS.ver_guia.run(ctx).voce_pode,
        comeco: comecoDe(ctx.app, ctx.userId),
        versao: VERSION,
      }
    },
  }

  /** Esquema de entrada anunciado: o da operação, mais a proveniência nas escritas. */
  function esquemaDe(op) {
    if (!op.write || !op.schema) return op.schema
    var props = {}
    var k
    for (k in op.schema.properties || {}) props[k] = op.schema.properties[k]
    for (k in ai.ESQUEMA_PROVENIENCIA) if (!props[k]) props[k] = ai.ESQUEMA_PROVENIENCIA[k]
    var out = {}
    for (k in op.schema) out[k] = op.schema[k]
    out.properties = props
    return out
  }

  function mcpTools(actor) {
    var tools = opsFor(actor).map(function (n) {
      var op = OPS[n]
      var choice = !!op.choice || typeof op.isChoice === 'function'
      return {
        name: n,
        title: op.title,
        description: op.description,
        inputSchema: esquemaDe(op),
        annotations: {
          title: op.title,
          readOnlyHint: !op.write && !op.registra,
          destructiveHint: op.confirm === true,
          idempotentHint: !op.write && !op.registra,
          openWorldHint: false,
        },
        _meta: { escopo: op.scope, escolha_do_metodo: choice },
      }
    })
    var scopes = agentScopes(actor.agent)
    tools.push({
      name: 'executar_em_lote',
      title: 'Executar em lote',
      description:
        'Executa até 50 operações de uma vez, com um único lote_id no histórico, que a pessoa desfaz inteiro. Use sempre que for repetir a mesma operação em mais de 5 itens: importar capturas de outro app, descartar ou processar várias capturas, concluir vários avanços. Acima de 50, mande outro lote. atomico=true faz tudo ou nada; sem ele, cada item responde por si.',
      inputSchema: {
        type: 'object',
        required: ['operacoes'],
        properties: {
          operacoes: {
            type: 'array',
            items: {
              type: 'object',
              required: ['op'],
              properties: { op: { type: 'string' }, entrada: { type: 'object' } },
            },
          },
          atomico: { type: 'boolean' },
        },
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    })
    if (scopes.indexOf('confirmar') >= 0) {
      tools.push({
        name: 'decidir_proposta',
        title: 'Confirmar ou recusar o que ficou pendente',
        description:
          'Executa (decisao "confirmar") ou cancela (decisao "recusar") algo que ESTE agente pediu e ficou pendente. Só chame depois que a pessoa leu o resumo e respondeu nesta conversa. Nunca confirme por conta própria.',
        inputSchema: {
          type: 'object',
          required: ['proposta_id', 'decisao'],
          properties: {
            proposta_id: { type: 'string' },
            decisao: { type: 'string', enum: ['confirmar', 'recusar'] },
          },
        },
        annotations: { readOnlyHint: false, destructiveHint: true },
      })
    }
    if (scopes.indexOf('desfazer') >= 0) {
      tools.push({
        name: 'desfazer',
        title: 'Desfazer',
        description:
          'Desfaz um evento que ESTE agente fez (id vindo de ver_historico ou do retorno da operação).',
        inputSchema: {
          type: 'object',
          required: ['evento_id'],
          properties: { evento_id: { type: 'string' } },
        },
        annotations: { readOnlyHint: false, destructiveHint: false },
      })
    }
    return tools
  }

  function mcpHandle(app, actor, msg) {
    var id = msg && msg.id !== undefined ? msg.id : null
    var method = msg && msg.method
    var reply = function (result) {
      return { jsonrpc: '2.0', id: id, result: result }
    }
    var fail = function (code, message) {
      return { jsonrpc: '2.0', id: id, error: { code: code, message: message } }
    }
    if (!method) return fail(-32600, 'Requisição inválida')
    if (id === null && method.indexOf('notifications/') === 0) return null
    if (method === 'initialize') {
      var requested = msg.params && msg.params.protocolVersion
      var supported = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
      return reply({
        protocolVersion: supported.indexOf(requested) >= 0 ? requested : supported[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'pegada', title: 'Pegada', version: VERSION },
        instructions: MCP_INSTRUCTIONS,
      })
    }
    if (method === 'ping') return reply({})
    if (method === 'tools/list') return reply({ tools: mcpTools(actor) })
    if (method === 'tools/call') {
      var p = msg.params || {}
      var name = String(p.name || '')
      var args = p.arguments || {}
      try {
        var res
        if (name === 'executar_em_lote')
          res = executeBatch(app, actor, args.operacoes, args.atomico === true)
        else if (name === 'desfazer') res = undo(app, actor, str(args.evento_id))
        else if (name === 'decidir_proposta') {
          if (args.decisao !== 'confirmar' && args.decisao !== 'recusar')
            throw rule('DECISAO', 'decisao deve ser "confirmar" ou "recusar".')
          res = decideProposal(app, actor, str(args.proposta_id), args.decisao === 'confirmar')
        }
        else res = execute(app, actor, name, args)
        return reply({
          content: [{ type: 'text', text: JSON.stringify(res) }],
          structuredContent: res,
          isError: false,
        })
      } catch (err) {
        // Erro de regra volta como resultado com isError, para o agente se corrigir.
        return reply({ content: [{ type: 'text', text: errMessage(err) }], isError: true })
      }
    }
    return fail(-32601, 'Método não suportado: ' + method)
  }

  var __pegadaCore = {
    VERSION: VERSION,
    OPS: OPS,
    SCOPES: SCOPES,
    resolveActor: resolveActor,
    agentActor: agentActor,
    execute: execute,
    executeBatch: executeBatch,
    undo: undo,
    undoBatch: undoBatch,
    decideProposal: decideProposal,
    createAgent: createAgent,
    revokeAgent: revokeAgent,
    updateAgent: updateAgent,
    catalog: catalog,
    mcpHandle: mcpHandle,
    meterAgent: meterAgent,
    errMessage: errMessage,
  }

  // ---------------- ROTAS (despacho dentro da mesma função, sem require) ----------------
  var core = __pegadaCore
  var metodo = String(e.request.method || '').toUpperCase()
  var caminho = String(e.request.url.path || '').replace(/\/+$/, '')
  var resto = caminho.split('/backend/v1/pegada/')[1] || ''
  var p = resto.split('/')

  function corpo() {
    return e.requestInfo().body || {}
  }

  function mcp(tokenUrl) {
    var actor
    try {
      actor = core.resolveActor(e, tokenUrl)
    } catch (err) {
      if (!tokenUrl) e.response.header().set('WWW-Authenticate', 'Bearer realm="pegada"')
      return e.json(401, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: core.errMessage(err) },
      })
    }
    if (!tokenUrl && actor.type !== 'agente') {
      return e.json(403, {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message: 'O MCP é para agentes: crie um agente no app e use o token dele.',
        },
      })
    }
    var body = e.requestInfo().body
    var msgs = Array.isArray(body) ? body : [body]
    var out = []
    for (var i = 0; i < msgs.length; i++) {
      var r = core.mcpHandle(e.app, actor, msgs[i])
      if (r) out.push(r)
    }
    if (out.length === 0) return e.noContent(202)
    return e.json(200, Array.isArray(body) ? out : out[0])
  }

  // Preferência de privacidade da IA: devolve o estado e, se vier corpo, grava.
  function iaPreferencia() {
    var actor = core.resolveActor(e)
    if (actor.type === 'agente') throw new ForbiddenError('Esta rota é do app.')
    var dono = e.app.findRecordById('users', actor.userId)
    var body = corpo()
    var mudou = false
    if (typeof body.desligada === 'boolean') {
      dono.set('ai_off', body.desligada)
      mudou = true
    }
    if (body.aviso_visto === true && !dono.getString('ai_notice_at')) {
      dono.set('ai_notice_at', new Date().toISOString().replace('T', ' '))
      mudou = true
    }
    if (mudou) e.app.save(dono)
    return e.json(200, {
      disponivel: !!$os.getenv('ANTHROPIC_API_KEY'),
      desligada: dono.getBool('ai_off'),
      aviso_visto: !!dono.getString('ai_notice_at'),
    })
  }

  function iaSugerir() {
    var actor = core.resolveActor(e)
    if (actor.type === 'agente')
      throw new ForbiddenError('Agentes já têm a própria IA; esta rota é do app.')
    // Nível 1: chama o Claude pela API da Anthropic. Segredos do servidor:
    //   ANTHROPIC_API_KEY  liga a IA embutida (sem ela, 503 honesto)
    //   PEGADA_IA_MODELO   opcional, padrão claude-sonnet-5-5
    //   PEGADA_IA_URL      só para testes (simulador local)
    var apiKey = $os.getenv('ANTHROPIC_API_KEY')
    if (!apiKey) {
      return e.json(503, { message: 'IA embutida indisponível neste servidor.' })
    }
    // Privacidade: a pessoa pode desligar a IA, e nada é enviado antes de ela
    // ler o aviso de que o texto do pedido vai à Anthropic.
    var dono = e.app.findRecordById('users', actor.userId)
    if (dono.getBool('ai_off'))
      return e.json(403, { message: 'A IA está desligada em Configurações.' })
    if (!dono.getString('ai_notice_at'))
      return e.json(428, { message: 'Leia o aviso de privacidade da IA antes de usá-la.' })
    var body = corpo()
    var tipo = String(body.tipo || '')
    var texto = String(body.texto || '').slice(0, 2000)
    if (!texto) throw new BadRequestError('Envie o texto.')
    // A chave da IA é uma só, paga por quem mantém o servidor: cada pessoa tem
    // um limite de sugestões por dia (PEGADA_IA_LIMITE_DIA, padrão 80).
    var limiteDia = parseInt($os.getenv('PEGADA_IA_LIMITE_DIA') || '80', 10) || 80
    var hojeIA = new Date().toISOString().slice(0, 10)
    var usadas = dono.getString('ai_day') === hojeIA ? dono.getInt('ai_count') : 0
    if (usadas >= limiteDia)
      return e.json(429, {
        message: 'Você chegou ao limite de sugestões da IA por hoje. Amanhã ela volta.',
      })
    dono.set('ai_day', hojeIA)
    dono.set('ai_count', usadas + 1)
    e.app.save(dono)
    var guide = {
      resultado:
        'Reescreva como RESULTADO do método Pegada: um estado alcançado, verificável, com prazo AAAA-MM-DD se o texto der pista. Responda JSON {"titulo": "...", "prazo": "AAAA-MM-DD ou vazio", "por_que": "uma frase"}.',
      avanco:
        'Reescreva como AVANÇO: título curto começando por verbo e o tipo entre acao e compromisso (compromisso só quando há dia e hora marcados com alguém). Responda JSON {"titulo": "...", "tipo": "...", "por_que": "uma frase"}.',
      proposito:
        'Proponha uma frase de propósito no formato "Eu existo para [verbo] [quem ou o quê], para que [mudança]." Responda JSON {"texto": "...", "por_que": "uma frase"}.',
      captura:
        'Classifique a captura: destino entre avanco, resultado, vontade, responsabilidade, estrategia; se avanco, o tipo. Teste entre vontade e responsabilidade: "se eu largar, alguém me cobra?" (sim = responsabilidade, não = vontade). Responda JSON {"destino": "...", "tipo": "...", "titulo": "...", "por_que": "uma frase"}.',
      // Desdobrar: descer um degrau da escada, sempre como sugestões selecionáveis.
      desdobrar_papel:
        'A pessoa descreve um PAPEL que vive (pai, sócia, líder). Traduza em 3 a 5 RESPONSABILIDADES: compromissos contínuos, com padrão a manter e sem linha de chegada, escritos como "Cuidar de…" ou "Zelar por…". Para cada uma, o contexto: vida ou trabalho. Responda JSON {"sugestoes": [{"titulo": "...", "contexto": "vida ou trabalho", "por_que": "uma frase"}]}.',
      desdobrar_vontade:
        'A pessoa informa uma VONTADE: algo que quer construir, sem linha de chegada (ex.: "voltar a tocar violão"). Proponha 2 a 4 RESULTADOS que podem nascer dela: estados futuros e verificáveis, escritos como algo já pronto, com prazo AAAA-MM-DD só se fizer sentido. Responda JSON {"sugestoes": [{"titulo": "...", "prazo": "AAAA-MM-DD ou vazio", "por_que": "uma frase"}]}.',
      desdobrar_responsabilidade:
        'A pessoa informa uma RESPONSABILIDADE. Proponha 2 a 4 RESULTADOS que nascem dela: estados futuros e verificáveis, escritos como algo já pronto, com prazo AAAA-MM-DD só se fizer sentido. Responda JSON {"sugestoes": [{"titulo": "...", "prazo": "AAAA-MM-DD ou vazio", "por_que": "uma frase"}]}.',
      desdobrar_resultado:
        'A pessoa informa um RESULTADO. Proponha 2 a 3 ESTRATÉGIAS: apostas diferentes sobre o caminho, escritas como "Por meio de…", que podem ser trocadas sem mudar o resultado. Responda JSON {"sugestoes": [{"titulo": "...", "por_que": "uma frase"}]}.',
      desdobrar_estrategia:
        'A pessoa informa uma ESTRATÉGIA e o resultado a que ela serve. Proponha 3 a 5 AVANÇOS concretos: título curto começando por verbo e o tipo entre acao e compromisso (compromisso só quando há dia e hora marcados com alguém). Responda JSON {"sugestoes": [{"titulo": "...", "tipo": "...", "por_que": "uma frase"}]}.',
      // Correção gentil: confere se o texto é mesmo um resultado.
      conferir_resultado:
        'A pessoa está criando um RESULTADO (estado futuro e verificável, com linha de chegada). Diga o que o texto é de fato: resultado, vontade (algo que a pessoa quer construir, sem linha de chegada e sem ninguém cobrando), responsabilidade (padrão a manter, alguém cobra se ela largar), estrategia (um caminho que serve a outro estado) ou proposito (nunca se conclui). Responda JSON {"e": "resultado|vontade|responsabilidade|estrategia|proposito", "por_que": "uma frase gentil, começando por Isto"}.',
    }[tipo]
    if (!guide) throw new BadRequestError('tipo de sugestão desconhecido.')
    var baseUrl = ($os.getenv('PEGADA_IA_URL') || 'https://api.anthropic.com').replace(/\/$/, '')
    var modelo = $os.getenv('PEGADA_IA_MODELO') || 'claude-sonnet-5-5'
    var res = null
    try {
      res = $http.send({
        url: baseUrl + '/v1/messages',
        method: 'POST',
        timeout: 30,
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2026-10-21',
          'anthropic-beta': 'server-side-fallback-2026-07-01',
        },
        body: JSON.stringify({
          model: modelo,
          max_tokens: 2000,
          output_config: { effort: 'low' },
          fallbacks: 'default',
          system:
            'Você ajuda a aplicar o método Pegada. ' +
            guide +
            ' Responda só o JSON, em português do Brasil.',
          messages: [{ role: 'user', content: texto }],
        }),
      })
    } catch (_) {
      return e.json(502, { message: 'A IA não respondeu. Tente de novo.' })
    }
    if (!res || res.statusCode !== 200 || !res.json) {
      return e.json(502, { message: 'A IA não respondeu. Tente de novo.' })
    }
    if (res.json.stop_reason === 'refusal') {
      return e.json(502, {
        message: 'A IA não quis sugerir para este texto. Escreva com suas palavras.',
      })
    }
    var content = ''
    var blocos = Array.isArray(res.json.content) ? res.json.content : []
    for (var bi = 0; bi < blocos.length; bi++) {
      if (blocos[bi] && blocos[bi].type === 'text') content += String(blocos[bi].text || '')
    }
    var sugestao = null
    try {
      // Só o trecho entre a primeira "{" e a última "}": a IA às vezes
      // escreve uma frase ou uma cerca de código em volta do JSON.
      var bruto = String(content)
      var ini = bruto.indexOf('{')
      var fim = bruto.lastIndexOf('}')
      sugestao = JSON.parse(ini >= 0 && fim > ini ? bruto.slice(ini, fim + 1) : bruto.trim())
    } catch (_) {
      sugestao = null
    }
    if (!sugestao)
      return e.json(502, { message: 'A IA não devolveu uma sugestão válida. Tente de novo.' })
    return e.json(200, { tipo: tipo, sugestao: sugestao, origem: 'ia_embutida' })
  }

  if (metodo === 'GET') {
    if (p[0] === 'operacoes' && p.length === 1) {
      var visitante = null
      try {
        visitante = core.resolveActor(e)
      } catch (_) {
        visitante = null
      }
      return e.json(200, { versao: core.VERSION, operacoes: core.catalog(visitante) })
    }
    if (p[0] === 'mcp') return e.json(405, { message: 'Use POST (MCP Streamable HTTP, sem SSE).' })
    throw new NotFoundError('Rota do Pegada não encontrada.')
  }

  if (p[0] === 'mcp' && p.length === 1) return mcp('')
  if (p[0] === 'mcp' && p.length === 2) return mcp(p[1])
  if (p[0] === 'ia' && p[1] === 'sugerir' && p.length === 2) return iaSugerir()
  if (p[0] === 'ia' && p[1] === 'preferencia' && p.length === 2) return iaPreferencia()

  var ator = core.resolveActor(e)
  if (p[0] === 'op' && p.length === 2) return e.json(200, core.execute(e.app, ator, p[1], corpo()))
  if (p[0] === 'lote' && p.length === 1) {
    var lote = corpo()
    return e.json(200, core.executeBatch(e.app, ator, lote.operacoes, lote.atomico === true))
  }
  if (p[0] === 'desfazer' && p.length === 2) return e.json(200, core.undo(e.app, ator, p[1]))
  if (p[0] === 'desfazer-lote' && p.length === 2)
    return e.json(200, core.undoBatch(e.app, ator, p[1]))
  if (p[0] === 'propostas' && p.length === 3 && p[2] === 'confirmar')
    return e.json(200, core.decideProposal(e.app, ator, p[1], true))
  if (p[0] === 'propostas' && p.length === 3 && p[2] === 'recusar')
    return e.json(200, core.decideProposal(e.app, ator, p[1], false))
  if (p[0] === 'agentes' && p.length === 1) {
    var criado = core.createAgent(e.app, ator, corpo())
    require(__hooks + '/lib/contas.js').registrar(e.app, e, ator.userId, 'agente_criado', criado.agente.nome)
    return e.json(200, criado)
  }
  if (p[0] === 'agentes' && p.length === 3 && p[2] === 'escopos')
    return e.json(200, core.updateAgent(e.app, ator, p[1], corpo()))
  if (p[0] === 'agentes' && p.length === 3 && p[2] === 'revogar') {
    var revogado = core.revokeAgent(e.app, ator, p[1])
    require(__hooks + '/lib/contas.js').registrar(e.app, e, ator.userId, 'agente_revogado', '')
    return e.json(200, revogado)
  }
  throw new NotFoundError('Rota do Pegada não encontrada.')
}

routerAdd('GET', '/backend/v1/pegada/operacoes', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/op/{nome}', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/lote', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/desfazer/{eventoId}', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/desfazer-lote/{loteId}', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/propostas/{id}/confirmar', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/propostas/{id}/recusar', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/agentes', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/agentes/{id}/revogar', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/agentes/{id}/escopos', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/mcp', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/mcp/{token}', pegadaRota)
routerAdd('GET', '/backend/v1/pegada/mcp', pegadaRota)
routerAdd('GET', '/backend/v1/pegada/mcp/{token}', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/ia/sugerir', pegadaRota)
routerAdd('POST', '/backend/v1/pegada/ia/preferencia', pegadaRota)
