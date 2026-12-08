// De onde vem o número de burgers vendidos.
// "mock"   → número simulado que sobe sozinho (para testar a tela)
// "saipos" → lido do relatório "Itens vendidos" da dashboard da Saipos (ver saipos.js)

const START = Date.now();
let collector = null;

function mock(config) {
	// Sobe ~1 burger a cada 4s, com pequenos saltos, a partir de mockStart
	const secs = (Date.now() - START) / 1000;
	const steps = Math.floor(secs / 4);
	let extra = 0;
	for (let i = 0; i < steps; i++) extra += 1 + ((i * 7919) % 5 === 0 ? 2 : 0);
	return { total: config.mockStart + extra };
}

function saipos(config) {
	if (!collector) {
		collector = require('./saipos');
		collector.start(config.saipos);
	}
	const s = collector.state;
	if (s.needsLogin) {
		if (s.total === null) throw new Error('Faça login na Saipos na janela que abriu');
		return { total: s.total, orders: s.orders, categories: s.categories, range: s.range, warning: 'login na Saipos necessário', at: s.at };
	}
	if (s.total === null) throw new Error(s.error || 'Lendo a Saipos pela primeira vez…');
	return { total: s.total, orders: s.orders, categories: s.categories, range: s.range, warning: s.error ? 'última leitura falhou' : null, at: s.at };
}

function getBurgerCount(config) {
	return config.source === 'saipos' ? saipos(config) : mock(config);
}

// Começa a coletar assim que o servidor sobe, sem esperar a primeira tela abrir
function init(config) {
	if (config.source === 'saipos') {
		try { saipos(config); } catch {}
	}
}

// Lista de produtos do cardápio (vem do coletor da Saipos depois do primeiro acesso)
function products() {
	if (!collector) return { list: [], at: null };
	return { list: collector.state.products, at: collector.state.productsAt };
}

// Quantidade vendida de cada item do cardápio, de todas as categorias (para a tela de insumos)
function sold() {
	if (!collector) return { items: [], options: [], resolved: [], at: null };
	const s = collector.state;
	// options: escolhidas dentro de cada produto · resolved: produto em que cada opção conta
	return { items: s.sold || [], options: s.rawOptions || [], resolved: s.options || [], range: s.range, at: s.at };
}

// Opções vendidas dentro dos produtos e o produto em que cada uma conta (para a tela de ajustes)
function options() {
	return collector ? collector.state.options || [] : [];
}

// Quadro de pedidos lido por último (atrasos ao vivo)
function kanban() {
	if (!collector) return { data: null, error: null };
	return { data: collector.state.kanban || null, error: collector.state.kanbanError || null };
}

// Resumo de vendas dos ciclos de comissão (atual e anterior)
function comissao() {
	if (!collector) return { atual: null, anterior: null, error: null };
	const s = collector.state;
	return { atual: s.comissao || null, anterior: s.comissaoAnterior || null, error: s.comissaoError || null };
}

// Saúde do coletor: cada fonte (página da Saipos), última leitura, tempo, erros e memória
function coletor(config) {
	if (!collector) return { fontes: [], memoria: null, desligado: true };
	return collector.coletor(config.saipos);
}

// Explora uma tela da Saipos no navegador escondido (só leitura; ver saipos.js)
function explore(url) {
	if (!collector) return Promise.reject(new Error('O coletor da Saipos não está ligado'));
	return collector.explore(url);
}

module.exports = { getBurgerCount, init, products, sold, options, explore, kanban, comissao, coletor };
