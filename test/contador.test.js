// Testes do que mexe com dinheiro (custo dos insumos) e com segurança (PIN).
// Rodar:  npm test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Ficha de exemplo num arquivo temporário (não toca no fichas.json da loja)
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'contador-')), 'fichas.json');
fs.writeFileSync(tmp, JSON.stringify({
	fileName: 'teste.xlsx',
	importedAt: '2026-01-01T00:00:00Z',
	fichas: [
		{ key: 'E', name: 'Cheese Burger', cost: 3.5, items: [
			{ name: 'Pão', qty: 1, unitCost: 2 },
			{ name: 'Molho da casa', qty: 30, unitCost: 0.05 },
		] },
		{ key: 'I', name: 'Molho da casa', cost: 9, preparo: true, items: [
			{ name: 'Maionese', qty: 200, unitCost: 0.03 },
			{ name: 'Alho', qty: 10, unitCost: 0.1 },
		] },
		// como na planilha: duas fichas "Picadinho" — a receita (2 kg de acém, rende 3,1 kg) e a marmita vendida
		{ key: 'P', name: 'Picadinho', cost: 72.4, preparo: true, items: [{ name: 'Acem', qty: 2000, unitCost: 0.0273 }] },
		{ key: 'Q', name: 'Picadinho', cost: 7.2, sold: true, menuNames: ['PICADINHO'], items: [
			{ name: 'Picadinho', qty: 200, unitCost: 0.0233 },
			{ name: 'Arroz', qty: 200, unitCost: 0.002 },
		] },
		// nome diferente no cardápio: a ficha "Batata Palito 150g" é vendida como "FRITAS INDIVIDUAL"
		{ key: 'B', name: 'Batata Palito 150g', cost: 3, sold: true, menuNames: ['FRITAS INDIVIDUAL'], items: [{ name: 'Batata', qty: 150, unitCost: 0.02 }] },
	],
	insumos: [
		{ name: 'Pão', unit: 'un', yield: null, unitCost: 2, tipo: '', fichaKey: null },
		{ name: 'Molho da casa', unit: 'g', yield: 300, unitCost: 0.05, tipo: '', fichaKey: 'I' },
		{ name: 'Picadinho', unit: 'g', yield: 3100, unitCost: 0.0233, tipo: '', fichaKey: 'P' },
		{ name: 'COCA-COLA ZERO LATA 350ML', unit: 'un', yield: 1, unitCost: 3.05, tipo: 'Comum', fichaKey: null },
		{ name: 'coca-cola zero ks 290ml', unit: 'un', yield: 1, unitCost: 3.05, tipo: 'Comum', fichaKey: null },
		{ name: 'AGUA SEM GÁS', unit: 'un', yield: 1, unitCost: 1.31, tipo: 'Comum', fichaKey: null },
	],
	hasMenu: true,
}));
process.env.FICHAS = tmp;
// fichas extras de teste (não usa o fichas-extras.json da loja)
const tmpExtras = path.join(path.dirname(tmp), 'fichas-extras.json');
fs.writeFileSync(tmpExtras, JSON.stringify({
	insumos: [{ name: 'Pão brioche mini', unit: 'un', unitCost: 1.7 }],
	fichas: [{ name: 'Pocket Teste', items: [{ name: 'Pão brioche mini', qty: 1 }, { name: 'Insumo que não existe', qty: 5 }] },
		{ name: 'Slider Custo Ficha', items: [{ name: 'Pão brioche mini', qty: 2, custo: 4 }, { name: 'Outro que não existe', qty: 10, custo: 0.5 }] }],
}));
process.env.FICHAS_EXTRAS = tmpExtras;
const fichas = require('../fichas');
const auth = require('../auth');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
const row = (c, name) => c.rows.find((r) => r.name === name);

test('custo dos insumos como sai da cozinha', () => {
	const c = fichas.consumption([{ id: 1, name: 'Cheese Burger', qtt: 2 }], {}, 'preparos');
	near(row(c, 'Pão').qty, 2);
	near(row(c, 'Molho da casa').qty, 60);
	near(c.totalCost, 2 * 2 + 60 * 0.05);
	assert.strictEqual(c.unitsWithFicha, 2);
});

test('matéria-prima abre o molho pelo rendimento', () => {
	const c = fichas.consumption([{ id: 1, name: 'Cheese Burger', qtt: 2 }], {}, 'materia');
	// 60 g de molho de uma receita que rende 300 g = 1/5 da receita
	near(row(c, 'Maionese').qty, 40);
	near(row(c, 'Alho').qty, 2);
	assert.strictEqual(row(c, 'Molho da casa'), undefined);
	near(c.totalCost, 2 * 2 + 40 * 0.03 + 2 * 0.1);
});

test('produto marcado "sem ficha" não entra no custo', () => {
	const c = fichas.consumption([{ id: 1, name: 'Cheese Burger', qtt: 3 }], { 1: 'none' }, 'preparos');
	assert.strictEqual(c.totalCost, 0);
	assert.strictEqual(c.unitsWithFicha, 0);
});

test('sugestão de ficha pelo nome', () => {
	assert.strictEqual(fichas.guess('Cheese Burguer'), 'E');
	assert.strictEqual(fichas.guess('CHEESE BURGER'), 'E');
	assert.strictEqual(fichas.guess('Combo Cheese Burger'), null); // combo não usa ficha de burger
	assert.strictEqual(fichas.guess('Refrigerante lata'), null);
});

const local = { socket: { remoteAddress: '127.0.0.1' }, headers: {} };
const fora = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-connecting-ip': '200.1.2.3' } };

test('no PC do contador não pede PIN', () => {
	auth.reset();
	assert.ok(auth.canEdit(local, undefined, '1234'));
});

test('de fora: precisa do PIN certo, e sem PIN criado não entra', () => {
	auth.reset();
	assert.ok(!auth.canEdit(fora, undefined, '1234'));
	assert.ok(!auth.canEdit(fora, '9999', '1234'));
	assert.ok(auth.canEdit(fora, '1234', '1234'));
	assert.ok(!auth.canEdit(fora, '1234', undefined));
});

test('5 PINs errados bloqueiam por 10 minutos', () => {
	auth.reset();
	const t = Date.now();
	for (let i = 0; i < 5; i++) assert.ok(!auth.canEdit(fora, '0000', '1234', t));
	assert.ok(!auth.canEdit(fora, '1234', '1234', t + 60e3), 'bloqueado mesmo com o PIN certo');
	assert.ok(auth.canEdit(local, undefined, '1234', t + 60e3), 'o PC da loja continua entrando');
	assert.ok(auth.canEdit(fora, '1234', '1234', t + 10 * 60e3 + 1), 'libera depois de 10 minutos');
});

test('abrir a tela sem PIN não conta como tentativa', () => {
	auth.reset();
	for (let i = 0; i < 20; i++) auth.canEdit(fora, '', '1234');
	assert.ok(auth.canEdit(fora, '1234', '1234'));
});

// ---------- opções dentro dos produtos (burger escolhido no combo) ----------
const contagem = require('../contagem');
const menu = [
	{ id: 10, name: 'Casa', categoryId: 1, category: 'Burgers' },
	{ id: 11, name: 'Cheeseburger', categoryId: 1, category: 'Burgers' },
	{ id: 12, name: 'Cheeseburger - CÓPIA', categoryId: 1, category: 'Burgers' },
	{ id: 13, name: 'Bacon crispy', categoryId: 1, category: 'Burgers' },
	{ id: 20, name: 'Combo Individual Ifood', categoryId: 2, category: 'Combos' },
	{ id: 21, name: 'Combo para dois Ifood', categoryId: 2, category: 'Combos' },
];

test('sugestão de produto pelo nome da opção', () => {
	assert.strictEqual(contagem.guessProduct('Casa Burger', menu), 10);
	assert.strictEqual(contagem.guessProduct('Cheeseburger', menu), 11); // não a "CÓPIA"
	assert.strictEqual(contagem.guessProduct('Adicionar - Bacon Crispy', menu), null); // adicional não é o burger
	assert.strictEqual(contagem.guessProduct('Ketchup e mostarda, por favor!', menu), null);
});

test('combos somam os burgers escolhidos no contador da categoria', () => {
	// exemplo do dia: 15 combos individuais + 1 para dois = 15 Casa e 2 Cheeseburger
	const rows = [
		{ id: 20, cat: 2, name: 'Combo Individual Ifood', qtt: 15 },
		{ id: 21, cat: 2, name: 'Combo para dois Ifood', qtt: 1 },
		{ id: 10, cat: 1, name: 'Casa', qtt: 4 },
	];
	const options = contagem.resolveOptions([
		{ group: 'Escolha seu lanche', name: 'Casa Burger', qtt: 15 },
		{ group: 'Escolha seu lanche', name: 'Cheeseburger', qtt: 2 },
		{ group: 'Escolha sua bebida', name: 'Coca-Cola 350ml', qtt: 16 },
	], {}, menu);
	const r = contagem.tally({ rows, options, productIds: [20, 21], categoryIds: [1, 2], products: menu });
	assert.strictEqual(r.total, 16, 'contador principal (combos) não muda');
	assert.deepStrictEqual(r.categories.map((c) => [c.name, c.total, c.fromOptions]), [['Burgers', 21, 17], ['Combos', 16, 0]]);
	// contando o produto Casa no principal: 4 avulsos + 15 dos combos
	assert.strictEqual(contagem.tally({ rows, options, productIds: [10], categoryIds: [], products: menu }).total, 19);
});

test('opção marcada "não conta" ou trocada nos ajustes', () => {
	const raw = [{ group: 'Escolha seu lanche', name: 'Casa Burger', qtt: 5 }, { group: 'Outro', name: 'casa  burger', qtt: 1 }];
	const off = contagem.resolveOptions(raw, { 'casa burger': 'none' }, menu);
	assert.strictEqual(off.length, 1, 'mesma opção em perguntas diferentes vira uma só');
	assert.strictEqual(off[0].qtt, 6);
	assert.strictEqual(off[0].target, null);
	const other = contagem.resolveOptions(raw, { 'casa burger': 13 }, menu);
	assert.strictEqual(other[0].target, 13);
	assert.strictEqual(other[0].auto, false);
});

// ---------- produtos iguais com nomes diferentes (delivery/salão/ifood) ----------
const grupos = require('../grupos');
const cardapio = [
	{ id: 1, name: 'Feijoada', categoryId: 5, category: 'Almoço' },
	{ id: 2, name: 'Feijoada - Delivery', categoryId: 5, category: 'Almoço' },
	{ id: 3, name: 'Fritas Ifood', categoryId: 6, category: 'Novas Porções' },
	{ id: 4, name: 'Fritas Salão', categoryId: 6, category: 'Novas Porções' },
	{ id: 5, name: 'Fritas', categoryId: 7, category: 'Porções' },
	{ id: 6, name: 'Onion rings', categoryId: 7, category: 'Porções' },
	{ id: 7, name: 'Onions Rings Ifood', categoryId: 6, category: 'Novas Porções' },
	{ id: 8, name: 'Cheeseburger', categoryId: 1, category: 'Burgers' },
	{ id: 9, name: 'Cheeseburger - CÓPIA', categoryId: 1, category: 'Burgers' },
];

test('junta sozinho os nomes de delivery, ifood, salão e cópia', () => {
	const g = grupos.groups(cardapio);
	assert.strictEqual(g.get(2), 1, 'Feijoada - Delivery → Feijoada');
	assert.strictEqual(g.get(3), 5, 'Fritas Ifood → Fritas');
	assert.strictEqual(g.get(4), 5);
	assert.strictEqual(g.get(9), 8);
	assert.strictEqual(g.get(7), 7, '"Onions" com s não junta sozinho');
});

test('juntar e separar na mão', () => {
	const g = grupos.groups(cardapio, { 7: 6, 9: 'none' });
	assert.strictEqual(g.get(7), 6, 'Onions Rings Ifood juntado com Onion rings');
	assert.strictEqual(g.get(9), 9, 'CÓPIA separado');
	assert.strictEqual(g.get(8), 8);
});

test('grupo usa uma ficha e soma as vendas numa linha', () => {
	const g = grupos.groups(cardapio);
	// ficha escolhida só no nome de delivery vale para o grupo todo
	assert.deepStrictEqual(grupos.groupFichaMap({ 2: 'FJ' }, g), { 1: 'FJ' });
	const sold = grupos.mergeSold([
		{ id: 1, name: 'Feijoada', qtt: 3 },
		{ id: 2, name: 'Feijoada - Delivery', qtt: 2 },
		{ id: null, name: 'Diversos - Feijoada', qtt: 1 },
	], g, cardapio);
	assert.deepStrictEqual(sold.map((x) => [x.id, x.name, x.qtt, x.names.length]), [[1, 'Feijoada', 5, 2], [null, 'Diversos - Feijoada', 1, 1]]);
});

test('sugestão de ficha ignora delivery/ifood/salão no nome', () => {
	assert.strictEqual(fichas.guess('Cheese Burguer - Delivery'), 'E');
	assert.strictEqual(fichas.guess('Cheese Burger Salão'), 'E');
});

// ---------- receita x prato vendido (aba Cardápio) ----------
test('marmita vendida usa a ficha do Cardápio, não a receita de mesmo nome', () => {
	assert.strictEqual(fichas.guess('Picadinho'), 'Q');
	assert.strictEqual(fichas.guess('Picadinho - Delivery'), 'Q');
	assert.strictEqual(fichas.guess('Fritas Individual'), 'B', 'nome do cardápio liga à ficha "Batata Palito 150g"');
	assert.strictEqual(fichas.guess('Molho da casa'), null, 'receita não é sugerida como produto vendido');
});

test('uma marmita gasta 200 g de picadinho pronto, não a receita inteira', () => {
	const prep = fichas.consumption([{ id: 1, name: 'Picadinho', qtt: 1 }], {}, 'preparos');
	near(row(prep, 'Picadinho').qty, 200);
	const mat = fichas.consumption([{ id: 1, name: 'Picadinho', qtt: 1 }], {}, 'materia');
	// 200 g de 3.100 g que a receita rende = 6,45% dos 2 kg de acém
	near(row(mat, 'Acem').qty, 2000 * 200 / 3100);
});

// ---------- combos sem ficha: insumos pelas escolhas do cliente ----------
test('combo sem ficha gasta as fichas do que foi escolhido; combo com ficha não muda', () => {
	const sold = [
		{ id: 20, name: 'Combo Individual Ifood', qtt: 22 },
		{ id: 30, name: 'Combo CASA Salão', qtt: 4 },
	];
	const raw = [
		{ name: 'Casa Burger', qtt: 13, parentId: 20 },
		{ name: 'Cheeseburger', qtt: 9, parentId: 20 },
		{ name: 'Fritas Individual (150Gr)', qtt: 22, parentId: 20 },
		{ name: 'Ketchup e mostarda', qtt: 3, parentId: 20 },
		{ name: 'Bruttus Burger', qtt: 4, parentId: 30 }, // combo com ficha: não entra de novo
	];
	const out = contagem.expandOptions(sold, raw, {
		hasFicha: (p) => p.id === 30,
		targetOf: (n) => (/casa/i.test(n) ? { id: 10, name: 'Casa' } : /ketchup/i.test(n) ? 'none' : null),
	});
	const by = (n) => out.find((x) => x.name === n);
	assert.strictEqual(by('Casa').qtt, 13);
	assert.deepStrictEqual(by('Casa').via, ['Combo Individual Ifood']);
	assert.strictEqual(by('Cheeseburger').qtt, 9, 'sem produto ligado: vai pelo nome (a ficha é sugerida pelo nome)');
	assert.strictEqual(by('Fritas Individual (150Gr)').qtt, 22);
	assert.strictEqual(by('Ketchup e mostarda'), undefined, '"Não conta" fica de fora');
	assert.strictEqual(by('Bruttus Burger'), undefined, 'combo com ficha não soma as escolhas');
	assert.strictEqual(by('Combo Individual Ifood').covered, true);
	assert.notStrictEqual(by('Combo CASA Salão').covered, true);
});

// ---------- revenda: bebida comprada pronta = 1 unidade do insumo ----------
test('bebida sem ficha usa o insumo de mesmo nome (sem açúcar = zero, tamanho desempata)', () => {
	assert.strictEqual(fichas.guessInsumo('Coca-Cola sem Açúcar 350ml'), 'ins:COCA-COLA ZERO LATA 350ML');
	assert.strictEqual(fichas.guessInsumo('Coca cola zero KS 290ml'), 'ins:coca-cola zero ks 290ml');
	assert.strictEqual(fichas.guessInsumo('Água Crystal sem Gás'), 'ins:AGUA SEM GÁS');
	assert.strictEqual(fichas.guessInsumo('Pocket cheese'), null);
	const c = fichas.consumption([{ id: 7, name: 'Coca-Cola sem Açúcar 350ml', qtt: 4 }], {}, 'preparos');
	near(row(c, 'COCA-COLA ZERO LATA 350ML').qty, 4);
	near(c.totalCost, 4 * 3.05);
	assert.strictEqual(c.products[0].ficha, 'COCA-COLA ZERO LATA 350ML (revenda)');
});

// ---------- remoções: o ingrediente removido não foi usado ----------
test('remoção desconta o ingrediente da ficha', () => {
	const c = fichas.consumption([{ id: 1, name: 'Cheese Burger', qtt: 3, removals: [{ name: 'Remover - Pão', qtt: 1 }, { name: 'Sem molho', qtt: 2 }] }], {}, 'preparos');
	near(row(c, 'Pão').qty, 2);
	near(row(c, 'Molho da casa').qty, 30); // 3 × 30 g − 2 × 30 g
	near(c.totalCost, 2 * 2 + 30 * 0.05);
	assert.strictEqual(c.removals.applied.length, 2);
	assert.strictEqual(row(c, 'Pão').removed, 1);
});

test('remoção dentro de um preparo (o molho dentro do burger) e em matéria-prima', () => {
	const c = fichas.consumption([{ id: 1, name: 'Cheese Burger', qtt: 2, removals: [{ name: 'Remover - Alho', qtt: 1 }] }], {}, 'materia');
	// 2 burgers × 30 g de molho (1/10 da receita de 300 g) → 2 g de alho; 1 sem alho → 1 g
	near(row(c, 'Alho').qty, 1);
	near(row(c, 'Maionese').qty, 40);
});

test('combo sem ficha: a remoção vale para o burger escolhido dentro dele', () => {
	const c = fichas.consumption([
		{ id: 50, name: 'Combo X', qtt: 1, covered: true, removals: [{ name: 'Remover - Pão', qtt: 1 }] },
		{ id: 1, name: 'Cheese Burger', qtt: 1, fromOptions: true, via: ['Combo X'] },
	], {}, 'preparos');
	near(row(c, 'Pão').qty, 0); // todo o pão foi removido; a linha fica para mostrar "1 removido"
	assert.strictEqual(row(c, 'Pão').removed, 1);
	assert.strictEqual(c.removals.applied[0].ingredient, 'Pão');
});

test('remoção sem ingrediente na ficha não desconta nada e avisa', () => {
	const c = fichas.consumption([{ id: 1, name: 'Cheese Burger', qtt: 1, removals: [{ name: 'Remover - Cebola', qtt: 1 }] }], {}, 'preparos');
	near(c.totalCost, 2 + 30 * 0.05);
	assert.strictEqual(c.removals.unresolved[0].reason, 'ingrediente não está na ficha');
});

test('período: "hoje" zera quando vira o dia; intervalo vai de uma data até outra', () => {
	const { periodo } = require('../contagem');
	assert.deepStrictEqual(periodo({ period: 'hoje', startDate: '2026-11-01' }, '2026-11-30'), { period: 'hoje', start: '2026-11-30', end: '2026-11-30', live: true, empty: false });
	// virou o dia: o período anda junto (o contador volta a zero)
	assert.strictEqual(periodo({ period: 'hoje' }, '2026-12-01').start, '2026-12-01');
	// semana passada: período fechado, não muda mais
	assert.deepStrictEqual(periodo({ period: 'intervalo', startDate: '2026-11-23', endDate: '2026-11-29' }, '2026-11-30'), { period: 'intervalo', start: '2026-11-23', end: '2026-11-29', live: false, empty: false });
	// sem data de fim (ou fim no futuro) = até hoje
	assert.strictEqual(periodo({ startDate: '2026-11-23' }, '2026-11-30').end, '2026-11-30');
	assert.strictEqual(periodo({ period: 'intervalo', startDate: '2026-11-23', endDate: '2026-12-25' }, '2026-11-30').live, true);
	// config antiga (sem period) continua igual: desde a data de início até hoje
	assert.strictEqual(periodo({ startDate: '2026-11-27' }, '2026-11-30').period, 'intervalo');
	// começa no futuro: nada a contar
	assert.strictEqual(periodo({ period: 'intervalo', startDate: '2026-12-05' }, '2026-11-30').empty, true);
});

test('fichas extras: entram junto da planilha, com aviso de insumo que não existe', () => {
	const m = fichas.load();
	const f = m.fichas.find((x) => x.name === 'Pocket Teste');
	assert.ok(f, 'ficha extra carregada');
	assert.strictEqual(f.key, 'X:pocket-teste');
	assert.strictEqual(f.sold, true);
	assert.strictEqual(Math.round(f.cost * 100) / 100, 1.7); // insumo novo: preço do arquivo; o que não existe conta 0
	assert.strictEqual(m.extras.fichas, 2);
	assert.strictEqual(m.extras.warnings.length, 2);
	assert.match(m.extras.warnings[0], /Insumo que não existe/);
	assert.strictEqual(fichas.guess('Pocket teste'), 'X:pocket-teste');
});

test('fichas extras: "custo" da linha vale mais que o preço do insumo', () => {
	const m = fichas.load();
	const f = m.fichas.find((x) => x.name === 'Slider Custo Ficha');
	assert.strictEqual(f.cost, 4.5);
	assert.strictEqual(f.items[0].unitCost, 2); // 4 / 2 un, não 1,70 do insumo
	assert.strictEqual(f.items[1].unitCost, 0.05);
});

test('preparos: previsão pelo dia da semana, estoque, validade e preparo dentro de outro', () => {
	const { plan, addDays } = require('../preparos');
	const today = '2026-12-01'; // terça
	// 28 dias: Molho gasta 1000 g nas terças e 200 g nos outros dias
	const days = [];
	for (let i = 28; i >= 1; i--) {
		const date = addDays(today, -i);
		const tue = new Date(date + 'T12:00:00Z').getUTCDay() === 2;
		days.push({ date, usage: new Map([['molho', tue ? 1000 : 200]]) });
	}
	days.push({ date: today, at: 'x', usage: new Map([['molho', 300]]) });
	const kitchen = [
		{ name: 'Molho', unit: 'g', yield: 500, items: [{ name: 'Maionese', qty: 400, unit: 'g', preparo: true }, { name: 'Sal', qty: 10, unit: 'g' }] },
		{ name: 'Maionese', unit: 'g', yield: 1000, items: [{ name: 'Ovo', qty: 2, unit: 'un' }] },
	];
	const p = plan({ days, kitchen, cfg: { itens: { Molho: { estoque: 100 } } }, today, cobertura: 2 });
	const m = p.preparos.find((x) => x.name === 'Molho');
	assert.strictEqual(p.dias, 28);
	assert.strictEqual(m.porSemana[2], 1000);
	assert.strictEqual(m.porSemana[3], 200);
	// hoje falta 1000 - 300 = 700; amanhã (quarta) 200; menos 100 de estoque = 800
	assert.strictEqual(m.previsao, 900);
	assert.strictEqual(m.produzir, 800);
	assert.strictEqual(m.receitas, 1.6);
	// Maionese: 400 g por receita de molho × 1,6 = 640 g, 0,64 receita
	const mai = p.preparos.find((x) => x.name === 'Maionese');
	assert.ok(Math.abs(mai.deOutros - 640) < 1e-9);
	assert.ok(Math.abs(mai.receitas - 0.64) < 1e-9);
	// separar: sal 16 g e ovo 1,28 un (a maionese é preparo, fica fora)
	const sep = Object.fromEntries(p.separar.map((s) => [s.name, Math.round(s.qty * 100) / 100]));
	assert.deepStrictEqual(sep, { Ovo: 1.28, Sal: 16 });
	// margem de 20%: previsão 900 × 1,2 = 1080; produzir 1080 − 100 = 980
	const mg = plan({ days, kitchen, cfg: { margem: 0.2, itens: { Molho: { estoque: 100 } } }, today, cobertura: 2 }).preparos.find((x) => x.name === 'Molho');
	assert.ok(Math.abs(mg.previsao - 1080) < 1e-9);
	assert.ok(Math.abs(mg.produzir - 980) < 1e-9);
	assert.strictEqual(mg.semMargem, 900);
	// validade de 1 dia: produz só para hoje
	const v = plan({ days, kitchen, cfg: { itens: { Molho: { validade: 1 } } }, today, cobertura: 3 }).preparos.find((x) => x.name === 'Molho');
	assert.strictEqual(v.janela, 1);
	assert.strictEqual(v.previsao, 700);
	assert.strictEqual(v.vence, '2026-12-02');
});

test('fichas: modo cozinha abre o lanche montado e para no preparo', () => {
	const c = fichas.consumption([{ id: 1, name: 'Cheese Burger', qtt: 2 }], { 1: 'E' }, 'cozinha');
	const names = c.rows.map((r) => r.name).sort();
	assert.ok(names.includes('Molho da casa'));
	assert.ok(c.rows.find((r) => r.name === 'Molho da casa').preparo);
});

test('preparos: estoque de agora desconta o que saiu depois da contagem e diz quando acaba', () => {
	const { plan, addDays } = require('../preparos');
	const today = '2026-12-01'; // terça
	// 28 dias gastando 1200 g por dia
	const days = [];
	for (let i = 28; i >= 1; i--) days.push({ date: addDays(today, -i), usage: new Map([['molho', 1200]]) });
	// hoje: já saíram 500 g; a contagem (2000 g) foi feita quando tinham saído 200 g
	days.push({ date: today, at: 'x', usage: new Map([['molho', 500]]) });
	const kitchen = [{ name: 'Molho', unit: 'g', yield: 1000, items: [] }];
	const cfg = { horario: { abre: '12:00', fecha: '22:00' }, itens: { Molho: { estoque: 2000, estoqueDia: today, estoqueBase: 200 } } };
	// 17h: metade do horário (12h–22h) passou
	const p = plan({ days, kitchen, cfg, today, cobertura: 1, now: 17 * 60 }).preparos[0];
	assert.strictEqual(p.saiu, 300); // 500 − 200
	assert.strictEqual(p.agora, 1700);
	// falta hoje 1200 − 500 = 700 (até 22h); amanhã 1200 por dia, de 12h a 22h: 1700 − 700 = 1000 → 1000/1200 de amanhã ≈ 20h20
	assert.strictEqual(p.acaba.date, addDays(today, 1));
	assert.ok(p.acaba.m >= 20 * 60 && p.acaba.m <= 20 * 60 + 30, 'acaba amanhã por volta das 20h: ' + p.acaba.m);
	// produzir usa o estoque de agora: 700 − 1700 < 0 → nada
	assert.strictEqual(p.produzir, 0);
	// estoque pequeno: 350 g agora acaba hoje na metade do que falta (17h → 22h, metade = 19h30)
	cfg.itens.Molho.estoque = 650;
	const q = plan({ days, kitchen, cfg, today, cobertura: 1, now: 17 * 60 }).preparos[0];
	assert.strictEqual(q.agora, 350);
	assert.strictEqual(q.acaba.date, today);
	assert.strictEqual(q.acaba.m, 19 * 60 + 30);
	// curva aprendida: um dia com tudo saindo até as 14h faz o estoque acabar mais cedo que a linear
	const snaps = new Map(days.slice(0, 28).map((d) => [d.date, [[12 * 60, 0], [13 * 60, 600], [14 * 60, 1200]]]));
	const r = plan({ days, kitchen, cfg: { ...cfg, itens: { Molho: { estoque: 2000, estoqueDia: today, estoqueBase: 500 } } }, today, cobertura: 1, now: 17 * 60, snaps });
	assert.strictEqual(r.curvaDias, 28);
	assert.strictEqual(r.preparos[0].acaba.date, addDays(today, 2));
	assert.ok(r.preparos[0].acaba.m < 14 * 60, 'pela curva, acaba antes das 14h: ' + r.preparos[0].acaba.m);
});

test('atrasos: prometido, limite da coluna, entregador esperando, esquecido e quase', () => {
	const { analyze } = require('../atrasos');
	const now = Date.parse('2026-12-04T20:00:00Z');
	const ago = (m) => new Date(now - m * 60e3).toISOString();
	const statuses = [
		{ id: 1, name: 'Em preparo', order: 1, limit: 30, finished: false, type: 'Produção' },
		{ id: 2, name: 'Aguardando entregador', order: 2, limit: 15, finished: false, type: 'Expedição' },
		{ id: 3, name: 'Saiu para entrega', order: 3, limit: 40, finished: false, type: 'Entrega' },
		{ id: 4, name: 'Entregue', order: 4, limit: null, finished: true, type: 'Finalizado' },
	];
	const sales = [
		// passou 8 min do prometido, 20 min em preparo
		{ number: 217, status: 1, createdAt: ago(25), promised: ago(8), channel: 'iFood', history: [{ at: ago(20), status: 1 }] },
		// 35 min em preparo (limite 30), prometido daqui a 10 min
		{ number: 218, status: 1, createdAt: ago(36), promised: ago(-10), channel: 'iFood', history: [{ at: ago(35), status: 1 }] },
		// entregador do app chegou há 4 min e o pedido ainda está em preparo
		{ number: 219, status: 1, createdAt: ago(10), promised: ago(-20), driverStatus: 'ARRIVED_AT_ORIGIN', driverAt: ago(4), history: [{ at: ago(10), status: 1 }] },
		// ficha parada há 2 h em preparo, sem horário prometido
		{ number: 2, status: 1, createdAt: ago(120), promised: null, history: [] },
		// no prazo, faltam 3 min: "quase"
		{ number: 220, status: 1, createdAt: ago(15), promised: ago(-3), history: [{ at: ago(15), status: 1 }] },
		// saiu para entrega no prazo: nada
		{ number: 221, status: 3, createdAt: ago(30), promised: ago(-5), history: [{ at: ago(10), status: 3 }] },
		// entregue atrasado: não conta (já fechou)
		{ number: 222, status: 4, createdAt: ago(80), promised: ago(30), history: [{ at: ago(20), status: 4 }] },
	];
	const r = analyze({ at: 'x', statuses, sales }, now);
	assert.strictEqual(r.abertos, 6);
	const n = r.atrasados.map((x) => x.number);
	assert.deepStrictEqual(n.slice().sort((a, b) => a - b), [2, 217, 218, 219]);
	assert.strictEqual(r.atrasados[0].number, 2); // mais grave: 2 h parada (coluna 90 min + esquecido 120)
	const f = (num) => r.atrasados.find((x) => x.number === num);
	assert.deepStrictEqual(f(217).motivos.map((m) => m.tipo), ['prometido']);
	assert.ok(Math.abs(f(217).prometido - 8) < 1e-9);
	assert.deepStrictEqual(f(218).motivos.map((m) => m.tipo), ['coluna']);
	assert.ok(Math.abs(f(218).motivos[0].min - 5) < 1e-9);
	assert.deepStrictEqual(f(219).motivos.map((m) => m.tipo), ['entregador']);
	assert.deepStrictEqual(f(2).motivos.map((m) => m.tipo), ['coluna', 'esquecido']);
	assert.deepStrictEqual(r.quase.map((x) => x.number), [220]);
	assert.deepStrictEqual(r.colunas.map((c) => c.abertos), [5, 0, 1]);
});

test('comissão: ciclo de 26 a 25 e valor do ponto com 30% retido', () => {
	const { ciclo, pickTaxa, valorPonto } = require('../comissao');
	assert.deepStrictEqual(ciclo('2026-12-04'), { start: '2026-11-26', end: '2026-12-25' });
	assert.deepStrictEqual(ciclo('2026-12-25'), { start: '2026-11-26', end: '2026-12-25' });
	assert.deepStrictEqual(ciclo('2026-12-26'), { start: '2026-12-26', end: '2027-01-25' });
	assert.deepStrictEqual(ciclo('2026-01-10'), { start: '2025-12-26', end: '2026-01-25' });
	assert.deepStrictEqual(ciclo('2026-12-04', -1), { start: '2026-10-26', end: '2026-11-25' });
	assert.deepStrictEqual(pickTaxa({ sales_count: 10, total_service_fee: 1234.5, total_amount: 9000 }), { key: 'total_service_fee', value: 1234.5 });
	assert.strictEqual(pickTaxa({ sales_count: 10 }), null);
	const v = valorPonto({ taxas: 1000, pontos: 50 });
	assert.strictEqual(v.retido, 300);
	assert.strictEqual(v.base, 700);
	assert.strictEqual(v.valor, 14);
	assert.strictEqual(valorPonto({ taxas: 1000, pontos: 0 }).valor, null);
});

test('coletor: agenda de fontes com prioridade, orçamento por volta e espaçamento entre consultas', async () => {
	const { criarAgenda } = require('../fontes');
	let t = 0;
	const esperas = [];
	const a = criarAgenda({ espacoMs: 3000, orcamentoMs: 5000, agora: () => t, esperar: async (ms) => { esperas.push(ms); t += ms; } });
	a.registrar({ id: 'itens', nome: 'Itens', principal: true });
	a.registrar({ id: 'lenta', nome: 'Lenta', cadaMs: () => 60000 });
	a.registrar({ id: 'rapida', nome: 'Rápida', cadaMs: () => 15000 });
	a.registrar({ id: 'desligada', nome: 'Desligada', ativa: () => false });
	// principal não entra nas vencidas; desligada também não
	assert.deepStrictEqual(a.vencidas().map((f) => f.id), ['lenta', 'rapida']);
	// a lenta gasta 6 s: estoura o orçamento de 5 s e a rápida fica para a próxima volta
	const rodou = [];
	await a.rodarSecundarias({}, { lenta: async () => { rodou.push('lenta'); t += 6000; }, rapida: async () => { rodou.push('rapida'); } });
	assert.deepStrictEqual(rodou, ['lenta']);
	assert.deepStrictEqual(a.vencidas().map((f) => f.id), ['rapida']);
	// erro fica registrado e não derruba a volta
	await a.rodar('rapida', async () => { throw new Error('Saipos respondeu 429\nmais texto'); });
	const st = Object.fromEntries(a.estado().map((f) => [f.id, f]));
	assert.strictEqual(st.rapida.erro, 'Saipos respondeu 429');
	assert.strictEqual(st.rapida.erros, 1);
	assert.strictEqual(st.lenta.ms, 6000);
	assert.strictEqual(st.lenta.leituras, 1);
	// principal com relancar: o erro volta para quem chamou
	await assert.rejects(a.rodar('itens', async () => { throw new Error('caiu'); }, { relancar: true }), /caiu/);
	// espaçamento: duas consultas seguidas esperam 3 s entre elas
	a.marcarConsulta('itens');
	await a.antesDeConsultar('lenta');
	assert.deepStrictEqual(esperas, [3000]);
	assert.strictEqual(a.estado().find((f) => f.id === 'lenta').consultas, 1);
});

test('atrasos: marca o que está em preparo (a TV mostra só esses em destaque)', () => {
	const { analyze } = require('../atrasos');
	const now = Date.parse('2026-12-04T20:00:00Z');
	const ago = (m) => new Date(now - m * 60e3).toISOString();
	const statuses = [
		{ id: 1, name: 'Em preparo', order: 1, limit: 30, finished: false, type: 'Produção' },
		{ id: 2, name: 'Saiu para entrega', order: 2, limit: 40, finished: false, type: 'Entrega' },
	];
	const sales = [
		{ number: 1, status: 1, createdAt: ago(40), promised: ago(5), history: [{ at: ago(35), status: 1 }] },
		{ number: 2, status: 2, createdAt: ago(70), promised: ago(10), history: [{ at: ago(50), status: 2 }] },
	];
	const r = analyze({ at: 'x', statuses, sales }, now);
	const f = (n) => r.atrasados.find((x) => x.number === n);
	assert.strictEqual(f(1).emPreparo, true);
	assert.strictEqual(f(2).emPreparo, false);
});

test('painel /tv: agenda pelo relógio (atrasos, contador a cada 2 min, ponto a cada 10 min)', () => {
	const { tela } = require('../public/agenda-tv.js');
	const base = Date.parse('2026-12-04T12:00:00Z'); // minuto cheio, múltiplo de 10
	const at = (min, seg) => tela(base + (min * 60 + seg) * 1000).tela;
	assert.strictEqual(at(0, 5), 'ponto');       // minuto 10 ganha do contador
	assert.strictEqual(at(0, 59), 'ponto');      // o ponto fica 1 minuto
	assert.strictEqual(at(1, 5), 'atrasos');     // acabou o ponto; o contador desta rodada fica de fora
	assert.strictEqual(at(2, 5), 'contador');    // a cada 2 min, por 1 minuto
	assert.strictEqual(at(2, 59), 'contador');
	assert.strictEqual(at(3, 5), 'atrasos');
	assert.strictEqual(at(4, 30), 'contador');
	assert.strictEqual(at(5, 30), 'atrasos');
	assert.strictEqual(at(10, 1), 'ponto');
	// sem valor do ponto, a rodada do ponto vira contador/atrasos
	assert.strictEqual(tela(base + 5000, { ponto: false }).tela, 'contador');
	// escala 60: cada minuto vira 1 segundo (para testar a tela depressa)
	const rapido = (ms) => tela(base + ms, { escala: 60, contadorSeg: 20, pontoSeg: 30 });
	assert.strictEqual(rapido(0).tela, 'ponto');
	assert.strictEqual(rapido(500).tela, 'atrasos');
	assert.strictEqual(rapido(2000).tela, 'contador');
	assert.ok(rapido(2100).restam > 0);
});

test('atrasos: só delivery (balcão, mesa e ficha ficam de fora)', () => {
	const { analyze } = require('../atrasos');
	const now = Date.parse('2026-12-04T20:00:00Z');
	const ago = (m) => new Date(now - m * 60e3).toISOString();
	const statuses = [{ id: 1, name: 'Em preparo', order: 1, limit: 30, finished: false, type: 'Produção' }];
	const late = (number, type) => ({ number, type, status: 1, createdAt: ago(60), promised: ago(20), history: [{ at: ago(50), status: 1 }] });
	const r = analyze({ at: 'x', statuses, sales: [late(1, 1), late(2, 2), late(3, 3), late(4, 4), late(5, undefined)] }, now);
	assert.deepStrictEqual(r.atrasados.map((x) => x.number).sort(), [1, 5]);
	assert.strictEqual(r.abertos, 2);
	assert.strictEqual(r.colunas[0].abertos, 2);
});
