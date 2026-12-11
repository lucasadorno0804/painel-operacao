// Coletor da Saipos: abre o relatório "Itens vendidos" num Chromium com sessão salva
// e lê o total do produto configurado, usando as próprias funções da tela do relatório.
// Não lê nem guarda senha ou token: o login é feito por você na janela que abrir.

const fs = require('fs');
const path = require('path');
const contagem = require('./contagem');
const { chromium } = require('playwright');

const LOGIN_HINT = '#/access/login';
const REPORT_URL = 'https://conta.saipos.com/#/app/report/store-item-sold';
const PROFILE = path.join(__dirname, '.saipos-perfil');

const state = { total: null, orders: null, items: [], sold: [], options: [], categories: [], at: null, error: null, needsLogin: false, products: [], productsAt: null };
let ctx = null;
let page = null;
let ordersPage = null; // segunda aba: relatório "Vendas por período" (número de pedidos)
let kanbanPage = null; // terceira aba: quadro de pedidos do delivery (atrasos ao vivo)
let kanbanAt = 0;
// agenda das fontes (fontes.js): prioridade, orçamento por volta e espaçamento entre consultas
const { criarAgenda } = require('./fontes');
const agenda = criarAgenda();

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), '[saipos]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// PC fraco: o navegador escondido é o que mais gasta (as telas da Saipos ocupam ~500 MB cada).
// - sem GPU, extensões, som e serviços de fundo;
// - não baixa imagens, fontes nem vídeos (o contador só lê números);
// - fecha e reabre o navegador a cada hora para devolver a memória que a Saipos vai acumulando.
const LIGHT_ARGS = ['--disable-gpu', '--disable-extensions', '--mute-audio', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-sync', '--no-first-run'];
const HEAVY = /\.(png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf|eot|mp3|mp4|webm)(\?|#|$)/i;
const REOPEN_MS = 60 * 60 * 1000;
let openedAt = 0;

async function open(visible) {
	if (ctx) await ctx.close().catch(() => {});
	ordersPage = null;
	kanbanPage = null;
	ctx = await chromium.launchPersistentContext(PROFILE, {
		headless: !visible,
		viewport: { width: 1280, height: 900 },
		locale: 'pt-BR',
		timezoneId: 'America/Sao_Paulo',
		args: visible ? [] : LIGHT_ARGS,
	});
	// na janela de login mostra tudo; escondido, corta o que é só visual
	if (!visible) await ctx.route(HEAVY, (r) => r.abort()).catch(() => {});
	page = ctx.pages()[0] || (await ctx.newPage());
	openedAt = Date.now();
}

const onLogin = () => page.url().includes(LOGIN_HINT);

async function ensureReport() {
	if (!page.url().startsWith(REPORT_URL)) {
		await page.goto(REPORT_URL, { waitUntil: 'domcontentloaded' });
	}
	// O app redireciona para o login se a sessão caiu.
	// Espera a tela carregar produtos E turnos: buscar antes disso quebra em silêncio.
	await page
		.waitForFunction(
			(hint) => {
				if (location.hash.includes(hint)) return true;
				const el = document.querySelector('.items-sold-total-header');
				const vm = el && window.angular && angular.element(el).scope()?.vm;
				return !!(vm && vm.storeItems?.length && vm.selectedShift && vm.categories?.length);
			},
			LOGIN_HINT,
			{ timeout: 45000 },
		)
		.catch(() => {});
	if (!onLogin()) {
		await sleep(1500);
		await loadProducts().catch(() => {});
	}
	return !onLogin();
}

// Guarda a lista de produtos do cardápio para a tela de ajustes escolher o que contar
async function loadProducts() {
	const list = await page.evaluate(() => {
		const vm = angular.element(document.querySelector('.items-sold-total-header')).scope().vm;
		const cats = new Map(vm.categories.map((c) => [c.id_store_category_item, String(c.desc_store_category_item).trim()]));
		return vm.storeItems.map((i) => ({
			id: i.id_store_item,
			name: i.desc_store_item,
			categoryId: i.id_store_category_item,
			category: cats.get(i.id_store_category_item) || 'Sem categoria',
		}));
	});
	if (list.length) {
		state.products = list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
		state.productsAt = new Date();
	}
}

async function waitForLogin() {
	state.needsLogin = true;
	log('sessão expirada — abrindo janela para você fazer login na Saipos');
	await open(true);
	await page.goto('https://conta.saipos.com/', { waitUntil: 'domcontentloaded' });
	// espera até sair da tela de login (sem limite de tempo)
	while (true) {
		await sleep(2000);
		try {
			if (!onLogin() && page.url().includes('#/app/')) break;
		} catch {
			// janela fechada pelo usuário: abre de novo
			await open(true);
			await page.goto('https://conta.saipos.com/', { waitUntil: 'domcontentloaded' });
		}
	}
	log('login feito — voltando a coletar em segundo plano');
	state.needsLogin = false;
	await sleep(3000); // deixa a sessão gravar no perfil
	await open(false);
}

// Lê o relatório do cardápio todo (uma consulta só): quantidade de cada produto e de cada opção
// escolhida dentro dos produtos (ex. o burger escolhido no combo). A soma dos contadores é feita
// em contagem.js. O relatório não traz o código do produto, só o nome.
// fim do período: hoje = até agora; dia passado = até o fim daquele dia
const endArg = (end, today) => (end === today ? null : end);

async function readReport(productIds, startDate, endDate) {
	return page.evaluate(
		async ({ productIds, startDate, endDate }) => {
			const scope = angular.element(document.querySelector('.items-sold-total-header')).scope();
			const vm = scope.vm;
			const missing = productIds.filter((id) => !vm.storeItems.some((i) => i.id_store_item === id));
			if (missing.length) throw new Error('Produto ' + missing.join(', ') + ' não encontrado no cardápio da Saipos');
			// produtos contados primeiro: desempate de nomes repetidos no cardápio
			const first = vm.storeItems.filter((i) => productIds.includes(i.id_store_item));
			const all = [...new Map([...first, ...vm.storeItems].map((i) => [i.id_store_item, i])).values()];
			scope.$apply(() => {
				// "Agrupar opções por produto": cada produto vem com as opções escolhidas dentro dele
				// (ex. Combo Individual → Casa Burger 13, Fritas Individual 20…)
				vm.tableFilter.groupChoicesByItem = true;
				vm.tableFilter.groupItemsByCategory = false;
				vm.setTableFilter();
				vm.allProductsSelected = false;
				vm.storeItems.forEach((i) => (i._filtered = true));
				vm.onCheckProducts();
				vm.customIniDate = moment(startDate, 'YYYY-MM-DD').toDate();
				vm.customEndDate = endDate ? moment(endDate, 'YYYY-MM-DD').endOf('day').toDate() : new Date();
				vm.totalItemsData = null;
				vm.searchItemsSold();
			});
			const wanted = all.map((i) => i.id_store_item).sort().join(',');
			for (let i = 0; i < 120; i++) {
				await new Promise((r) => setTimeout(r, 500));
				const t = vm.totalItemsData;
				if (!t || t.totalQtt === undefined) continue;
				// com o cardápio todo marcado, a Saipos manda "allProductsSelected" no lugar da lista
				const raw = String(vm.getProductsFiltered() || '');
				if (raw !== 'allProductsSelected' && raw.split(',').map(Number).sort().join(',') !== wanted) throw new Error('Filtro de produto não aplicado');
				// um produto por linha (o cardápio tem nomes repetidos em categorias diferentes, ex. "Combo da Galera")
				const norm = (s) => String(s || '').trim().toLowerCase();
				const used = new Set();
				const pick = (x) => {
					const same = all.filter((i) => norm(i.desc_store_item) === norm(x.desc_item));
					const it = same.find((i) => !used.has(i.id_store_item)) || same[0];
					if (it) used.add(it.id_store_item);
					return it;
				};
				const rows = [];
				const options = []; // { name, qtt, parentId, parent } — opção escolhida dentro do produto "parent"
				// faturamento (coluna "Valor Total" do relatório), para o CMV
				const money = (o) => {
					for (const k of ['total_value', 'total_price', 'vl_total', 'total_amount', 'value_total', 'total', 'value']) {
						const n = Number(o && o[k]);
						if (o && o[k] != null && isFinite(n)) return n;
					}
					return null;
				};
				const sample = (o) => (o ? Object.fromEntries(Object.entries(o).filter(([, v]) => v == null || typeof v !== 'object')) : null);
				const firstRow = (vm.itemsResult || [])[0];
				const shape = { item: sample(firstRow), choice: sample(firstRow && (firstRow.choiceItems || [])[0]) };
				for (const x of vm.itemsResult || []) {
					const it = pick(x);
					// produto de nome livre: "Diversos - 2 Pocket Cheese" é o produto "Diversos" com o texto da venda.
					// Fica com a categoria dele, mas sem o id, para cada texto ter a própria linha (e ficha) nos insumos.
					const free = !it && all.find((i) => norm(x.desc_item).startsWith(norm(i.desc_store_item) + ' - '));
					const row = { id: it ? it.id_store_item : null, cat: it ? it.id_store_category_item : free ? free.id_store_category_item : null, name: String(x.desc_item).trim(), qtt: Number(x.total_qtt) || 0, value: money(x) };
					rows.push(row);
					for (const c of x.choiceItems || []) {
						const qtt = Number(c.total_qtt) || 0;
						if (qtt) options.push({ name: String(c.desc_store_choice_item || '').trim(), qtt, value: money(c), parentId: row.id, parent: row.name, group: row.name });
					}
					// o texto do "Diversos - …" também conta no produto de verdade, como uma opção
					// ("2 Pocket Cheese" = 2× "Pocket Cheese"); só nos contadores, os insumos usam a linha própria
					if (free && row.qtt) {
						const text = row.name.slice(free.desc_store_item.trim().length).replace(/^\s*-\s*/, '');
						const m = text.match(/^(\d{1,2})\s*x?\s+(.+)$/i);
						const name = (m ? m[2] : text).trim();
						if (name) options.push({ name, qtt: row.qtt * (m ? Number(m[1]) : 1), parentId: null, parent: row.name, group: row.name, free: true });
					}
				}
				return { rows: rows.filter((r) => r.qtt), options, shape };
			}
			throw new Error('Relatório não respondeu em 60s');
		},
		{ productIds, startDate, endDate },
	);
}

// ---------- histórico diário (tela de preparos) ----------
// Lê o relatório de um dia por vez, em segundo plano, e guarda em historico/AAAA-MM-DD.json.
// Uma consulta a mais por volta, só quando falta um dia: os 92 dias (3 meses) enchem em ~25 min.
// Hoje é relido a cada 3 min (estoque de agora na tela de preparos); um dia que terminou é relido uma vez depois das 6h do dia seguinte
// (pedidos fechados tarde da noite).
const { HIST_DAYS, HIST_DIR: HIST, addDays } = require('./preparos');
let histWait = 0;
// o que já se sabe de cada dia guardado ({ date, at, final }): não relê os arquivos a cada volta
const histSeen = new Map();
const spHour = () => Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false })) % 24;

function histDue(today) {
	const read = (d) => {
		if (!histSeen.has(d)) {
			try { const h = JSON.parse(fs.readFileSync(path.join(HIST, d + '.json'), 'utf8')); histSeen.set(d, { date: h.date, at: h.at, final: h.final }); } catch { return null; }
		}
		return histSeen.get(d);
	};
	for (let i = 1; i <= HIST_DAYS; i++) {
		const d = addDays(today, -i);
		const h = read(d);
		if (!h) return d;
		// lido antes de o dia fechar de vez: lê de novo depois das 6h do dia seguinte
		if (!h.final && (i > 1 || spHour() >= 6)) return d;
	}
	const t = read(today);
	if (!t || t.date !== today || Date.now() - Date.parse(t.at) > 3 * 60e3) return today;
	return null;
}

async function history(cfg, today) {
	if (Date.now() < histWait) return;
	const day = histDue(today);
	if (!day) return;
	try {
		await agenda.antesDeConsultar('historico');
		const resp = page.waitForResponse((x) => x.url().includes('/itemsSold'), { timeout: 60000 });
		const read = readReport(ids(cfg), day, endArg(day, today));
		// a leitura pode falhar enquanto se espera a resposta: sem um "catch" já ligado, o Node fecha o
		// programa inteiro (rejeição sem tratamento). O "await read" abaixo continua recebendo o erro.
		read.catch(() => {});
		const res = await resp.catch(() => null);
		if (res && !res.ok()) { read.catch(() => {}); throw new Error('Saipos respondeu ' + res.status()); }
		const rep = await read;
		const final = day < addDays(today, -1) || (day < today && spHour() >= 6);
		fs.mkdirSync(HIST, { recursive: true });
		const file = path.join(HIST, day + '.json');
		fs.writeFileSync(file + '.tmp', JSON.stringify({ date: day, at: new Date().toISOString(), final, rows: rep.rows, options: rep.options }));
		fs.renameSync(file + '.tmp', file);
		histSeen.set(day, { date: day, at: new Date().toISOString(), final });
		if (day !== today) log(`histórico: ${day} guardado (${rep.rows.length} produtos)`);
	} catch (err) {
		log('histórico: falhou ' + day + ' — ' + err.message.split('\n')[0] + ' (tenta de novo em 5 min)');
		histWait = Date.now() + 5 * 60e3;
		throw err; // aparece na tela de saúde do coletor
	}
}

// Pedidos feitos: o relatório "Vendas por período" da Saipos, aberto numa segunda aba.
// Usa o resumo da própria tela (vendas não canceladas, por tipo e por canal).
const ORDERS_URL = 'https://conta.saipos.com/#/app/report/sales-by-period';
async function readOrders(startDate, endDate) {
	if (!ordersPage || ordersPage.isClosed()) {
		ordersPage = await ctx.newPage();
		await ordersPage.goto(ORDERS_URL, { waitUntil: 'domcontentloaded' });
	}
	const ready = () =>
		ordersPage.waitForFunction(() => {
			for (const el of document.querySelectorAll('.ng-scope')) {
				const sc = window.angular && angular.element(el).scope();
				if (sc && sc.vm && sc.vm.summary !== undefined && sc.vm.searchApiSales) return true;
			}
			return false;
		}, null, { timeout: 45000 });
	await ready().catch(async () => {
		await ordersPage.goto(ORDERS_URL, { waitUntil: 'domcontentloaded' });
		await ready();
	});
	return ordersPage.evaluate(
		async ({ startDate, endDate }) => {
			let scope = null;
			for (const el of document.querySelectorAll('.ng-scope')) {
				const sc = angular.element(el).scope();
				if (sc && sc.vm && sc.vm.summary !== undefined && sc.vm.searchApiSales) { scope = sc; break; }
			}
			const vm = scope.vm;
			scope.$apply(() => {
				vm.customIniDate = moment(startDate, 'YYYY-MM-DD').toDate();
				vm.customEndDate = endDate ? moment(endDate, 'YYYY-MM-DD').endOf('day').toDate() : new Date();
				vm.summary = null;
				vm.searchApiSales();
			});
			const want = moment(startDate, 'YYYY-MM-DD').format('DD/MM/YYYY');
			for (let i = 0; i < 60; i++) {
				await new Promise((r) => setTimeout(r, 500));
				const t = vm.summary;
				if (!t || typeof t !== 'object') continue;
				const sp = vm.searchApiParams || {};
				if (sp.startDate !== want) throw new Error('Filtro de data dos pedidos não aplicado');
				if (endDate && sp.endDate !== undefined && sp.endDate !== moment(endDate, 'YYYY-MM-DD').format('DD/MM/YYYY')) throw new Error('Filtro de data final dos pedidos não aplicado');
				const n = (x) => Number(x) || 0;
				return {
					count: n(t.sales_count),
					canceled: n(t.canceled_sales_count),
					byType: { delivery: n(t.delivery_sales_count), balcao: n(t.counter_sales_count), mesa: n(t.table_sales_count), ficha: n(t.ticket_sales_count) },
					byChannel: (t.partner_sales || []).filter((x) => n(x.sales_count)).map((x) => ({ name: String(x.desc_partner_sale), count: n(x.sales_count) })),
					// todos os totais numéricos do resumo (ex. total das taxas de serviço, para a comissão)
					numeros: (() => {
						const o = {};
						for (const [k, v] of Object.entries(t)) {
							if (k.startsWith('$')) continue;
							if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)))) o[k] = Number(v);
							else if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) if (typeof v2 === 'number' || (typeof v2 === 'string' && v2.trim() !== '' && isFinite(Number(v2)))) o[k + '.' + k2] = Number(v2);
						}
						return o;
					})(),
				};
			}
			throw new Error('Relatório de pedidos não respondeu em 30s');
		},
		{ startDate, endDate },
	);
}

// ---------- comissão (tela /comissao) ----------
// Lê o resumo do relatório "Vendas por período" do ciclo atual e do anterior (comissao.js diz as datas).
const comissaoCalc = require('./comissao');
async function comissao(today) {
	const jobs = [
		{ key: 'comissao', ciclo: comissaoCalc.ciclo(today, 0), every: 10 * 60e3 },
		{ key: 'comissaoAnterior', ciclo: comissaoCalc.ciclo(today, -1), every: 60 * 60e3 },
	];
	for (const j of jobs) {
		const cur = state[j.key];
		if (cur && cur.start === j.ciclo.start && Date.now() - Date.parse(cur.at) < j.every) continue;
		try {
			const end = j.ciclo.end >= today ? null : j.ciclo.end; // ciclo em andamento: até agora
			await agenda.antesDeConsultar('comissao');
			const r = await readOrders(j.ciclo.start, end);
			state[j.key] = { start: j.ciclo.start, end: j.ciclo.end, ate: end || today, at: new Date().toISOString(), numeros: r.numeros || {} };
			if (!state.comissaoLogged) { state.comissaoLogged = true; log('campos do resumo de vendas: ' + Object.keys(r.numeros || {}).join(', ')); }
			state.comissaoError = null;
		} catch (err) {
			state.comissaoError = err.message.split('\n')[0];
			log('comissão: ' + state.comissaoError);
		}
	}
	if (state.comissaoError) throw new Error(state.comissaoError);
}

const countsOrders = (cfg) => cfg.mainCount === 'pedidos';
const ids = (cfg) => (cfg.productIds || []).map(Number);
const catIds = (cfg) => (cfg.categoryIds || []).map(Number);

async function cycle(cfg) {
	if (!ctx || Date.now() - openedAt > REOPEN_MS) {
		if (ctx) log('reabrindo o navegador escondido (libera memória)');
		await open(false);
	}
	const ok = await ensureReport();
	if (!ok) {
		await waitForLogin();
		if (!(await ensureReport())) throw new Error('Não consegui abrir o relatório depois do login');
	}
	if (!countsOrders(cfg) && !ids(cfg).length && !catIds(cfg).length) throw new Error('Nenhum produto escolhido — abra a tela de ajustes');
	const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
	// período: "hoje" (zera quando vira o dia) ou de uma data até outra (ex. a semana passada)
	const per = contagem.periodo(cfg, today);
	const end = endArg(per.end, today);
	// Período no futuro: ainda não há o que contar (o relatório não aceita início no futuro)
	let rep = { rows: [], options: [] };
	if (!per.empty) rep = await agenda.rodar('itens', async () => {
		agenda.marcarConsulta('itens');
		// Observa a resposta da busca: se a Saipos recusar (ex. 429 = consultas demais), avisa em vez de travar
		const resp = page.waitForResponse((x) => x.url().includes('/itemsSold'), { timeout: 60000 });
		const read = readReport(ids(cfg), per.start, end);
		// a leitura pode falhar enquanto se espera a resposta: sem um "catch" já ligado, o Node fecha o
		// programa inteiro (rejeição sem tratamento). O "await read" abaixo continua recebendo o erro.
		read.catch(() => {});
		const res = await resp.catch(() => null);
		if (res && !res.ok()) {
			read.catch(() => {});
			throw new Error(res.status() === 429 ? 'Saipos limitou as consultas (429)' : `Saipos respondeu ${res.status()}`);
		}
		return read;
	}, { relancar: true, cfg });
	const options = contagem.resolveOptions(rep.options, cfg.optionMap, state.products);
	const r = contagem.tally({ rows: rep.rows, options, productIds: ids(cfg), categoryIds: catIds(cfg), products: state.products });
	// contador principal: itens vendidos (padrão) ou pedidos feitos
	let orders = null;
	if (countsOrders(cfg)) {
		orders = !per.empty
			? await agenda.rodar('pedidos', () => { agenda.marcarConsulta('pedidos'); return readOrders(per.start, end); }, { relancar: true, cfg })
			: { count: 0, canceled: 0, byType: {}, byChannel: [] };
	}
	state.range = per;
	const total = orders ? orders.count : r.total;
	if (state.total !== total) log(`${orders ? 'pedidos' : 'total'}: ${total}`);
	state.total = total;
	state.orders = orders;
	state.items = r.items;
	state.sold = rep.rows;
	state.rawOptions = rep.options; // opções escolhidas dentro de cada produto (para os insumos dos combos)
	if (rep.shape && !state.shapeLogged) { state.shapeLogged = true; log('campos do relatório: ' + JSON.stringify(rep.shape)); }
	state.options = options;
	state.categories = r.categories;
	state.at = new Date();
	state.error = null;
	// fontes secundárias (histórico, quadro de pedidos, comissão, memória): só as que estão na hora,
	// enquanto couber no orçamento da volta. Erro numa delas não atrapalha a contagem da TV.
	await agenda.rodarSecundarias(cfg, leitores(cfg, today));
}

// ---------- fontes do coletor ----------
// principal: lida em toda volta (contagem da TV) · secundária: quando chega a hora, se sobrar tempo
agenda.registrar({ id: 'itens', nome: 'Itens vendidos (contagem da TV)', principal: true, cadaMs: (cfg) => Math.max(5, (cfg && cfg.everySeconds) || 15) * 1000 });
agenda.registrar({ id: 'pedidos', nome: 'Vendas por período (pedidos)', principal: true, cadaMs: (cfg) => Math.max(5, (cfg && cfg.everySeconds) || 15) * 1000, ativa: (cfg) => !!cfg && countsOrders(cfg) });
// o quadro tem laço próprio (rápido, fora da volta de 15 s da contagem): ver lerQuadro / start()
agenda.registrar({ id: 'quadro', nome: 'Quadro de pedidos (atrasos ao vivo)', cadaMs: () => 2e3 });
agenda.registrar({ id: 'historico', nome: 'Histórico diário (preparos)', cadaMs: () => 15e3 });
agenda.registrar({ id: 'comissao', nome: 'Resumo de vendas (comissão)', cadaMs: () => 60e3 });
agenda.registrar({ id: 'memoria', nome: 'Memória das abas', cadaMs: () => 60e3 });

// Lê o quadro de pedidos para os atrasos. Roda num laço próprio (a cada 5 s), separado da volta da contagem.
async function lerQuadro() {
	try {
		state.kanban = { at: new Date().toISOString(), ...(await readKanban()) };
		if (!state.metodosLogados && state.kanban.metodos) { state.metodosLogados = true; log('quadro: funções da página: ' + state.kanban.metodos.join(', ')); }
		delete state.kanban.metodos;
		state.kanbanError = null;
	} catch (err) {
		const msg = String(err.message).split(String.fromCharCode(10))[0];
		if (state.kanbanError !== msg) log('quadro de pedidos: ' + msg);
		state.kanbanError = msg;
		if (kanbanPage) await kanbanPage.close().catch(() => {});
		kanbanPage = null;
		throw err;
	}
}

function leitores(cfg, today) {
	return {
		historico: () => history(cfg, today),
		comissao: async () => {
			await comissao(today);
			// sem contar pedidos, a aba do resumo só serve à comissão: fecha para não ocupar memória
			if (!countsOrders(cfg) && ordersPage) { await ordersPage.close().catch(() => {}); ordersPage = null; }
		},
		// memória JavaScript de cada aba aberta (o que cada página da Saipos ocupa) e do próprio contador
		memoria: async () => {
			const abas = [['Itens vendidos', page], ['Vendas por período', ordersPage], ['Quadro de pedidos', kanbanPage]];
			const out = [];
			for (const [nome, p] of abas) {
				if (!p || p.isClosed()) continue;
				const b = await p.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null)).catch(() => null);
				out.push({ nome, mb: b == null ? null : Math.round(b / 1048576) });
			}
			state.memoria = { at: new Date().toISOString(), contadorMb: Math.round(process.memoryUsage().rss / 1048576), abas: out };
		},
	};
}

// Abre uma tela da Saipos numa aba à parte, lê e fecha (para fontes lidas de vez em quando: não ocupam memória)
async function comPagina(url, fn) {
	if (!ctx) throw new Error('O navegador escondido ainda não abriu');
	const p = await ctx.newPage();
	try {
		await p.goto(url, { waitUntil: 'domcontentloaded' });
		return await fn(p);
	} finally {
		await p.close().catch(() => {});
	}
}

// situação de cada fonte, para a tela de saúde (/coletor)
const coletor = (cfg) => ({ fontes: agenda.estado(cfg), memoria: state.memoria || null, espacoSeg: agenda.espacoMs / 1000, orcamentoSeg: agenda.orcamentoMs / 1000 });

function start(cfg) {
	const p = contagem.periodo(cfg, new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }));
	log(`coletando ${p.period === 'hoje' ? 'só hoje (zera todo dia)' : `de ${p.start} a ${p.end}`}, a cada ${cfg.everySeconds}s`);
	(async function loop() {
		while (true) {
			try {
				await cycle(cfg);
			} catch (err) {
				state.error = err.message.split('\n')[0];
				log('erro:', state.error);
				// recomeça do zero na próxima volta
				if (ctx) await ctx.close().catch(() => {});
				ctx = null;
				ordersPage = null;
				kanbanPage = null;
			}
			// mínimo de 5s para não sobrecarregar a Saipos
			await sleep(Math.max(5, cfg.everySeconds) * 1000);
		}
	})();
	// atrasos ao vivo: lê o quadro a cada 2 s (só memória da aba) e recarrega a aba a cada quadroSeg (padrão 15 s)
	kanbanReloadMs = Math.max(8, Number(cfg.quadroSeg) || 15) * 1000;
	(async function loopQuadro() {
		while (true) {
			if (ctx && state.at) await agenda.rodar('quadro', lerQuadro, { cfg });
			await sleep(2000);
		}
	})();
}

// ---------- quadro de pedidos (atrasos ao vivo) ----------
// A tela "Delivery" da Saipos (colunas Em preparo → Aguardando entregador → Saiu para entrega → Entregue).
// Cada pedido traz o histórico das etapas com a hora de cada uma, o horário prometido e o canal.
// Guarda só número, canal, etapa e horários: nome, telefone e endereço do cliente não saem da página.
// A aba é recarregada a cada 20 s (quadroSeg) e lida a cada 5 s: pedido marcado como pronto sai da tela de atrasos em até ~25 s.
const KANBAN_URL = 'https://conta.saipos.com/#/app/sale/delivery/kanban/search-customer';
let kanbanReloadMs = 20e3;
async function readKanban() {
	let recarregou = false; // logo depois de abrir/recarregar a aba, os pedidos chegam aos poucos: espera assentar
	if (!kanbanPage || kanbanPage.isClosed()) {
		kanbanPage = await ctx.newPage();
		await kanbanPage.goto(KANBAN_URL, { waitUntil: 'domcontentloaded' });
		kanbanAt = Date.now();
		recarregou = true;
	} else if (Date.now() - kanbanAt > kanbanReloadMs) {
		// recarregar traz os pedidos novos e as etapas marcadas; respeita o espaço entre consultas à Saipos
		await agenda.antesDeConsultar('quadro');
		await kanbanPage.reload({ waitUntil: 'domcontentloaded' });
		kanbanAt = Date.now();
		recarregou = true;
	}
	return kanbanPage.evaluate(async (assentar) => {
		let vm = null;
		for (let i = 0; i < 60 && !vm; i++) {
			for (const el of document.querySelectorAll('.ng-scope')) {
				const sc = window.angular && angular.element(el).scope();
				if (sc && sc.vm && Array.isArray(sc.vm.statuses) && sc.vm.statuses.length) { vm = sc.vm; break; }
			}
			if (!vm) await new Promise((r) => setTimeout(r, 500));
		}
		if (!vm) throw new Error('quadro de pedidos não carregou');
		// as colunas aparecem antes dos pedidos: sem esperar, a lista saía vazia por um instante ("cozinha em dia")
		// e os atrasados voltavam na leitura seguinte. Espera o total de pedidos ficar igual por ~2 s seguidos.
		if (assentar) {
			const total = () => vm.statuses.reduce((n, st) => n + (st.sales || []).length, 0);
			let ultimo = -1, iguais = 0;
			for (let i = 0; i < 40 && iguais < 3; i++) {
				const n = total();
				if (n === ultimo) iguais++; else { iguais = 0; ultimo = n; }
				await new Promise((r) => setTimeout(r, 300));
			}
		}
		const metodos = Object.keys(vm).filter((k) => typeof vm[k] === 'function' && /load|search|refresh|update|fetch|get|sock|poll|reload|list/i.test(k)).slice(0, 40);
		const p = (x) => x.partner || {};
		const statuses = vm.statuses.map((s) => ({
			id: s.id_store_sale_status,
			name: String(s.desc_store_sale_status || ''),
			order: s.order,
			limit: Number(s.limit_time_minutes) || null,
			finished: !!(s._isFinished || (s.sale_status_type && s.sale_status_type.finished === 'Y')),
			type: s.sale_status_type ? String(s.sale_status_type.desc_sale_status_type || '') : '',
		}));
		const sales = [];
		for (const s of vm.statuses) {
			for (const x of s.sales || []) {
				sales.push({
					id: x.id_sale,
					number: x.sale_number,
					type: x.id_sale_type,
					status: s.id_store_sale_status,
					createdAt: x.created_at || null,
					promised: x.delivery_date_time || null,
					maxPrep: x.max_preparation_time != null ? Number(x.max_preparation_time) : null,
					channel: p(x).partner_sale ? String(p(x).partner_sale.desc_partner_sale || '') : null,
					store: p(x).store_partner_sale ? String(p(x).store_partner_sale.desc_store_partner || '') : null,
					deliveryBy: p(x).delivery_by || null,
					driverStatus: p(x).driver_status || null,
					driverAt: p(x).driver_event_at || null,
					history: (x.status_histories || []).map((h) => ({ at: h.created_at, status: h.id_store_sale_status })),
				});
			}
		}
		return { statuses, sales, metodos };
	}, recarregou);
}

// ---------- explorar uma tela da Saipos (só leitura, só do computador do contador) ----------
// Abre a tela numa aba à parte do navegador escondido, espera carregar e devolve as listas de dados
// que a página tem (ex. os pedidos do quadro de delivery), com os nomes dos campos e um exemplo.
// Dados pessoais de clientes (nome, telefone, endereço, documento...) voltam ocultos.
async function explore(url, waitMs = 12000) {
	if (!ctx) throw new Error('O navegador escondido ainda não abriu');
	if (!/^https:\/\/conta\.saipos\.com\//.test(url)) throw new Error('Só telas da Saipos');
	const p = await ctx.newPage();
	try {
		await p.goto(url, { waitUntil: 'domcontentloaded' });
		await p.waitForTimeout(waitMs);
		return await p.evaluate(() => {
			const PERSONAL = /name|nome|phone|fone|tel(?!ivery)|address|endere|street|rua|district|bairro|neighborhood|complement|reference|email|cpf|cnpj|document|zip|cep|latitude|longitude|^lat$|^lng$|city|cidade|customer|cliente|obs|note|comment/i;
			const describe = (v, k, depth) => {
				if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
				if (typeof v === 'string') return PERSONAL.test(k) ? '(oculto)' : v.slice(0, 60);
				if (typeof v !== 'object') return typeof v;
				if (PERSONAL.test(k)) return Array.isArray(v) ? `(oculto: lista ${v.length})` : { '(oculto)': Object.keys(v).filter((x) => !x.startsWith('$')) };
				if (Array.isArray(v)) return v.length ? [describe(v[0], k, depth + 1), `… ${v.length} itens`] : [];
				if (depth > 2) return `{${Object.keys(v).filter((x) => !x.startsWith('$')).slice(0, 12).join(', ')}}`;
				const o = {};
				for (const x of Object.keys(v).filter((x) => !x.startsWith('$')).slice(0, 80)) o[x] = describe(v[x], x, depth + 1);
				return o;
			};
			const found = new Map();
			const look = (obj, path, depth) => {
				if (!obj || typeof obj !== 'object' || depth > 2) return;
				for (const k of Object.keys(obj)) {
					if (k.startsWith('$') || k === 'this') continue;
					let v;
					try { v = obj[k]; } catch { continue; }
					if (Array.isArray(v)) {
						if (v.length && v[0] && typeof v[0] === 'object' && Object.keys(v[0]).length >= 6 && !found.has(path + k)) found.set(path + k, { onde: path + k, total: v.length, exemplo: describe(v[0], k, 0) });
					} else if (v && typeof v === 'object' && !(v instanceof Node) && depth < 2) look(v, path + k + '.', depth + 1);
				}
			};
			const seen = new Set();
			for (const el of document.querySelectorAll('.ng-scope')) {
				const sc = window.angular && angular.element(el).scope();
				if (!sc || seen.has(sc.$id)) continue;
				seen.add(sc.$id);
				look(sc, 'scope.', 0);
			}
			// só os dados estruturados: os textos da tela trazem nomes e telefones de clientes
			return { url: location.href, titulo: document.title, listas: [...found.values()].sort((a, b) => b.total - a.total) };
		});
	} finally {
		await p.close().catch(() => {});
	}
}

module.exports = { start, state, HIST, explore, coletor, comPagina };
