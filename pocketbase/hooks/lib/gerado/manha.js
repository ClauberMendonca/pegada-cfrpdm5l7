"use strict";
/**
 * A pergunta da manhã: de tudo o que o dia tem para decidir, o agente pergunta
 * uma coisa só, com as opções prontas. A pessoa responde com um número ou um
 * toque, e cada opção já diz o que gravar.
 * Funções puras (sem banco), para o servidor e para os testes.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ASSUNTOS_DA_MANHA = exports.ITENS_POR_PERGUNTA = exports.AVANCOS_POR_DIA = void 0;
exports.perguntaDaManha = perguntaDaManha;
/** Acima disto, o dia está cheio (fora os compromissos). */
exports.AVANCOS_POR_DIA = 5;
/** Quantos avanços cabem em uma pergunta só. */
exports.ITENS_POR_PERGUNTA = 3;
/** A ordem em que os assuntos são perguntados: um por vez. */
exports.ASSUNTOS_DA_MANHA = ['principal', 'cobrar', 'ficou_de_antes', 'dia_cheio', 'atencao'];
function diaSeguinte(dia) {
    const p = dia.slice(0, 10).split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2]) + 86400000).toISOString().slice(0, 10);
}
function nome(a) {
    return (a.numero ? 'AV' + a.numero + ' ' : '') + '"' + a.titulo + '"';
}
function diaCurto(dia) {
    return dia.slice(8, 10) + '/' + dia.slice(5, 7);
}
function numerar(opcoes) {
    return opcoes.map((o, i) => Object.assign({ numero: i + 1 }, o));
}
function paraCada(avancos, operacao, entrada) {
    return avancos.map((a) => ({ operacao, entrada: Object.assign({ avanco_id: a.id }, entrada) }));
}
function sobrePrincipal(dia) {
    if (dia.principal)
        return null;
    const vistos = {};
    const opcoes = [];
    const oferecer = (a, para) => {
        if (vistos[a.id] || opcoes.length >= exports.ITENS_POR_PERGUNTA)
            return;
        vistos[a.id] = true;
        opcoes.push({
            rotulo: nome(a) + (para ? ', para "' + para + '"' : ''),
            faca: [{ operacao: 'definir_avanco_principal', entrada: { avanco_id: a.id } }],
        });
    };
    // Primeiro o próximo passo de cada Resultado ativo; depois, o que já está em hoje.
    for (const c of dia.candidatos_a_principal || [])
        if (c.avanco)
            oferecer(c.avanco, c.resultado);
    for (const a of dia.para_hoje)
        oferecer(a, '');
    opcoes.push({
        rotulo: 'Outro',
        faca: [],
        pergunte: 'Qual? Se ainda não existe, crie com criar_avanco (principal: true).',
    });
    return {
        sobre: 'principal',
        texto: 'Qual avanço mais aproxima um resultado seu hoje?',
        opcoes: numerar(opcoes),
    };
}
function sobreCobrar(dia) {
    const a = dia.cobrar_hoje[0];
    if (!a)
        return null;
    return {
        sobre: 'cobrar',
        texto: 'Hoje é dia de cobrar ' + nome(a) + (a.aguardando ? ' (' + a.aguardando + ')' : '') + '. Já chegou?',
        opcoes: numerar([
            {
                rotulo: 'Chegou, faço hoje',
                faca: [
                    { operacao: 'mudar_situacao_avanco', entrada: { avanco_id: a.id, situacao: 'aberto' } },
                    { operacao: 'editar_avanco', entrada: { avanco_id: a.id, quando: dia.data } },
                ],
            },
            {
                rotulo: 'Ainda não, cobro hoje e vejo de novo amanhã',
                faca: [
                    {
                        operacao: 'mudar_situacao_avanco',
                        entrada: { avanco_id: a.id, situacao: 'esperando', cobrar_em: diaSeguinte(dia.data) },
                    },
                ],
            },
            { rotulo: 'Ainda não, vejo em outro dia', faca: [], pergunte: 'Cobro quando? Grave em cobrar_em.' },
        ]),
    };
}
function sobreOQueFicou(dia) {
    const itens = dia.ficaram_de_antes.slice(0, exports.ITENS_POR_PERGUNTA);
    if (itens.length === 0)
        return null;
    const um = itens.length === 1;
    const resto = dia.ficaram_de_antes.length - itens.length;
    const texto = um
        ? nome(itens[0]) + ' ficou de ' + diaCurto(itens[0].quando || dia.data) + '. Para onde vai?'
        : 'Ficaram de dias anteriores: ' +
            itens.map(nome).join('; ') +
            (resto > 0 ? ' (e mais ' + resto + ')' : '') +
            '. Para onde vão?';
    const opcoes = [
        { rotulo: um ? 'Fica para hoje' : 'Todos para hoje', faca: paraCada(itens, 'editar_avanco', { quando: dia.data }) },
        { rotulo: um ? 'Amanhã' : 'Todos para amanhã', faca: paraCada(itens, 'editar_avanco', { quando: diaSeguinte(dia.data) }) },
        { rotulo: um ? 'Sem data (Depois)' : 'Todos sem data (Depois)', faca: paraCada(itens, 'editar_avanco', { quando: '' }) },
    ];
    if (um)
        opcoes.push({
            rotulo: 'Esperando',
            faca: [],
            pergunte: 'De quem ou do quê, e cobro quando? Grave com mudar_situacao_avanco (esperando).',
        });
    else
        opcoes.push({
            rotulo: 'Um de cada vez',
            faca: [],
            pergunte: 'Para cada um, em uma pergunta só por avanço: hoje, amanhã, Esperando ou sem data?',
        });
    return { sobre: 'ficou_de_antes', texto, opcoes: numerar(opcoes) };
}
function sobreODiaCheio(dia) {
    if (dia.para_hoje.length <= exports.AVANCOS_POR_DIA)
        return null;
    // Os últimos da lista são os que entraram por último: os primeiros a sair.
    const itens = dia.para_hoje.slice(-exports.ITENS_POR_PERGUNTA).reverse();
    const opcoes = itens.map((a) => ({
        rotulo: nome(a) + ' vai para amanhã',
        faca: paraCada([a], 'editar_avanco', { quando: diaSeguinte(dia.data) }),
    }));
    opcoes.push({ rotulo: 'Fica tudo como está', faca: [] });
    return {
        sobre: 'dia_cheio',
        texto: 'Há ' + dia.para_hoje.length + ' avanços para hoje, e o método sugere até ' + exports.AVANCOS_POR_DIA + '. Qual pode sair?',
        opcoes: numerar(opcoes),
    };
}
function sobreAAtencao(dia, atencao) {
    if (!atencao)
        return null;
    // O que já aparece em cobrar ou no que ficou de antes não é perguntado duas vezes.
    const jaNoDia = dia.cobrar_hoje.concat(dia.ficaram_de_antes).some((a) => a.id === atencao.id);
    if (atencao.alvo === 'avanco' && jaNoDia)
        return null;
    const sim = atencao.tipo === 'passou_da_data'
        ? { rotulo: 'Sim, faço hoje', faca: [{ operacao: 'editar_avanco', entrada: { avanco_id: atencao.id, quando: dia.data } }] }
        : {
            rotulo: 'Sim, hoje',
            faca: [],
            pergunte: 'Qual é o primeiro passo? Crie ou escolha um avanço para hoje ligado a isso.',
        };
    return {
        sobre: 'atencao',
        texto: atencao.frase + ' Quer tratar disso hoje?',
        opcoes: numerar([sim, { rotulo: 'Hoje não', faca: [] }]),
    };
}
/**
 * A única pergunta da manhã. Segue a ordem de ASSUNTOS_DA_MANHA e devolve a
 * primeira que tem o que decidir, com as opções numeradas; `outras` diz o que
 * ficou para depois. `pular` tira assuntos já perguntados nesta conversa.
 * Devolve null quando não há nada a perguntar.
 */
function perguntaDaManha(dia, atencao, pular) {
    const fora = pular || [];
    const feitas = {
        principal: sobrePrincipal(dia),
        cobrar: sobreCobrar(dia),
        ficou_de_antes: sobreOQueFicou(dia),
        dia_cheio: sobreODiaCheio(dia),
        atencao: sobreAAtencao(dia, atencao),
    };
    const abertas = exports.ASSUNTOS_DA_MANHA.filter((s) => feitas[s] && fora.indexOf(s) < 0);
    const primeira = abertas.length ? feitas[abertas[0]] : null;
    if (!primeira)
        return null;
    return { sobre: primeira.sobre, texto: primeira.texto, opcoes: primeira.opcoes, outras: abertas.slice(1) };
}
