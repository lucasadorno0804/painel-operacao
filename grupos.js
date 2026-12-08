// Produtos iguais com nomes diferentes no cardápio da Saipos
// (ex. "Feijoada" e "Feijoada - Delivery", "Fritas Ifood" e "Fritas Salão").
// Junta sozinho pelos nomes sem "Delivery", "Ifood", "Salão" e "CÓPIA"; nos ajustes dá para
// juntar outro produto (sameAs[id] = id de um produto do grupo) ou separar (sameAs[id] = 'none').
// Um grupo usa uma ficha técnica só e aparece somado na tela de insumos.
// Este arquivo roda também no navegador (tela de ajustes), servido em /grupos.js.

(function (root) {

const key = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const CHANNEL = /\b(delivery|ifood|salao|copia)\b/g;
const core = (s) => key(s).replace(CHANNEL, ' ').replace(/[^a-z0-9]+/g, '');
const hasChannel = (s) => new RegExp(CHANNEL.source).test(key(s));

// Retorna Map id → id do produto principal do grupo (o próprio id quando está sozinho)
function groups(products, sameAs = {}) {
	const parent = new Map(products.map((p) => [p.id, p.id]));
	const find = (x) => {
		while (parent.get(x) !== x) x = parent.get(x);
		return x;
	};
	const join = (a, b) => parent.set(find(a), find(b));
	const forced = (id) => sameAs[id] === 'none';
	const byCore = new Map();
	for (const p of products) {
		if (forced(p.id) || Number(sameAs[p.id]) > 0) continue;
		const c = core(p.name);
		if (!c) continue;
		if (byCore.has(c)) join(p.id, byCore.get(c));
		else byCore.set(c, p.id);
	}
	for (const p of products) {
		const t = Number(sameAs[p.id]);
		if (t > 0 && t !== p.id && parent.has(t)) join(p.id, t);
	}
	// principal: o nome sem "Delivery/Ifood/Salão/CÓPIA", depois o mais curto
	const members = new Map();
	for (const p of products) {
		const r = find(p.id);
		if (!members.has(r)) members.set(r, []);
		members.get(r).push(p);
	}
	const canon = new Map();
	for (const list of members.values()) {
		const main = [...list].sort((a, b) => hasChannel(a.name) - hasChannel(b.name) || a.name.trim().length - b.name.trim().length || a.id - b.id)[0];
		for (const p of list) canon.set(p.id, main.id);
	}
	return canon;
}

// Ficha escolhida para o grupo: a do principal ou, se não tiver, a de qualquer nome do grupo
function groupFichaMap(map = {}, canon) {
	const out = {};
	for (const [id, c] of canon) {
		const v = map[String(c)] || map[String(id)];
		if (v && !out[String(c)]) out[String(c)] = map[String(c)] || v;
	}
	return out;
}

// Junta as vendas de cada grupo numa linha (nome do principal, com os outros nomes em "names")
function mergeSold(items, canon, products) {
	const nameOf = new Map(products.map((p) => [p.id, p.name.trim()]));
	const out = new Map();
	for (const i of items) {
		const c = i.id != null && canon.has(i.id) ? canon.get(i.id) : null;
		const k = c != null ? 'id' + c : 'nome' + key(i.name);
		const x = out.get(k) || { id: c ?? i.id, name: c != null ? nameOf.get(c) : i.name, qtt: 0, names: [] };
		x.qtt += i.qtt;
		if (!x.names.includes(i.name)) x.names.push(i.name);
		out.set(k, x);
	}
	return [...out.values()];
}

const api = { groups, groupFichaMap, mergeSold, core };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.grupos = api;
})(typeof window !== 'undefined' ? window : globalThis);
