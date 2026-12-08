// Soma dos contadores: produtos vendidos + opções escolhidas dentro deles.
// Ex.: 15 "Combo Individual" com a opção "Casa Burger" contam 15 no produto "Casa"
// (e na categoria dele). Cada opção aponta para um produto do cardápio: sugerido pelo nome
// ou escolhido nos ajustes (optionMap). "none" = a opção não conta em nenhum contador.

const { similarity } = require('./fichas');

const key = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// "Casa Burger" = "Casa"; "Fritas Individual (150Gr)" = "Fritas Individual"
const core = (s) => key(s).replace(/\([^)]*\)/g, ' ').replace(/\b(burger|burguer|lanche)\b/g, ' ').replace(/[^a-z0-9]+/g, '');

// palpite por lista de produtos (a lista só muda quando o cardápio é relido)
const productMemo = new WeakMap();
function guessProduct(name, products) {
	let m = productMemo.get(products);
	if (!m) productMemo.set(products, (m = new Map()));
	const k = String(name);
	if (!m.has(k)) m.set(k, guessProductNow(name, products));
	return m.get(k);
}
function guessProductNow(name, products) {
	const c = core(name);
	if (c.length < 3) return null;
	const cands = products.filter((p) => !/^combo/.test(key(p.name)));
	const exact = cands.find((p) => core(p.name) === c);
	if (exact) return exact.id;
	let best = null;
	let score = 0;
	for (const p of cands) {
		const s = similarity(c, core(p.name));
		if (s > score) [best, score] = [p, s];
	}
	return score >= 0.85 ? best.id : null;
}

// Junta a mesma opção que aparece em perguntas diferentes e resolve para qual produto ela conta
function resolveOptions(options, map, products) {
	const byKey = new Map();
	for (const o of options || []) {
		const k = key(o.name);
		const x = byKey.get(k) || { key: k, name: o.name, groups: [], qtt: 0 };
		x.qtt += o.qtt;
		if (o.group && !x.groups.includes(o.group)) x.groups.push(o.group);
		byKey.set(k, x);
	}
	const exists = new Set(products.map((p) => p.id));
	return [...byKey.values()].map((x) => {
		const chosen = map && map[x.key];
		if (chosen === 'none') return { ...x, target: null, auto: false };
		if (chosen && exists.has(Number(chosen))) return { ...x, target: Number(chosen), auto: false };
		return { ...x, target: guessProduct(x.name, products), auto: true };
	});
}

function tally({ rows, options, productIds, categoryIds, products }) {
	const catOf = new Map(products.map((p) => [p.id, p.categoryId]));
	const catName = new Map(products.map((p) => [p.categoryId, p.category]));
	const counted = new Set(productIds);
	const mine = rows.filter((r) => counted.has(r.id));
	const extra = options.filter((o) => o.target != null);
	const total = mine.reduce((n, r) => n + r.qtt, 0) + extra.filter((o) => counted.has(o.target)).reduce((n, o) => n + o.qtt, 0);
	const categories = categoryIds.map((id) => {
		const direct = rows.filter((r) => r.cat === id).reduce((n, r) => n + r.qtt, 0);
		const fromOptions = extra.filter((o) => catOf.get(o.target) === id).reduce((n, o) => n + o.qtt, 0);
		return { id, name: catName.get(id) || 'Categoria ' + id, total: direct + fromOptions, fromOptions };
	});
	return { total, items: mine.map(({ id, name, qtt }) => ({ id, name, qtt })), categories };
}

// Insumos dos produtos sem ficha que têm opções (ex. "Combo Individual": o cliente escolhe burger,
// batata e bebida). Cada opção escolhida entra como se fosse vendida, com a ficha do produto dela.
// Produtos COM ficha não mudam: a ficha já tem o que vai dentro (evita contar o burger duas vezes).
//   sold:   [{ id, name, qtt }]  (já agrupados por produto)
//   raw:    [{ name, qtt, parentId, parent }]  opções escolhidas dentro de cada produto
//   hasFicha(item) → bool · canonOf(id) → id principal do grupo · targetOf(nome da opção) → { id, name } | null | 'none'
function expandOptions(sold, raw, { hasFicha, canonOf = (id) => id, targetOf }) {
	const out = sold.map((x) => ({ ...x }));
	const parents = new Map(out.filter((x) => x.id != null).map((x) => [x.id, x]));
	const extra = new Map();
	for (const o of raw || []) {
		const parent = o.parentId != null ? parents.get(canonOf(o.parentId)) : null;
		if (!parent || hasFicha(parent)) continue;
		const t = targetOf(o.name);
		if (t === 'none') continue;
		parent.covered = true;
		const k = t ? 'id' + t.id : 'nome' + key(o.name);
		const x = extra.get(k) || { id: t ? t.id : null, name: t ? t.name : o.name, qtt: 0, via: [], fromOptions: true };
		x.qtt += o.qtt;
		if (!x.via.includes(parent.name)) x.via.push(parent.name);
		extra.set(k, x);
	}
	return [...out, ...extra.values()];
}

// Período contado. today = 'AAAA-MM-DD' (fuso de São Paulo).
// - "hoje": só o dia de hoje; vira o dia, zera sozinho.
// - "intervalo" (padrão, inclusive configs antigas): de startDate até endDate (sem fim = até hoje).
// live = o período inclui hoje (os números ainda sobem); empty = começa no futuro, nada a contar.
function periodo(cfg, today) {
	if (cfg.period === 'hoje') return { period: 'hoje', start: today, end: today, live: true, empty: false };
	const start = cfg.startDate || today;
	const end = cfg.endDate && cfg.endDate < today ? cfg.endDate : today;
	return { period: 'intervalo', start, end, live: end === today, empty: start > end };
}

module.exports = { key, guessProduct, resolveOptions, tally, expandOptions, periodo };
