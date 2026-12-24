"use strict";
/**
 * Regras do Painel de execução: como o Pegada conta o que foi entregue.
 * Funções puras (sem banco), para o servidor e para os testes.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DIAS_DE_PRAZO_PERTO = exports.DIAS_ESQUECIDO = exports.DIAS_PARADO = exports.SEMANAS_DA_FAIXA = void 0;
exports.diasEntre = diasEntre;
exports.pontualidade = pontualidade;
exports.estadoDoResultado = estadoDoResultado;
exports.estadoDaResponsabilidade = estadoDaResponsabilidade;
exports.semanaDaFaixa = semanaDaFaixa;
exports.porCento = porCento;
exports.periodoDoExtrato = periodoDoExtrato;
exports.semanasCorridas = semanasCorridas;
exports.cuidadaNoPeriodo = cuidadaNoPeriodo;
/** Semanas mostradas na faixa de cada Responsabilidade. */
exports.SEMANAS_DA_FAIXA = 12;
/** Sem avanço feito há mais do que isto, o Resultado está parado. */
exports.DIAS_PARADO = 14;
/** Avanço aberto e sem data há mais do que isto está esquecido. */
exports.DIAS_ESQUECIDO = 14;
/** Prazo de Resultado dentro desta janela, sem nada feito, pede atenção. */
exports.DIAS_DE_PRAZO_PERTO = 90;
function emDias(dia) {
    const p = dia.slice(0, 10).split('-').map(Number);
    return Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000);
}
/** Quantos dias vão de `de` até `ate` (AAAA-MM-DD). Negativo se `ate` vem antes. */
function diasEntre(de, ate) {
    return emDias(ate) - emDias(de);
}
/** O avanço saiu antes, no dia ou depois do que foi combinado primeiro? */
function pontualidade(feitoEm, combinado) {
    if (!combinado)
        return 'sem_data';
    const d = diasEntre(combinado, feitoEm);
    return d < 0 ? 'antes' : d === 0 ? 'no_dia' : 'depois';
}
/**
 * Como anda um Resultado ativo. Não há porcentagem: ninguém sabe de antemão
 * quantos avanços um Resultado pede. O que se sabe é o ritmo contra o prazo.
 */
function estadoDoResultado(r) {
    if (r.prazo && r.prazo < r.hoje)
        return 'passou_do_prazo';
    if (r.feitos === 0)
        return r.abertos === 0 ? 'sem_avanco' : 'sem_inicio';
    if (r.diasParado !== null && r.diasParado > exports.DIAS_PARADO)
        return 'parado';
    return 'no_ritmo';
}
/** Uma Responsabilidade está em dia quando foi cuidada nas duas últimas semanas. */
function estadoDaResponsabilidade(diasDesdeOUltimo) {
    if (diasDesdeOUltimo === null || diasDesdeOUltimo >= 28)
        return 'sem_cuidado';
    return diasDesdeOUltimo >= 14 ? 'esfriando' : 'em_dia';
}
/**
 * Em qual quadrinho da faixa cai um dia: 0 é a semana mais antiga e
 * SEMANAS_DA_FAIXA - 1 são os últimos 7 dias. -1 se ficou fora da faixa.
 */
function semanaDaFaixa(dia, hoje) {
    const atras = diasEntre(dia, hoje);
    if (atras < 0)
        return -1;
    const i = exports.SEMANAS_DA_FAIXA - 1 - Math.floor(atras / 7);
    return i < 0 ? -1 : i;
}
/** Porcentagem inteira; 0 quando não há total. */
function porCento(parte, total) {
    return total > 0 ? Math.round((parte * 100) / total) : 0;
}
const MESES_POR_EXTENSO = [
    'janeiro',
    'fevereiro',
    'março',
    'abril',
    'maio',
    'junho',
    'julho',
    'agosto',
    'setembro',
    'outubro',
    'novembro',
    'dezembro',
];
function iso(ano, mes, dia) {
    return new Date(Date.UTC(ano, mes, dia)).toISOString().slice(0, 10);
}
/** O mês, trimestre ou ano civil que contém o dia de referência. */
function periodoDoExtrato(tipo, referencia) {
    const t = tipo === 'trimestre' || tipo === 'ano' ? tipo : 'mes';
    const p = referencia.slice(0, 10).split('-').map(Number);
    const ano = p[0];
    const mes = p[1] - 1;
    const inicio = t === 'ano' ? 0 : t === 'trimestre' ? mes - (mes % 3) : mes;
    const meses = t === 'ano' ? 12 : t === 'trimestre' ? 3 : 1;
    const nome = t === 'ano'
        ? String(ano)
        : t === 'trimestre'
            ? Math.floor(mes / 3) + 1 + 'º trimestre de ' + ano
            : MESES_POR_EXTENSO[mes] + ' de ' + ano;
    return {
        tipo: t,
        de: iso(ano, inicio, 1),
        ate: iso(ano, inicio + meses, 0),
        nome: nome,
        anterior: iso(ano, inicio - meses, 1),
        proximo: iso(ano, inicio + meses, 1),
    };
}
/**
 * Semanas do período que já passaram (contadas de 7 em 7 dias a partir do
 * primeiro dia). Um período que ainda não começou tem 0.
 */
function semanasCorridas(de, ate, hoje) {
    const fim = hoje < ate ? hoje : ate;
    const d = diasEntre(de, fim);
    return d < 0 ? 0 : Math.floor(d / 7) + 1;
}
/** No Extrato, uma Responsabilidade está em dia se foi cuidada em pelo menos metade das semanas. */
function cuidadaNoPeriodo(semanasComCuidado, semanas) {
    return semanas > 0 && semanasComCuidado * 2 >= semanas;
}
