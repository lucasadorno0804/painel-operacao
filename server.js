// Contador de burgers — servidor sem dependências (Node 18+)
// Serve a tela em /public e expõe GET /api/count.
// Em /ajustes dá para escolher os produtos, a meta, o título e a data de início.

const http = require('http');
const fs = require('fs');
const path = require('path');
const auth = require('./auth');
const { getBurgerCount, init, products, sold, options, explore, kanban, comissao, coletor } = require('./source');
const comissaoCalc = require('./comissao');
const atrasos = require('./atrasos');
const tunnel = require('./tunnel');
const fichas = require('./fichas');
const grupos = require('./grupos');
const contagem = require('./contagem');
const preparos = require('./preparos');

// Rede de segurança: uma promessa rejeitada sem tratamento derrubava o contador inteiro (a TV apagava).
// Agora só registra o erro e continua; o coletor da Saipos recomeça sozinho na próxima volta.
process.on('unhandledRejection', (err) => console.error(new Date().toLocaleTimeString('pt-BR'), '[erro sem tratamento]', err && err.stack ? err.stack : err));

const CONFIG_FILE = process.env.CONFIG || path.join(__dirname, 'config.json');
// primeira vez (instalação nova ou cópia do GitHub): começa pelo exemplo, sem PIN
if (!fs.existsSync(CONFIG_FILE) && fs.existsSync(path.join(__dirname, 'config.example.json'))) fs.copyFileSync(path.join(__dirname, 'config.example.json'), CONFIG_FILE);
const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));

// Relê o config.json quando ele muda (meta, título, data, produto, intervalo) sem reiniciar.
// Atualiza os mesmos objetos, porque o coletor da Saipos guarda referência a config.saipos.
fs.watchFile(CONFIG_FILE, { interval: 2000 }, () => {
	try {
		const next = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
		// mesmo objeto (o coletor guarda referência), mas sem as chaves que saíram do arquivo
		// (ex. apagar a data "Até" volta a contar até hoje)
		const saipos = config.saipos || {};
		for (const k of Object.keys(saipos)) if (!(k in (next.saipos || {}))) delete saipos[k];
		Object.assign(saipos, next.saipos);
		Object.assign(config, next, { saipos });
		cache = { at: 0, data: null };
		console.log('config.json recarregado');
	} catch (err) {
		console.error('config.json inválido, mantendo o anterior:', err.message);
	}
});
const PORT = process.env.PORT || config.port || 3000;
const PUBLIC = path.join(__dirname, 'public');

const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.mp3': 'audio/mpeg',
};

// Cache curto para não martelar a API da Saipos se várias telas estiverem abertas
let cache = { at: 0, data: null };

const canEdit = (req) => auth.canEdit(req, req.headers['x-pin'], config.adminPin);

function send(res, code, obj) {
	res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(obj));
}

// Grava num arquivo temporário e troca: se a energia cair no meio, o config.json antigo continua inteiro
function writeConfig(obj) {
	const tmp = CONFIG_FILE + '.tmp';
	fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
	fs.renameSync(tmp, CONFIG_FILE);
}

// Sobre quais pedidos a meta é medida: "todos", "delivery" (delivery + balcão) ou "salao" (mesa + ficha)
const goalScopeOf = (v) => (v === 'delivery' || v === 'salao' ? v : 'todos');

function settingsView(req) {
	const p = products();
	const s = config.saipos || {};
	const productIds = (s.productIds || []).map(Number);
	// ficha usada por cada produto do cardápio (escolhida ou sugerida pelo nome): o consumo usa todos os vendidos
	// produtos iguais com nomes diferentes (delivery/salão) usam a ficha do grupo
	const canon = grupos.groups(p.list, s.sameAs);
	const eff = grupos.groupFichaMap(s.fichaMap, canon);
	const byId = new Map(p.list.map((x) => [x.id, x]));
	const fichaOf = {};
	for (const prod of p.list) fichaOf[prod.id] = fichas.fichaFor(byId.get(canon.get(prod.id)), eff);
	return {
		fichas: { info: fichas.info(), list: fichas.list(), resale: fichas.resaleList(), map: s.fichaMap || {}, of: fichaOf },
		groups: Object.fromEntries(canon),
		sameAs: s.sameAs || {},
		title: config.title,
		goal: config.goal,
		goalEnabled: config.goalEnabled !== false,
		goalScope: goalScopeOf(config.goalScope),
		source: config.source,
		startDate: s.startDate,
		endDate: s.endDate || '',
		period: s.period === 'hoje' ? 'hoje' : 'intervalo',
		range: rangeNow(),
		everySeconds: s.everySeconds,
		productIds,
		categoryIds: (s.categoryIds || []).map(Number),
		mainCount: s.mainCount === 'pedidos' ? 'pedidos' : 'itens',
		// opções vendidas dentro dos produtos (ex. burger escolhido no combo) e o produto em que contam
		options: options(),
		optionMap: s.optionMap || {},
		products: p.list,
		productsAt: p.at,
		hasPin: !!config.adminPin,
		links: linksView(),
		local: auth.isLocal(req),
	};
}

function linksView() {
	const lan = tunnel.lanAddress();
	return {
		local: `http://localhost:${PORT}`,
		lan: lan ? `http://${lan}:${PORT}` : null,
		tunnelEnabled: config.tunnel !== false,
		tunnel: { ...tunnel.state },
	};
}

// Guarda só a chave "tunnel" no config.json (liga/desliga ao abrir o contador)
function saveTunnelFlag(on) {
	const next = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
	next.tunnel = on;
	writeConfig(next);
	config.tunnel = on;
}

async function readBody(req) {
	const buf = await readRaw(req, 1e5);
	try { return JSON.parse(buf.toString('utf8') || '{}'); } catch { throw new Error('JSON inválido'); }
}

function readRaw(req, limit) {
	return new Promise((resolve, reject) => {
		const parts = [];
		let size = 0;
		req.on('data', (c) => {
			size += c.length;
			if (size > limit) { reject(new Error('Arquivo grande demais')); req.destroy(); return; }
			parts.push(c);
		});
		req.on('end', () => resolve(Buffer.concat(parts)));
		req.on('error', reject);
	});
}

// Valida e grava no config.json (o watchFile acima recarrega o coletor)
function saveSettings(b) {
	const next = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
	next.saipos = next.saipos || {};
	const title = String(b.title || '').trim().slice(0, 60);
	if (!title) throw new Error('Escreva um título');
	const goalEnabled = b.goalEnabled !== false;
	const goal = Math.round(Number(b.goal));
	if (goalEnabled && !(goal > 0)) throw new Error('A meta precisa ser maior que zero');
	// período: "hoje" (zera todo dia) ou "intervalo" (data de início e, se quiser, data de fim).
	// Tela de ajustes antiga não manda: mantém o que estava.
	const period = b.period === 'hoje' || b.period === 'intervalo' ? b.period : next.saipos.period === 'hoje' ? 'hoje' : 'intervalo';
	const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
	if (period === 'intervalo' && !isDate(b.startDate)) throw new Error('Data de início inválida');
	const endDate = period === 'intervalo' && b.endDate ? String(b.endDate) : '';
	if (endDate && !isDate(endDate)) throw new Error('Data de fim inválida');
	if (endDate && endDate < b.startDate) throw new Error('A data de fim é antes da data de início');
	const ids = [...new Set((b.productIds || []).map(Number).filter((n) => n > 0))];
	// tela de ajustes antiga (aberta antes de atualizar) não manda categoryIds: mantém as que já estavam
	const catsIn = Array.isArray(b.categoryIds) ? b.categoryIds : next.saipos.categoryIds || [];
	const cats = [...new Set(catsIn.map(Number).filter((n) => n > 0))].slice(0, 12);
	// contador principal: itens vendidos (soma os produtos escolhidos) ou pedidos feitos (todos os pedidos da loja)
	const mainCount = b.mainCount === 'pedidos' ? 'pedidos' : b.mainCount === 'itens' ? 'itens' : next.saipos.mainCount === 'pedidos' ? 'pedidos' : 'itens';
	if (mainCount === 'itens' && !ids.length && !cats.length) throw new Error('Escolha pelo menos um produto ou uma categoria');
	const every = Math.max(5, Math.round(Number(b.everySeconds) || 15));
	next.title = title;
	next.goalEnabled = goalEnabled;
	if (goal > 0) next.goal = goal;
	// meta sobre os pedidos de delivery, do salão ou de todos (tela de ajustes antiga não manda: mantém)
	next.goalScope = goalScopeOf(b.goalScope !== undefined ? b.goalScope : next.goalScope);
	next.saipos.period = period;
	if (isDate(b.startDate)) next.saipos.startDate = b.startDate;
	if (endDate) next.saipos.endDate = endDate;
	else delete next.saipos.endDate;
	next.saipos.productIds = ids;
	next.saipos.categoryIds = cats;
	next.saipos.mainCount = mainCount;
	next.saipos.everySeconds = every;
	// produto → ficha técnica: "none" = não usa ficha, ausente = sugestão automática pelo nome
	if (b.fichaMap && typeof b.fichaMap === 'object') {
		const keys = new Set([...fichas.list(), ...fichas.resaleList()].map((f) => f.key));
		const map = {};
		for (const [id, v] of Object.entries(b.fichaMap)) {
			if (!(Number(id) > 0)) continue;
			if (v === 'none' || keys.has(v)) map[String(Number(id))] = v;
		}
		next.saipos.fichaMap = map;
	}
	// produtos iguais: id → id de outro produto do grupo, ou "none" para separar do grupo automático
	if (b.sameAs && typeof b.sameAs === 'object') {
		const same = {};
		for (const [k, v] of Object.entries(b.sameAs).slice(0, 2000)) {
			if (!(Number(k) > 0)) continue;
			if (v === 'none') same[String(Number(k))] = 'none';
			else if (Number(v) > 0 && Number(v) !== Number(k)) same[String(Number(k))] = Number(v);
		}
		next.saipos.sameAs = same;
	}
	// opção → produto em que ela conta: "none" = não conta, ausente = sugestão pelo nome
	if (b.optionMap && typeof b.optionMap === 'object') {
		const map = {};
		for (const [k, v] of Object.entries(b.optionMap).slice(0, 2000)) {
			const kk = String(k).slice(0, 200);
			if (v === 'none') map[kk] = 'none';
			else if (Number(v) > 0) map[kk] = Number(v);
		}
		next.saipos.optionMap = map;
	}
	if (typeof b.newPin === 'string' && b.newPin !== '') {
		if (!/^\d{4,8}$/.test(b.newPin)) throw new Error('O PIN deve ter de 4 a 8 números');
		next.adminPin = b.newPin;
	}
	writeConfig(next);
	// aplica já, sem esperar o watchFile
	Object.assign(config.saipos, next.saipos);
	Object.assign(config, next, { saipos: config.saipos });
	cache = { at: 0, data: null };
}

// Filtro opcional da tela de insumos: ?cats=1,2&ids=3,4 (categoria inteira ou produto avulso).
// Sem filtro entram todos os itens vendidos.
// repasse.json → Map(nome → parte recebida). Lido a cada pedido: mudou o arquivo, vale sem reiniciar.
function repasse() {
	const m = new Map();
	try {
		const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'repasse.json'), 'utf8'));
		for (const i of j.itens || []) {
			const r = Number(i.recebido);
			if (i && i.nome && isFinite(r) && r >= 0 && r <= 1) m.set(contagem.key(i.nome), r);
		}
	} catch {}
	return m;
}

const isAddon = (name) => /^adicionar\b/.test(contagem.key(name));

function insumosFilter(url, items, canon) {
	const list = (k) => new Set(String(url.searchParams.get(k) || '').split(',').filter((x) => x !== '').map(Number).filter((n) => n >= 0));
	const cats = list('cats'); // 0 = itens fora do cardápio (ex. "Diversos - …")
	const ids = list('ids');
	const on = cats.size > 0 || ids.size > 0;
	const catName = new Map(products().list.map((p) => [p.categoryId, p.category]));
	const byCat = new Map();
	for (const i of items) {
		const k = i.cat || 0;
		const c = byCat.get(k) || { id: k, name: catName.get(k) || 'Fora do cardápio', qtt: 0 };
		c.qtt += i.qtt;
		byCat.set(k, c);
	}
	return {
		// produto marcado no filtro leva junto os outros nomes do mesmo grupo
		items: on ? items.filter((i) => cats.has(i.cat || 0) || ids.has(i.id) || ids.has(canon.get(i.id)) ||
			(i.prod != null && (cats.has(i.prodCat) || ids.has(i.prod) || ids.has(canon.get(i.prod))))) : items,
		filter: { cats: [...cats], ids: [...ids] },
		options: {
			categories: [...byCat.values()].sort((a, b) => b.qtt - a.qtt),
			products: grupos.mergeSold(items, canon, products().list)
				.map((x) => ({ ...x, cat: (items.find((i) => canon.get(i.id) === x.id) || {}).cat }))
				.sort((a, b) => b.qtt - a.qtt),
		},
	};
}

// Itens vendidos → lista que as fichas gastam (itens de nome livre, combos pelas escolhas,
// adicionais e remoções). Usada pela tela de insumos e, dia a dia, pela tela de preparos.
// s = { items, options, resolved } (leitura atual ou um dia do histórico)
function prepareItems(s, url) {
	const list = products().list;
	const canon = grupos.groups(list, (config.saipos || {}).sameAs);
	// item de nome livre com quantidade no texto: "Diversos - 2 Pocket Cheese" gasta 2 fichas do Pocket Cheese.
	// Com "+", cada parte vira uma linha: "2 Pocket Cheese + 1 Coca 600ml." = 2 Pocket Cheese e 1 Coca 600ml.
	// A linha leva o produto de verdade (prod/prodCat) para o filtro por categoria ou produto achar ela.
	// nome sem espaços: "Cheese Burger" = "Cheeseburger"
	const nameKey = (n) => contagem.key(n).replace(/[^a-z0-9]/g, '');
	const byName = new Map(list.map((p) => [nameKey(p.name), p]));
	const eff = grupos.groupFichaMap((config.saipos || {}).fichaMap, canon);
	// repasse.json: itens em que a loja recebe só uma parte do preço (ex. promoção da 99 paga 40%)
	const recebido = repasse();
	const soldItems = s.items.map((x) => {
		const r = recebido.get(contagem.key(x.name));
		return r != null && x.value != null ? { ...x, value: x.value * r, sold: x.value } : x;
	}).flatMap((x) => {
		const t = x.id == null && String(x.name).match(/^(.+?) - (.+)$/);
		if (!t) return [x];
		const parts = t[2].split(/\s+\+\s+/).map((p) => p.trim().replace(/\.+$/, '')).filter(Boolean);
		const counted = parts.map((p) => p.match(/^(\d{1,2})\s*x?\s+(.+)$/i));
		if (parts.length < 2 && !counted[0]) {
			const prod = byName.get(nameKey(parts[0] || ''));
			if (!prod) return [x];
			// sem ficha pelo nome ("Diversos - Cheese Burger"): conta como o produto do texto, com a ficha dele
			if (!fichas.guess(x.name) && fichas.fichaFor(prod, eff).key) return [{ ...x, id: prod.id, prod: prod.id, prodCat: prod.categoryId }];
			return [{ ...x, prod: prod.id, prodCat: prod.categoryId }];
		}
		return parts.map((p, i) => {
			const m = counted[i];
			const name = (m ? m[2] : p).trim();
			const prod = byName.get(nameKey(name));
			return { ...x, name: `${name} (${x.qtt}× ${t[1]})`, qtt: x.qtt * (m ? Number(m[1]) : 1), value: i === 0 ? x.value : 0, from: x.name, prod: prod && prod.id, prodCat: prod && prod.categoryId };
		});
	});
	// sem url (histórico dos preparos): sem filtro
	const f = url ? insumosFilter(url, soldItems, canon) : { items: soldItems };
	// item de nome livre sem código ("Diversos - Cheeseburger", "Diversos - Escolha Sua Batata Frita."):
	// ganha um código próprio para as escolhas dele (o "Cheeseburger", a "Fritas Cajun") gastarem
	// as fichas, como num combo. Com ficha pelo nome (ex. "Diversos - Picadinho"), vale a ficha.
	const livre = new Map();
	f.items = f.items.map((x) => {
		if (x.id != null) return x;
		const id = 'livre:' + x.name;
		livre.set(x.name, id);
		return { ...x, id };
	});
	const opts = (s.options || []).map((o) => (o.parentId == null && livre.has(o.parent) ? { ...o, parentId: livre.get(o.parent) } : o));
	// combos sem ficha gastam as fichas do que o cliente escolheu dentro deles
	const byId = new Map(list.map((x) => [x.id, x]));
	const shown = new Set(f.items.map((x) => x.id));
	const resolved = new Map((s.resolved || []).map((o) => [o.key, o]));
	const optMap = (config.saipos || {}).optionMap || {};
	const items = contagem.expandOptions(grupos.mergeSold(f.items, canon, list), opts.filter((o) => shown.has(o.parentId)), {
		canonOf: (id) => canon.get(id) ?? id,
		hasFicha: (p) => !!fichas.fichaFor(byId.get(p.id) || p, eff).key,
		targetOf: (name) => {
			if (fichas.isRemoval(name)) return 'none'; // remoção não é produto: é descontada abaixo
			if (isAddon(name)) return 'none'; // adicional: tratado abaixo
			const k = contagem.key(name);
			if (optMap[k] === 'none') return 'none';
			const o = resolved.get(k);
			const prod = o && o.target != null && byId.get(canon.get(o.target) ?? o.target);
			if (prod) return { id: prod.id, name: prod.name.trim() };
			// sem produto ligado: entra só se o nome achar uma ficha (ex. "Fritas Individual (150Gr)");
			// "Ketchup", "Ao ponto", "Guardanapos" não são produto e ficam de fora
			return fichas.guess(name) ? null : 'none';
		},
	});
	// adicionais ("Adicionar - Burger 160gr"): gastam a ficha de mesmo nome do fichas-extras.json.
	// Só os que têm ficha lá; os outros (bacon, cebola...) ainda ficam de fora.
	const addons = new Map();
	for (const o of opts) {
		if (!shown.has(o.parentId) || !isAddon(o.name)) continue;
		const k = fichas.guess(o.name);
		if (!k || !String(k).startsWith('X:')) continue;
		const a = addons.get(k) || { id: null, name: o.name, qtt: 0, via: [], fromOptions: true };
		a.qtt += o.qtt;
		if (!a.via.includes(o.parent)) a.via.push(o.parent);
		addons.set(k, a);
	}
	items.push(...addons.values());
	// remoções ("Remover - Tomate") ficam no produto em que foram feitas, para descontar da ficha
	const byItem = new Map(items.filter((x) => x.id != null && !x.fromOptions).map((x) => [x.id, x]));
	for (const o of opts) {
		if (!shown.has(o.parentId) || !fichas.isRemoval(o.name)) continue;
		const it = byItem.get(canon.get(o.parentId) ?? o.parentId);
		if (!it) continue;
		it.removals = it.removals || [];
		const same = it.removals.find((r) => contagem.key(r.name) === contagem.key(o.name));
		if (same) same.qtt += o.qtt;
		else it.removals.push({ name: o.name, qtt: o.qtt });
	}
	return { list, canon, eff, f, opts, shown, items };
}

// ---------- tela de preparos ----------
// preparos.json: cobertura (dias), "outros" (preparos fora da planilha) e validade/estoque de cada um
const PREP_FILE = path.join(__dirname, 'preparos.json');
const HIST_DIR = preparos.HIST_DIR;
function readPrepCfg() {
	try { return JSON.parse(fs.readFileSync(PREP_FILE, 'utf8')); } catch { return { cobertura: 2, outros: [], itens: {} }; }
}
function savePrep(b) {
	const cfg = readPrepCfg();
	cfg.itens = cfg.itens || {};
	if (b.cobertura != null) {
		const n = Math.round(Number(b.cobertura));
		if (!(n >= 1 && n <= 14)) throw new Error('Cobertura de 1 a 14 dias');
		cfg.cobertura = n;
	}
	if (b.nome != null) {
		const nome = String(b.nome).trim().slice(0, 120);
		if (!nome) throw new Error('Preparo sem nome');
		const it = cfg.itens[nome] || {};
		if ('validade' in b) {
			if (b.validade === null || b.validade === '') delete it.validade;
			else { const v = Math.round(Number(b.validade)); if (!(v >= 1 && v <= 365)) throw new Error('Validade de 1 a 365 dias'); it.validade = v; }
		}
		if ('estoque' in b) {
			if (b.estoque === null || b.estoque === '') { delete it.estoque; delete it.estoqueEm; delete it.estoqueDia; delete it.estoqueBase; }
			else {
				const v = Number(b.estoque);
				if (!(v >= 0 && isFinite(v))) throw new Error('Estoque inválido');
				// base = o que já tinha saído hoje na hora da contagem: daqui para frente desconta só o que sair depois
				const today = todaySP();
				const day = products().list.length ? prepUsage((cfg.outros || []).map(String)).find((d) => d.date === today) : null;
				Object.assign(it, { estoque: v, estoqueEm: new Date().toISOString(), estoqueDia: today, estoqueBase: (day && day.usage.get(contagem.key(nome))) || 0 });
			}
		}
		if (Object.keys(it).length) cfg.itens[nome] = it; else delete cfg.itens[nome];
	}
	const tmp = PREP_FILE + '.tmp';
	fs.writeFileSync(tmp, JSON.stringify(cfg, null, '\t') + '\n');
	fs.renameSync(tmp, PREP_FILE);
}

// gasto de cada preparo, dia a dia (historico/AAAA-MM-DD.json, gravado pelo coletor da Saipos).
// Guardado até um dia, a planilha ou os ajustes mudarem.
// Cada dia é calculado uma vez e guardado: dia passado não muda, então a cada 10 min só o dia
// de hoje (relido da Saipos) é refeito. Tudo é refeito só se a planilha, o cardápio ou os ajustes mudarem.
const prepDays = new Map(); // arquivo → { mtime, sig, day }
// ---------- leituras ao longo do dia (historico/horas/AAAA-MM-DD.json) ----------
// [{ at, m: minuto do dia em São Paulo, t: total gasto até ali, u: { preparo: quantidade } }]
// Servem para saber em que hora cada parte do dia sai (almoço x noite) e prever quando o estoque acaba.
const SNAP_DIR = path.join(HIST_DIR, 'horas');
const spMinutes = (d) => {
	const [h, m] = new Date(d).toLocaleTimeString('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number);
	return (h % 24) * 60 + m;
};
function saveSnap(date, at, usage) {
	const file = path.join(SNAP_DIR, date + '.json');
	let list = [];
	try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
	if (list.some((x) => x.at === at)) return;
	list.push({ at, m: spMinutes(at), t: [...usage.values()].reduce((s, v) => s + v, 0), u: Object.fromEntries(usage) });
	fs.mkdirSync(SNAP_DIR, { recursive: true });
	fs.writeFileSync(file + '.tmp', JSON.stringify(list));
	fs.renameSync(file + '.tmp', file);
	snapCache.delete(date + '.json');
}
// Map(data → [[minuto, total]]) das últimas 5 semanas; cada arquivo lido uma vez por mudança
const snapCache = new Map();
function readSnaps() {
	const out = new Map();
	let files = [];
	try { files = fs.readdirSync(SNAP_DIR).filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().slice(-36); } catch {}
	for (const n of files) {
		let c = snapCache.get(n);
		if (!c) {
			try { c = JSON.parse(fs.readFileSync(path.join(SNAP_DIR, n), 'utf8')).map((x) => [x.m, x.t]).sort((a, b) => a[0] - b[0]); } catch { continue; }
			snapCache.set(n, c);
		}
		out.set(n.slice(0, 10), c);
	}
	return out;
}

function prepUsage(outros) {
	let files = [];
	try { files = fs.readdirSync(HIST_DIR).filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().slice(-(preparos.HIST_DAYS + 1)); } catch {}
	const p = products();
	const fi = fichas.info() || {};
	const sig = fi.importedAt + '|' + p.at + '|' + p.list.length + '|' + JSON.stringify(config.saipos || {}) + '|' + outros.join();
	const optMap = (config.saipos || {}).optionMap;
	const extra = new Set(outros.map(contagem.key));
	const days = [];
	for (const n of files) {
		const file = path.join(HIST_DIR, n);
		let mtime = 0;
		try { mtime = fs.statSync(file).mtimeMs; } catch { continue; }
		const hit = prepDays.get(n);
		if (hit && hit.mtime === mtime && hit.sig === sig) { days.push(hit.day); continue; }
		let h;
		try { h = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
		const s = { items: h.rows || [], options: h.options || [], resolved: contagem.resolveOptions(h.options || [], optMap, p.list) };
		const { items, eff } = prepareItems(s, null);
		const c = fichas.consumption(items, eff, 'cozinha');
		const usage = new Map();
		for (const r of (c && c.rows) || []) if (r.preparo || extra.has(contagem.key(r.name))) usage.set(contagem.key(r.name), r.qty);
		const day = { date: h.date || n.slice(0, 10), at: h.at, usage };
		prepDays.set(n, { mtime, sig, day });
		// dia de hoje relido: guarda quanto já tinha saído nessa hora (monta a curva de horas)
		if (day.date === todaySP() && h.at) saveSnap(day.date, h.at, usage);
		days.push(day);
	}
	for (const k of prepDays.keys()) if (!files.includes(k)) prepDays.delete(k);
	return days;
}

function preparosView(url) {
	const cfg = readPrepCfg();
	const outros = (cfg.outros || []).map(String).filter(Boolean);
	const kitchen = fichas.kitchenPreparos();
	const have = new Set(kitchen.map((p) => contagem.key(p.name)));
	for (const n of outros) if (!have.has(contagem.key(n))) kitchen.push({ name: n, unit: fichas.unitOfInsumo(n) || 'g', items: [], outro: true });
	const days = products().list.length ? prepUsage(outros) : [];
	const p = preparos.plan({ days, kitchen, cfg, today: todaySP(), now: spMinutes(Date.now()), snaps: readSnaps(), cobertura: url.searchParams.get('cobertura') });
	return { title: config.title, fichas: fichas.info(), lendo: !products().list.length, meta: preparos.HIST_DAYS, ...p };
}

// ---------- comissão (comissao.json: desconto, campo do resumo e pontos de cada ciclo) ----------
const COM_FILE = path.join(__dirname, 'comissao.json');
function readComCfg() {
	try { return JSON.parse(fs.readFileSync(COM_FILE, 'utf8')); } catch { return { desconto: 0.3, ciclos: {} }; }
}
function saveComissao(b) {
	const cfg = readComCfg();
	cfg.ciclos = cfg.ciclos || {};
	const start = String(b.ciclo || '');
	if (!/^\d{4}-\d{2}-26$/.test(start)) throw new Error('Ciclo inválido');
	const v = b.pontos === null || b.pontos === '' ? null : Number(b.pontos);
	if (v != null && !(v > 0 && v < 1e7)) throw new Error('Pontos devem ser maiores que zero');
	cfg.ciclos[start] = { ...(cfg.ciclos[start] || {}), pontos: v };
	fs.writeFileSync(COM_FILE + '.tmp', JSON.stringify(cfg, null, '\t') + '\n');
	fs.renameSync(COM_FILE + '.tmp', COM_FILE);
}
function comissaoView(admin = false) {
	const cfg = readComCfg();
	const desconto = Number(cfg.desconto) >= 0 && Number(cfg.desconto) < 1 ? Number(cfg.desconto) : 0.3;
	const c = comissao();
	const today = todaySP();
	const view = (read, ciclo) => {
		const taxa = read && read.start === ciclo.start ? comissaoCalc.pickTaxa(read.numeros, cfg.campo) : null;
		const pontos = cfg.ciclos && cfg.ciclos[ciclo.start] && cfg.ciclos[ciclo.start].pontos;
		const v = comissaoCalc.valorPonto({ taxas: taxa ? taxa.value : null, desconto, pontos });
		return {
			...ciclo,
			ate: read && read.start === ciclo.start ? read.ate : null,
			lidoEm: read && read.start === ciclo.start ? read.at : null,
			// sem PIN: só o valor de cada ponto. Os pontos (para alterar) só com PIN; total, retido e
			// valor para dividir não saem daqui.
			pontos: admin ? pontos || null : undefined,
			temPontos: !!pontos,
			valor: v.valor,
			semCampo: !!(read && read.start === ciclo.start && !taxa),
			// sem o campo: os nomes dos totais do resumo, para escolher em comissao.json ("campo"); só com PIN
			campos: admin && read && !taxa ? Object.keys(read.numeros || {}) : undefined,
		};
	};
	return { title: config.title, today, error: c.error, atual: view(c.atual, comissaoCalc.ciclo(today, 0)), anterior: view(c.anterior, comissaoCalc.ciclo(today, -1)) };
}

// período que está sendo contado agora (hoje, ou de uma data até outra)
const todaySP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const rangeNow = () => contagem.periodo(config.saipos || {}, todaySP());

async function count() {
	const now = Date.now();
	if (cache.data && now - cache.at < config.cacheSeconds * 1000) return cache.data;
	const r = await getBurgerCount(config);
	cache = {
		at: now,
		data: {
			total: r.total,
			mainCount: (config.saipos || {}).mainCount === 'pedidos' ? 'pedidos' : 'itens',
			orders: r.orders || null,
			hasProducts: (config.saipos || {}).mainCount === 'pedidos' || ((config.saipos || {}).productIds || []).length > 0,
			categories: r.categories || [],
			range: r.range || rangeNow(),
			goal: config.goal,
			goalEnabled: config.goalEnabled !== false,
			goalScope: goalScopeOf(config.goalScope),
			title: config.title,
			source: config.source,
			warning: r.warning || null,
			updatedAt: new Date(r.at || now).toISOString(),
		},
	};
	return cache.data;
}

http
	.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://x');

		// Rotas que pedem PIN quando acessadas de fora (ajustes, link externo, custos, planilha)
		const isApi = ['/api/settings', '/api/tunnel', '/api/insumos', '/api/fichas', '/api/preparos'].includes(url.pathname);
		if (isApi && !canEdit(req)) return send(res, 401, auth.denied(config.adminPin));

		if (url.pathname === '/api/settings') {
			if (req.method === 'GET') return send(res, 200, settingsView(req));
			if (req.method !== 'POST') return send(res, 405, { error: 'método não aceito' });
			try {
				saveSettings(await readBody(req));
				console.log('ajustes salvos pela tela /ajustes');
				return send(res, 200, settingsView(req));
			} catch (err) {
				return send(res, 400, { error: err.message });
			}
		}

		if (url.pathname === '/api/tunnel') {
			if (req.method === 'GET') return send(res, 200, linksView());
			if (req.method !== 'POST') return send(res, 405, { error: 'método não aceito' });
			const b = await readBody(req).catch(() => ({}));
			if (b.action === 'restart') tunnel.restart();
			else if (b.action === 'start') { saveTunnelFlag(true); tunnel.start(PORT); }
			else if (b.action === 'stop') { saveTunnelFlag(false); tunnel.stop(); }
			else return send(res, 400, { error: 'ação inválida' });
			return send(res, 200, linksView());
		}

		// Consumo de insumos (custos são internos)
		if (url.pathname === '/api/insumos') {
			const mode = url.searchParams.get('mode') === 'materia' ? 'materia' : 'preparos';
			const s = sold();
			const { list, canon, eff, f, opts, shown, items } = prepareItems(s, url);
			const c = fichas.consumption(items, eff, mode);
			// CMV = custo dos insumos ÷ faturamento dos itens que passam no filtro (item + opções cobradas).
			// "semCusto" = faturamento de itens sem ficha: entra no faturamento mas não tem custo.
			const status = new Map();
			for (const p of (c && c.products) || []) if (!p.fromOptions) for (const n of p.names || [p.name]) status.set(n, p);
			const money = { revenue: 0, semCusto: 0, desconto: 0, known: true };
			const addMoney = (v, x) => {
				if (v == null) { money.known = false; return; }
				money.revenue += v;
				if (x.sold != null && v) money.desconto += x.sold - v;
				const p = status.get(x.name);
				if (p && !p.ficha && !p.covered) money.semCusto += v;
			};
			const parentOf = new Map(f.items.map((x) => [x.id, x]));
			for (const x of f.items) addMoney(x.value, x);
			for (const o of opts) if (shown.has(o.parentId) && !o.free) addMoney(o.value || 0, parentOf.get(o.parentId) || {});
			const cmv = c && money.known && money.revenue > 0 ? { revenue: money.revenue, semCusto: money.semCusto, repasse: money.desconto, cost: c.totalCost, pct: c.totalCost / money.revenue } : null;
			return send(res, 200, {
				cmv,
				title: config.title,
				startDate: (config.saipos || {}).startDate,
				range: s.range || rangeNow(),
				total: f.items.reduce((n, i) => n + i.qtt, 0),
				totalAll: s.items.reduce((n, i) => n + i.qtt, 0),
				filter: f.filter,
				options: f.options,
				readAt: s.at,
				source: config.source,
				...(c || { mode, rows: [], products: s.items, totalCost: 0, unitsWithFicha: 0, fichas: null }),
			});
		}

		// Preparos da cozinha: histórico de gasto, previsão e quanto produzir
		if (url.pathname === '/api/preparos') {
			try {
				if (req.method === 'POST') savePrep(await readBody(req));
				else if (req.method !== 'GET') return send(res, 405, { error: 'método não aceito' });
				return send(res, 200, preparosView(url));
			} catch (err) {
				return send(res, 400, { error: err.message });
			}
		}

		// Importa a planilha de precificação (.xlsx enviada crua no corpo)
		if (url.pathname === '/api/fichas') {
			if (req.method !== 'POST') return send(res, 405, { error: 'método não aceito' });
			try {
				const buf = await readRaw(req, 40e6);
				const name = decodeURIComponent(String(req.headers['x-file-name'] || 'planilha.xlsx')).slice(0, 120);
				const info = fichas.importXlsx(buf, name);
				console.log(`fichas técnicas importadas: ${info.fichas} fichas, ${info.insumos} insumos (${name})`);
				return send(res, 200, settingsView(req));
			} catch (err) {
				return send(res, 400, { error: err.message });
			}
		}

		// Explora uma tela da Saipos no navegador escondido: só leitura e só no computador do contador
		// (?url=https://conta.saipos.com/...). Dados pessoais de clientes voltam ocultos.
		if (url.pathname === '/api/explorar') {
			if (!auth.isLocal(req)) return send(res, 403, { error: 'Só no computador do contador' });
			try {
				return send(res, 200, await explore(String(url.searchParams.get('url') || '')));
			} catch (err) {
				return send(res, 400, { error: err.message });
			}
		}

		// Atrasos ao vivo (quadro de pedidos da Saipos). Sem dados de clientes: só número, canal, etapa e horários,
		// por isso abre sem PIN, como a tela da TV.
		// Comissão por pontos: ver o valor do ponto abre sem senha; alterar os pontos pede o PIN.
		// O total das taxas e a parte retida não saem daqui: só o valor para dividir.
		if (url.pathname === '/api/comissao') {
			try {
				if (req.method === 'POST') {
					if (!canEdit(req)) return send(res, 401, auth.denied(config.adminPin));
					saveComissao(await readBody(req));
				} else if (req.method !== 'GET') return send(res, 405, { error: 'método não aceito' });
				return send(res, 200, { ...comissaoView(canEdit(req)), podeEditar: canEdit(req) });
			} catch (err) {
				return send(res, 400, { error: err.message });
			}
		}

		// Saúde do coletor (sem dados de clientes nem valores): cada página da Saipos lida, tempos e erros
		if (url.pathname === '/api/coletor') {
			return send(res, 200, { ...coletor(config), now: new Date().toISOString() });
		}

		if (url.pathname === '/api/atrasos') {
			const k = kanban();
			return send(res, 200, { ...atrasos.analyze(k.data), now: new Date().toISOString(), error: k.data ? null : k.error || 'lendo o quadro de pedidos…', title: config.title });
		}

		if (url.pathname === '/api/count') {
			try {
				return send(res, 200, await count());
			} catch (err) {
				console.error('[api/count]', err.message);
				return send(res, 502, { error: err.message, last: cache.data });
			}
		}

		// Marca da loja: marca/logo.png e marca/badge.png (ficam só neste computador, fora do repositório).
		// Sem elas, as telas usam a marca neutra de public/assets (logo-padrao.svg, badge-padrao.svg).
		if (url.pathname === '/assets/logo' || url.pathname === '/assets/badge') {
			const nome = url.pathname.slice('/assets/'.length);
			const local = ['png', 'svg'].map((e) => path.join(__dirname, 'marca', nome + '.' + e)).find((f) => fs.existsSync(f));
			const file = local || path.join(PUBLIC, 'assets', nome + '-padrao.svg');
			res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': 'no-cache' });
			return fs.createReadStream(file).pipe(res);
		}

		// Grafismos da marca (marca/grafismos/*.png, só neste computador): caem na comemoração da meta no lugar do confete.
		// /assets/grafismos devolve a lista; /assets/grafismos/01.png devolve o arquivo. Sem a pasta, a lista vem vazia (o painel usa confete).
		if (url.pathname === '/assets/grafismos') {
			const dir = path.join(__dirname, 'marca', 'grafismos');
			const lista = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^[\w-]+\.png$/i.test(f)).sort() : [];
			return send(res, 200, lista.map((f) => '/assets/grafismos/' + f));
		}
		if (/^\/assets\/grafismos\/[\w-]+\.png$/i.test(url.pathname)) {
			const file = path.join(__dirname, 'marca', 'grafismos', path.basename(url.pathname));
			if (!fs.existsSync(file)) return send(res, 404, { error: 'não achei' });
			res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
			return fs.createReadStream(file).pipe(res);
		}

		// regra dos produtos iguais, a mesma do servidor, usada pela tela de ajustes
		if (url.pathname === '/grupos.js') {
			res.writeHead(200, { 'Content-Type': TYPES['.js'] });
			return res.end(fs.readFileSync(path.join(__dirname, 'grupos.js')));
		}

		const file = path.normalize(path.join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname === '/ajustes' ? 'ajustes.html' : url.pathname === '/insumos' ? 'insumos.html' : url.pathname === '/preparos' ? 'preparos.html' : url.pathname === '/atrasos' ? 'atrasos.html' : url.pathname === '/comissao' ? 'comissao.html' : url.pathname === '/painel' ? 'painel.html' : url.pathname === '/ponto' ? 'ponto.html' : url.pathname === '/coletor' ? 'coletor.html' : url.pathname));
		if (!file.startsWith(PUBLIC)) {
			res.writeHead(403).end();
			return;
		}
		fs.readFile(file, (err, buf) => {
			if (err) {
				res.writeHead(404).end('not found');
				return;
			}
			res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
			res.end(buf);
		});
	})
	.listen(PORT, () => {
		console.log(`Contador rodando em http://localhost:${PORT}  (fonte: ${config.source})`);
		console.log(`Ajustes (produtos, meta, data): http://localhost:${PORT}/ajustes`);
		init(config);
		if (config.tunnel !== false) tunnel.start(PORT);
	});
