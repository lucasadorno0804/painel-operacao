// Fichas técnicas: lê a planilha de precificação (.xlsx) e calcula quanto de cada insumo
// foi gasto com os produtos vendidos. Sem dependências: o .xlsx é um zip de XMLs.
//
// Da planilha usamos duas abas:
//   "Fichas Técnicas" → blocos de 4 colunas (insumo, custo unitário, quantidade, total)
//   "Insumos"         → unidade, rendimento e de qual ficha sai cada preparo
// Os valores são os que o Excel deixou calculados na última vez que a planilha foi salva.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const FILE = process.env.FICHAS || path.join(__dirname, 'fichas.json');
let model = null;
// Por planilha carregada: palpites já feitos (o mesmo nome aparece em todo dia do histórico e em
// cada consulta) e os índices de fichas e insumos. Trocar o model zera tudo sozinho.
const caches = new WeakMap();
function cacheOf() {
	let c = caches.get(model);
	if (!c) caches.set(model, (c = { guess: new Map(), ins: new Map(), idx: null }));
	return c;
}
const remember = (m, k, fn) => { if (!m.has(k)) m.set(k, fn()); return m.get(k); };
// ficha pela chave · insumo pelo nome normalizado e pelo nome exato (o primeiro com o nome)
function indexes() {
	const c = cacheOf();
	if (!c.idx) {
		const ins = new Map();
		const byName = new Map();
		for (const i of model.insumos) {
			if (!ins.has(key(i.name))) ins.set(key(i.name), i);
			if (!byName.has(i.name)) byName.set(i.name, i);
		}
		c.idx = { byKey: new Map(model.fichas.map((f) => [f.key, f])), ins, byName };
	}
	return c.idx;
}

// ---------- leitura do .xlsx ----------

function unzip(buf) {
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) {
		if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
	}
	if (eocd < 0) throw new Error('O arquivo não é uma planilha .xlsx');
	const count = buf.readUInt16LE(eocd + 10);
	let p = buf.readUInt32LE(eocd + 16);
	const entries = new Map();
	for (let k = 0; k < count; k++) {
		if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Planilha corrompida');
		const method = buf.readUInt16LE(p + 10);
		const size = buf.readUInt32LE(p + 20);
		const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
		const local = buf.readUInt32LE(p + 42);
		entries.set(buf.toString('utf8', p + 46, p + 46 + nl), { method, size, local });
		p += 46 + nl + el + cl;
	}
	return (name) => {
		const e = entries.get(name);
		if (!e) return null;
		const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
		const raw = buf.subarray(start, start + e.size);
		return (e.method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
	};
}

const decode = (s) => String(s)
	.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
	.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
	.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function sharedStrings(xml) {
	if (!xml) return [];
	return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
		decode([...m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
}

const colNum = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colName = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

// Map "B12" → { v, f }
function readSheet(xml, ss) {
	const cells = new Map();
	for (const m of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
		const [, ref, attrs, body = ''] = m;
		const t = (attrs.match(/\st="([^"]*)"/) || [])[1];
		const v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
		const f = (body.match(/<f[^>]*>([\s\S]*?)<\/f>/) || [])[1];
		let val = null;
		if (t === 's') val = ss[Number(v)] ?? null;
		else if (t === 'str') val = v == null ? null : decode(v);
		else if (t === 'inlineStr') val = decode([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
		else if (t === 'e') val = { error: v };
		else if (t === 'b') val = v === '1';
		else if (v != null) val = Number(v);
		cells.set(ref, { v: val, f: f == null ? null : decode(f) });
	}
	return cells;
}

function workbook(buf) {
	const read = unzip(buf);
	const wb = read('xl/workbook.xml');
	const rels = read('xl/_rels/workbook.xml.rels');
	if (!wb || !rels) throw new Error('O arquivo não é uma planilha .xlsx');
	const ss = sharedStrings(read('xl/sharedStrings.xml'));
	const targets = new Map([...rels.matchAll(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2]]));
	const sheets = [...wb.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)].map((m) => ({ name: decode(m[1]), rid: m[2] }));
	return {
		names: sheets.map((s) => s.name),
		sheet(match) {
			const s = sheets.find((x) => match.test(x.name));
			return s ? this.read(s.name) : null;
		},
		read(name) {
			const s = sheets.find((x) => x.name === name);
			if (!s) return null;
			const target = targets.get(s.rid).replace(/^\/?(xl\/)?/, 'xl/');
			return readSheet(read(target), ss);
		},
	};
}

// ---------- modelo ----------

const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);
const text = (x) => (x == null || typeof x === 'object' ? '' : String(x).trim());
const key = (s) => text(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');

function unitOf(u) {
	const s = key(u);
	if (/^(g|gr|grama|gramas)$/.test(s) || s.startsWith('gram')) return 'g';
	if (s === 'kg' || s.startsWith('quilo')) return 'kg';
	if (s === 'ml' || s.startsWith('mili')) return 'ml';
	if (s === 'l' || s.startsWith('litro')) return 'l';
	return 'un';
}

function parse(buf, fileName) {
	const wb = workbook(buf);
	const I = wb.sheet(/insumos/i);
	const cell = (S, c, r) => (S.get(colName(c) + r) || {}).v;

	// Abas de fichas: "Fichas Técnicas" (antiga, tudo junto) ou "Fichas de Venda" + "Preparos".
	// Chave de cada ficha = coluna do custo, com "P:" na aba de Preparos (ex. "JU", "P:CO").
	const fichaSheets = wb.names.filter((n) => /fichas|preparo/i.test(n));
	if (!fichaSheets.length) throw new Error('Não achei a aba de fichas técnicas na planilha (abas: ' + wb.names.join(', ') + ')');
	const prefixOf = new Map(fichaSheets.map((n) => [n, /preparo/i.test(n) ? 'P:' : '']));
	// referência a um custo de ficha numa fórmula: 'Aba'!$JU$3 → chave da ficha
	const linkOf = (f) => {
		for (const m of String(f || '').matchAll(/(?:'([^']+)'|([^\s'!=(),+*\/-]+))!\$?([A-Z]+)\$?3\b/g)) {
			const sheet = m[1] || m[2];
			if (prefixOf.has(sheet)) return prefixOf.get(sheet) + m[3];
		}
		return null;
	};
	// Fichas: blocos de 4 colunas a partir da B (nome na linha 2, custo na 3, insumos da linha 5 em diante)
	const fichas = [];
	for (const sheetName of fichaSheets) {
		const F = wb.read(sheetName);
		let lastCol = 0;
		let lastRow = 5;
		for (const ref of F.keys()) {
			const m = ref.match(/^([A-Z]+)(\d+)$/);
			if (m[2] === '2') lastCol = Math.max(lastCol, colNum(m[1]));
			lastRow = Math.max(lastRow, Number(m[2]));
		}
		for (let c = 2; c <= lastCol; c += 4) {
			const name = text(cell(F, c, 2));
			if (!name) continue;
			const items = [];
			for (let r = 5; r <= Math.min(lastRow, 400); r++) {
				const ing = text(cell(F, c, r));
				if (!ing) continue;
				items.push({ name: ing, qty: num(cell(F, c + 2, r)) || 0, unitCost: num(cell(F, c + 1, r)) });
			}
			fichas.push({ key: prefixOf.get(sheetName) + colName(c + 3), name, cost: num(cell(F, c + 3, 3)), items, sheet: sheetName });
		}
	}

	// Insumos: unidade, rendimento (quantidade que a receita rende) e ficha de origem dos preparos
	const insumos = [];
	if (I) {
		let header = 0;
		for (let r = 1; r <= 10 && !header; r++) if (key(cell(I, 4, r)) === 'item') header = r;
		if (!header) header = 2;
		for (let r = header + 1; r <= header + 2000; r++) {
			const name = text(cell(I, 4, r));
			if (!name) { if (!I.has('D' + (r + 1)) && !I.has('D' + (r + 2))) break; continue; }
			const e = I.get('E' + r) || {};
			const link = linkOf(e.f);
			const E = num(e.v), G = num(cell(I, 7, r));
			let unitCost = num(cell(I, 8, r));
			// sem o resultado salvo da coluna H, faz a mesma conta dela: custo (E) ÷ quantidade (G).
			// A coluna J é o preço da compra/receita inteira, também dividida por G.
			const J = num(cell(I, 10, r));
			if (unitCost == null && G) unitCost = E != null ? E / G : J != null ? J / G : null;
			insumos.push({
				name,
				unit: unitOf(cell(I, 6, r)),
				yield: G,
				unitCost,
				tipo: text(cell(I, 9, r)),
				fichaKey: link,
			});
		}
	}
	if (!fichas.length) throw new Error('A aba de fichas técnicas está vazia');

	// Recalcula os custos como as fórmulas da planilha fazem, sem confiar nos resultados salvos
	// (um arquivo gravado fora do Excel pode vir sem eles ou com valores antigos):
	//   ingrediente da ficha → custo unitário na aba Insumos (o PROCV da coluna "Valor unitário")
	//   preparo              → custo da receita ÷ rendimento (coluna "Quant." da aba Insumos)
	//   ficha                → soma de quantidade × custo unitário
	const look = (s) => text(s).toLowerCase(); // PROCV exato: ignora maiúsculas, não ignora acentos
	const insByName = new Map();
	for (const i of insumos) if (!insByName.has(look(i.name))) insByName.set(look(i.name), i);
	const byKey = new Map(fichas.map((f) => [f.key, f]));
	const done = new Map();
	const unitOfIns = (ins, seen) => {
		const f = ins.fichaKey && ins.yield > 0 && byKey.get(ins.fichaKey);
		if (!f) return ins.unitCost; // comprado: custo ÷ quantidade da compra
		const c = costOf(f, seen);
		return c == null ? ins.unitCost : c / ins.yield;
	};
	const costOf = (f, seen = new Set()) => {
		if (done.has(f.key)) return done.get(f.key);
		if (seen.has(f.key)) return f.cost; // receita circular: fica o valor salvo
		seen.add(f.key);
		let total = 0;
		for (const it of f.items) {
			const ins = insByName.get(look(it.name));
			const u = ins ? unitOfIns(ins, seen) : it.unitCost;
			if (u != null) it.unitCost = u;
			if (it.unitCost != null) total += it.qty * it.unitCost;
		}
		if (f.cost == null || Math.abs(f.cost - total) > 0.005) f.costSaved = f.cost;
		f.cost = total;
		done.set(f.key, total);
		return total;
	};
	for (const f of fichas) costOf(f);
	for (const i of insumos) i.unitCost = unitOfIns(i, new Set());

	// Papel de cada ficha. A aba Cardápio aponta para a ficha do que é VENDIDO (ex. a marmita de
	// Picadinho, 200 g); a aba Insumos aponta para a ficha da RECEITA (ex. o Picadinho de 2 kg,
	// que rende 3,1 kg). Fichas com o mesmo nome só se distinguem por isso.
	const C = wb.sheet(/card[aá]pio/i);
	const menuNames = new Map(); // chave da ficha → nomes no cardápio
	if (C) {
		for (const [ref, x] of C) {
			const m = ref.match(/^C(\d+)$/);
			const link = m && linkOf(x.f);
			if (!link) continue;
			const nm = text(cell(C, 2, Number(m[1])));
			if (!menuNames.has(link)) menuNames.set(link, []);
			if (nm) menuNames.get(link).push(nm);
		}
	}
	const preparoKeys = new Set(insumos.map((i) => i.fichaKey).filter(Boolean));
	for (const f of fichas) {
		f.sold = menuNames.has(f.key);
		f.preparo = preparoKeys.has(f.key);
		f.menuNames = menuNames.get(f.key) || [];
	}
	return { fileName, importedAt: new Date().toISOString(), fichas, insumos, hasMenu: !!C };
}

// ---------- fichas extras (fichas-extras.json): fichas que não estão na planilha ----------
// Somadas à planilha importada ao carregar (importar a planilha de novo não apaga estas).
// Ingrediente com o nome de um insumo da planilha usa o preço da planilha; os novos vêm de "insumos".
const EXTRAS = process.env.FICHAS_EXTRAS || path.join(__dirname, 'fichas-extras.json');

function withExtras(m) {
	if (!m) return m;
	let x;
	try { x = JSON.parse(fs.readFileSync(EXTRAS, 'utf8')); } catch { m.extras = null; return m; }
	const byName = new Map();
	for (const i of m.insumos) if (!byName.has(key(i.name))) byName.set(key(i.name), i);
	for (const i of x.insumos || []) {
		if (!i || !text(i.name) || byName.has(key(i.name))) continue;
		const n = { name: text(i.name), unit: unitOf(i.unit) || text(i.unit), unitCost: Number(i.unitCost), tipo: 'Extra' };
		m.insumos.push(n);
		byName.set(key(n.name), n);
	}
	const warnings = [];
	let count = 0;
	for (const f of x.fichas || []) {
		if (!f || !text(f.name)) continue;
		const k = 'X:' + key(f.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
		if (m.fichas.some((g) => g.key === k)) continue;
		const items = (f.items || []).map((it) => {
			const ins = byName.get(key(it.name));
			const qty = Number(it.qty) || 0;
			const custo = Number(it.custo);
			// "custo" = custo da linha na própria ficha: vale mais que o preço da planilha
			if (it.custo != null && isFinite(custo) && qty > 0) {
				if (!ins) warnings.push(`${f.name}: insumo "${it.name}" não está na planilha nem em "insumos" (usa o custo da ficha)`);
				return { name: ins ? ins.name : text(it.name), qty, unitCost: custo / qty, fixedCost: true };
			}
			if (!ins || ins.unitCost == null) warnings.push(`${f.name}: insumo "${it.name}" não está na planilha nem em "insumos"`);
			return { name: ins ? ins.name : text(it.name), qty, unitCost: ins && ins.unitCost != null ? ins.unitCost : 0 };
		});
		m.fichas.push({ key: k, name: text(f.name), cost: items.reduce((s, i) => s + i.qty * i.unitCost, 0), items, sheet: 'fichas-extras.json', sold: true, menuNames: f.menuNames || [] });
		count++;
	}
	m.extras = { fichas: count, warnings };
	return m;
}

function load() {
	try { model = withExtras(JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { model = null; }
	return model;
}

function importXlsx(buf, fileName) {
	const m = parse(buf, fileName);
	fs.writeFileSync(FILE, JSON.stringify(m));
	model = withExtras(m);
	return info();
}

function info() {
	if (!model) return null;
	return { fileName: model.fileName, importedAt: model.importedAt, fichas: model.fichas.length, insumos: model.insumos.length, extras: model.extras || null };
}

function list() {
	// role: 'venda' (está no Cardápio) | 'preparo' (receita usada como insumo) | 'outra'
	return model ? model.fichas.map((f) => ({ key: f.key, name: f.name, cost: f.cost, role: roleOf(f), menuNames: f.menuNames || [] })) : [];
}

function roleOf(f) {
	if (f.sold) return 'venda';
	if (f.preparo) return 'preparo';
	return 'outra';
}

// ---------- produto da Saipos → ficha ----------

const simple = (s) => key(s).replace(/burguer/g, 'burger').replace(/cheedar/g, 'cheddar').replace(/[^a-z0-9]/g, '');

function similarity(a, b) {
	if (!a || !b) return 0;
	const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
	for (let j = 1; j <= b.length; j++) d[0][j] = j;
	for (let i = 1; i <= a.length; i++)
		for (let j = 1; j <= b.length; j++)
			d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
	return 1 - d[a.length][b.length] / Math.max(a.length, b.length);
}

// Sugestão automática pelo nome (o usuário pode trocar nos ajustes)
function guess(productName) {
	if (!model) return null;
	return remember(cacheOf().guess, String(productName), () => guessNow(productName));
}
function guessNow(productName) {
	// o nome no cardápio da Saipos pode ter o canal: "Feijoada - Delivery", "Fritas Ifood", "Combo CASA Salão"
	productName = key(productName).replace(/\b(delivery|ifood|salao|copia)\b/g, ' ');
	const p = simple(productName);
	if (!p) return null;
	// palavras inteiras: "No beef - vegetariano" contém "no beef", mas "Pocket chicken" não contém "t chicken"
	const words = (s) => ' ' + key(s).replace(/burguer/g, 'burger').replace(/cheedar/g, 'cheddar').replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
	const pw = words(productName);
	// Com a aba Cardápio, receitas (preparos) não são sugeridas: o que se vende é a ficha do Cardápio
	// (a marmita de Picadinho, não a receita de 2 kg com o mesmo nome)
	const sellable = (f) => !model.hasMenu || f.sold || !f.preparo;
	const cands = [];
	for (const f of model.fichas) {
		if (!f.items.length || !sellable(f)) continue;
		for (const n of [f.name, ...(f.menuNames || [])]) {
			if (!/^combo/.test(simple(n)) === !/^combo/.test(p)) cands.push({ f, n });
		}
	}
	// vendidas no Cardápio primeiro, em caso de empate
	cands.sort((a, b) => (b.f.sold === true) - (a.f.sold === true));
	let best = cands.find((c) => simple(c.n) === p);
	if (!best) best = cands.filter((c) => simple(c.n).length >= 4 && pw.includes(words(c.n))).sort((a, b) => simple(b.n).length - simple(a.n).length)[0];
	// o contrário: a ficha tem todas as palavras do produto ("Combo Cheddar" → "COMBO - Cheedar Cream").
	// Precisa de pelo menos uma palavra além de "combo"; fica com a ficha de nome mais curto.
	if (!best) {
		const pws = pw.trim().split(' ').filter(Boolean);
		if (pws.filter((x) => x !== 'combo' && x.length >= 4).length) {
			best = cands.filter((c) => { const cw = words(c.n); return pws.every((x) => cw.includes(' ' + x + ' ')); })
				.sort((a, b) => simple(a.n).length - simple(b.n).length)[0];
		}
	}
	if (!best) {
		const scored = cands.map((c) => [c, similarity(p, simple(c.n))]).sort((a, b) => b[1] - a[1])[0];
		if (scored && scored[1] >= 0.8) best = scored[0];
	}
	return best ? best.f.key : null;
}

// ---------- revenda: produto comprado pronto (bebidas) = 1 unidade de um insumo ----------
// Chave "ins:<nome do insumo>". Só insumos comprados (sem receita) e contados por unidade.

const resaleInsumos = () => (model ? model.insumos.filter((i) => !i.fichaKey && i.unit === 'un' && i.unitCost != null) : []);
const STOP = new Set(['refrigerante', 'de', 'do', 'da', 'pronto', 'integral', 'nectar', 'garrafa', 'sabor', 'lata', 'long', 'neck', 'crystal', 'original', 'diversos', 'ml', 'un', 'und']);
function drinkTokens(s) {
	const t = key(s)
		.replace(/refrigerante/g, ' ')
		.replace(/sem acucar/g, ' zero ')
		.replace(/\bs\/\s*/g, 'sem ').replace(/\bc\/\s*/g, 'com ')
		.replace(/(\d+)\s*(ml|l)\b/g, (m, n, u) => ' ' + (u === 'l' ? n + 'l' : Math.round(Number(n) / 10) * 10 + 'ml') + ' ')
		.replace(/[^a-z0-9]+/g, ' ')
		.split(' ')
		.filter((x) => x && !STOP.has(x) && !/^\d{1,2}$/.test(x));
	return { words: t.filter((x) => !/^\d+(ml|l)$/.test(x)), size: t.find((x) => /^\d+(ml|l)$/.test(x)) || null };
}

// Sugestão do insumo de revenda pelo nome: as palavras de um têm que estar todas no outro
// ("Coca-Cola sem Açúcar 350ml" → "COCA-COLA ZERO LATA 350ML"); o tamanho desempata (lata x KS).
function guessInsumo(productName) {
	if (!model) return null;
	return remember(cacheOf().ins, String(productName), () => guessInsumoNow(productName));
}
function guessInsumoNow(productName) {
	const p = drinkTokens(productName);
	if (!p.words.length) return null;
	let best = null;
	let score = 0;
	for (const i of resaleInsumos()) {
		const q = drinkTokens(i.name);
		if (!q.words.length) continue;
		const common = p.words.filter((w) => q.words.includes(w)).length;
		const subset = common === q.words.length || common === p.words.length;
		if (!subset || !(common >= 2 || (common === 1 && p.words.find((w) => q.words.includes(w)).length >= 6))) continue;
		const sc = common / new Set([...p.words, ...q.words]).size + (p.size && p.size === q.size ? 0.25 : 0);
		if (sc > score) [best, score] = [i, sc];
	}
	return best ? 'ins:' + best.name : null;
}

function resaleList() {
	return resaleInsumos().map((i) => ({ key: 'ins:' + i.name, name: i.name, cost: i.unitCost, role: 'revenda' }));
}

function fichaFor(product, map) {
	const chosen = map && map[String(product.id)];
	if (chosen === 'none') return { key: null, auto: false };
	if (chosen) return { key: chosen, auto: false };
	// sem ficha pelo nome: pode ser revenda (bebida comprada pronta)
	return { key: guess(product.name) || guessInsumo(product.name), auto: true };
}

// ---------- consumo ----------

// sold: [{ id, name, qtt }]  ·  mode: 'preparos' (como sai da cozinha) | 'materia' (abre os preparos)
//   | 'cozinha' (abre só os lanches montados, ex. o X - Burguer do combo, e para nos preparos de verdade)
// "Remover - Picles de pepino" → ['picles', 'pepino'] · "Sem molho" → ['molho']
function removalWords(name) {
	return key(name)
		.replace(/^(remover|retirar|tirar|sem)\b\s*[-:]?\s*/, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim()
		.split(' ')
		.filter((w) => w.length >= 3 && w !== 'com' && w !== 'sem');
}
const isRemoval = (name) => /^(remover|retirar|tirar|sem)\b/.test(key(name));

// Ingrediente da ficha com esse nome: as palavras de um estão todas no outro ("Picles" ↔ "Picles de pepino").
// Procura primeiro na ficha, depois dentro dos preparos dela (até 2 níveis). factor = quanto do
// ingrediente vai em 1 unidade do produto, em múltiplos da quantidade da linha da ficha.
function findIngredient(ficha, words, byKey, ins, depth = 0, factor = 1) {
	if (!words.length || depth > 2) return null;
	const match = (n) => { const w = removalWords(n); return w.length && (words.every((x) => w.includes(x)) || w.every((x) => words.includes(x))); };
	const here = ficha.items.filter((it) => match(it.name));
	const names = new Set(here.map((it) => key(it.name)));
	if (names.size > 1) return 'ambíguo';
	if (here.length) return { it: here[0], factor };
	for (const it of ficha.items) {
		const info = ins.get(key(it.name));
		const sub = info && info.fichaKey && info.yield > 0 && byKey.get(info.fichaKey);
		if (!sub) continue;
		const m = findIngredient(sub, words, byKey, ins, depth + 1, (factor * it.qty) / info.yield);
		if (m) return m;
	}
	return null;
}

// Lanche montado na hora (ficha em "un" que rende 1, ex. "X - Burguer" usado no combo): não é preparo da cozinha.
const isMontagem = (info) => !!(info && info.fichaKey && info.unit === 'un' && !(info.yield > 1));
// Preparo de verdade: receita feita antes, em lote (molhos, picles, pulled pork...)
const isKitchen = (info) => !!(info && info.fichaKey && !isMontagem(info));

function consumption(sold, map, mode) {
	if (!model) return null;
	const { byKey, ins, byName } = indexes();

	const acc = new Map();
	const add = (name, qty, unitCost) => {
		const info = ins.get(key(name));
		const k = key(name);
		const row = acc.get(k) || { name, unit: info ? info.unit : 'un', qty: 0, cost: 0, preparo: mode === 'cozinha' ? isKitchen(info) : !!(info && info.fichaKey), semCusto: false };
		row.qty += qty;
		if (unitCost == null) row.semCusto = true;
		else row.cost += qty * unitCost;
		acc.set(k, row);
	};
	// abre a receita do ingrediente? matéria-prima: todo preparo · cozinha: só lanche montado
	const opens = (it, info) => !it.fixedCost && !!(info && info.fichaKey) && (mode === 'materia' || (mode === 'cozinha' && isMontagem(info)));
	const expand = (ficha, factor, depth, seen) => {
		for (const it of ficha.items) {
			const q = it.qty * factor;
			if (!q) continue;
			const info = ins.get(key(it.name));
			const sub = opens(it, info) && byKey.get(info.fichaKey);
			if (sub && info.yield > 0 && depth < 6 && !seen.has(sub.key)) {
				expand(sub, q / info.yield, depth + 1, new Set([...seen, sub.key]));
			} else {
				add(it.name, q, it.unitCost);
			}
		}
	};

	const products = [];
	const done = []; // { p, ficha } já somados, para achar onde descontar as remoções
	let units = 0;
	for (const p of sold) {
		const { key: fk, auto } = fichaFor(p, map);
		// revenda: 1 unidade do insumo por venda (ex. 1 lata de Coca)
		const resale = fk && fk.startsWith('ins:') && byName.get(fk.slice(4));
		if (resale) {
			products.push({ id: p.id, name: p.name, names: p.names, via: p.via, covered: p.covered, fromOptions: p.fromOptions, qtt: p.qtt, ficha: resale.name + ' (revenda)', fichaKey: fk, auto, unitCost: resale.unitCost });
			units += p.qtt;
			add(resale.name, p.qtt, resale.unitCost);
			continue;
		}
		const ficha = fk && byKey.get(fk);
		products.push({ id: p.id, name: p.name, names: p.names, via: p.via, covered: p.covered, fromOptions: p.fromOptions, qtt: p.qtt, ficha: ficha ? ficha.name : null, fichaKey: ficha ? ficha.key : null, auto, unitCost: ficha ? ficha.cost : null });
		if (!ficha) continue;
		units += p.qtt;
		expand(ficha, p.qtt, 0, new Set([ficha.key]));
		done.push({ p, ficha });
	}

	// Remoções ("Remover - Tomate", "Sem molho"): o ingrediente não foi usado, desconta da ficha.
	// Procura na ficha do produto e, se não achar, dentro dos preparos dela (ex. o burger de um combo).
	// Se não achar, ou se mais de um ingrediente bater com o nome, não desconta e avisa.
	const removals = { applied: [], unresolved: [] };
	const unexpand = (it, units) => {
		const q = it.qty * units;
		const info = ins.get(key(it.name));
		const sub = opens(it, info) && byKey.get(info.fichaKey);
		if (sub && info.yield > 0) expand(sub, -q / info.yield, 1, new Set([sub.key]));
		else add(it.name, -q, it.unitCost);
		const row = acc.get(key(it.name));
		if (row) row.removed = (row.removed || 0) + q;
	};
	for (const p of sold) {
		for (const r of p.removals || []) {
			const words = removalWords(r.name);
			const own = done.find((d) => d.p === p);
			// combo sem ficha: a remoção vale para o que foi escolhido dentro dele
			const targets = own ? [own] : done.filter((d) => (d.p.via || []).includes(p.name));
			let found = null;
			let reason = targets.length ? 'ingrediente não está na ficha' : 'produto sem ficha';
			for (const t of targets) {
				const m = findIngredient(t.ficha, words, byKey, ins);
				if (m === 'ambíguo') { reason = 'mais de um ingrediente com esse nome'; continue; }
				if (m) { found = { t, m }; break; }
			}
			const qtt = Math.min(r.qtt, p.qtt);
			if (!found || !words.length) {
				removals.unresolved.push({ product: p.name, name: r.name, qtt: r.qtt, reason: words.length ? reason : 'nome sem ingrediente' });
				continue;
			}
			unexpand(found.m.it, qtt * found.m.factor);
			removals.applied.push({ product: p.name, name: r.name, qtt, ingredient: found.m.it.name, ficha: found.t.ficha.name });
		}
	}
	const rows = [...acc.values()].filter((r) => Math.abs(r.qty) > 1e-9 || r.removed).sort((a, b) => b.cost - a.cost || b.qty - a.qty);
	const totalCost = rows.reduce((s, r) => s + r.cost, 0);
	return { mode, rows, products, totalCost, unitsWithFicha: units, fichas: info(), removals };
}

// Preparos da cozinha com a receita: [{ name, unit, yield, unitCost, items: [{ name, qty, unit, preparo }] }]
function kitchenPreparos() {
	if (!model) return [];
	const { byKey, ins } = indexes();
	const seen = new Set();
	return model.insumos.filter((i) => isKitchen(i) && !seen.has(key(i.name)) && seen.add(key(i.name))).map((i) => {
		const f = byKey.get(i.fichaKey);
		return {
			name: i.name,
			unit: i.unit,
			yield: i.yield,
			unitCost: i.unitCost,
			ficha: f ? f.name : null,
			items: f ? f.items.filter((it) => it.qty).map((it) => { const x = ins.get(key(it.name)); return { name: it.name, qty: it.qty, unit: x ? x.unit : null, preparo: isKitchen(x) }; }) : [],
		};
	});
}

// unidade de um insumo pelo nome (para os preparos que não estão na planilha)
const unitOfInsumo = (name) => { const i = model && indexes().ins.get(key(name)); return i ? i.unit : null; };

load();
module.exports = { importXlsx, info, list, guess, guessInsumo, resaleList, fichaFor, consumption, load, similarity, isRemoval, kitchenPreparos, unitOfInsumo };
