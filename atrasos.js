// Atrasos ao vivo: conta pura em cima do quadro de pedidos da Saipos (saipos.js → readKanban).
//
// kanban: { at, statuses: [{ id, name, order, limit, finished, type }], sales: [{ number, status, createdAt,
//           promised, maxPrep, channel, store, deliveryBy, driverStatus, driverAt, history: [{ at, status }] }] }
//
// Só pedidos de delivery (entrega): retirada no balcão, mesa e ficha não entram, nem na contagem de abertos.
// Um pedido aberto (fora de "Entregue" e "Cancelado") entra na lista quando:
//   prometido  — passou do horário prometido ao cliente ("Entrega para")
//   coluna     — está na coluna há mais tempo que o limite cadastrado na Saipos (ex. Em preparo 30 min)
//   entregador — o entregador do app já chegou na loja e o pedido ainda está em preparo
//   esquecido  — parado na coluna há mais de 90 min (ex. ficha que ninguém marcou como pronta)
// "quase": ainda no prazo, mas faltam 5 min ou menos para o horário prometido e não saiu para entrega.

const MIN = 60e3;
const QUASE_MIN = 5;
const ESQUECIDO_MIN = 90;

// tipos de venda da Saipos que ficam fora dos atrasos: 2 = balcão (retirada), 3 = mesa, 4 = ficha. Só 1 = entrega entra.
const FORA = new Set([2, 3, 4]);

const t = (s) => (s ? Date.parse(s) : NaN);

function analyze(kanban, now = Date.now()) {
	if (!kanban || !Array.isArray(kanban.statuses)) return { at: null, abertos: 0, atrasados: [], quase: [], colunas: [] };
	const byId = new Map(kanban.statuses.map((s) => [s.id, s]));
	const closed = (s) => !s || s.finished || /cancel/i.test(s.name) || /entregue/i.test(s.name);
	const producing = (s) => s && (/produ/i.test(s.type) || /preparo/i.test(s.name));
	const atrasados = [];
	const quase = [];
	let abertos = 0;
	const porColuna = new Map();

	for (const x of kanban.sales || []) {
		const st = byId.get(x.status);
		if (closed(st)) continue;
		if (FORA.has(Number(x.type))) continue; // só delivery (entrega): sem retirada no balcão, mesa nem ficha
		abertos++;
		porColuna.set(st.id, (porColuna.get(st.id) || 0) + 1);
		// desde quando está nesta coluna: a última vez que o histórico mostra esta etapa; senão, a criação
		const hist = (x.history || []).filter((h) => h.status === x.status).map((h) => t(h.at)).filter((n) => !isNaN(n));
		const since = hist.length ? Math.max(...hist) : t(x.createdAt);
		const naColuna = isNaN(since) ? null : (now - since) / MIN;
		const total = isNaN(t(x.createdAt)) ? null : (now - t(x.createdAt)) / MIN;
		const prometido = isNaN(t(x.promised)) ? null : (now - t(x.promised)) / MIN; // > 0 = atrasado
		const motivos = [];
		if (prometido != null && prometido > 0) motivos.push({ tipo: 'prometido', min: prometido });
		if (st.limit && naColuna != null && naColuna > st.limit) motivos.push({ tipo: 'coluna', min: naColuna - st.limit });
		if (x.driverStatus === 'ARRIVED_AT_ORIGIN' && producing(st)) {
			const desde = isNaN(t(x.driverAt)) ? 0 : (now - t(x.driverAt)) / MIN;
			motivos.push({ tipo: 'entregador', min: Math.max(0, desde) });
		}
		if (naColuna != null && naColuna > ESQUECIDO_MIN) motivos.push({ tipo: 'esquecido', min: naColuna });
		const item = {
			number: x.number,
			channel: x.channel || null,
			store: x.store || null,
			status: st.name,
			emPreparo: !!producing(st),
			limit: st.limit || null,
			naColuna,
			total,
			promised: x.promised || null,
			prometido,
			motivos,
			// gravidade: o maior atraso entre os motivos (entregador esperando conta pelo menos 1 min)
			gravidade: motivos.length ? Math.max(...motivos.map((m) => (m.tipo === 'entregador' ? Math.max(1, m.min) : m.min))) : 0,
		};
		if (motivos.length) atrasados.push(item);
		else if (prometido != null && prometido > -QUASE_MIN && producing(st)) quase.push(item);
	}
	atrasados.sort((a, b) => b.gravidade - a.gravidade);
	quase.sort((a, b) => b.prometido - a.prometido);
	const colunas = kanban.statuses
		.filter((s) => !closed(s))
		.sort((a, b) => a.order - b.order)
		.map((s) => ({ name: s.name, limit: s.limit || null, abertos: porColuna.get(s.id) || 0 }));
	return { at: kanban.at || null, abertos, atrasados, quase, colunas };
}

module.exports = { analyze, QUASE_MIN, ESQUECIDO_MIN };
