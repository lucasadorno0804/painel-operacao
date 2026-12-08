// Tela de preparos: quanto a cozinha gastou de cada preparo por dia e quanto produzir.
// Conta pura (sem Saipos nem arquivos), para dar para testar.
//
// days:    [{ date: 'AAAA-MM-DD', at, usage: Map(chave → quantidade) }]  (histórico, um por dia)
// kitchen: fichas.kitchenPreparos() + os "outros" do preparos.json (sem receita)
// cfg:     preparos.json → { cobertura, margem, itens: { nome: { validade, estoque, estoqueEm, margem } } }
//
// Previsão de um dia = média do mesmo dia da semana nas últimas 4 semanas (sábado vende diferente de
// terça); sem esse dia no histórico, a média de todos os dias.
// Produzir para N dias (cobertura), sem passar da validade: hoje (o que falta do dia) + os próximos.
// Margem de segurança ("margem": 0.2 = 20%) soma em cima da previsão de venda, para não faltar no pico.
// Estoque de agora = contado − o que a Saipos vendeu depois da contagem. "Acaba por volta das Xh" pela
// previsão do resto do dia, espalhada pela curva de horas (ver whenEnds).
// Produzir = previsão + margem − estoque de agora. Preparo que vai dentro de outro (ex. Buttermilk no frango) soma o que
// a produção do outro gasta.

const { key } = require('./contagem');

// dias guardados do histórico (3 meses). A previsão usa as últimas 4 semanas; o resto aparece no gráfico.
const HIST_DAYS = 92;
// pasta do histórico: o coletor da Saipos grava, o servidor lê
const HIST_DIR = process.env.HISTORICO || require('path').join(__dirname, 'historico');

const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const weekday = (d) => new Date(d + 'T12:00:00Z').getUTCDay();

// ordem por quantidade: peso/volume em g ou ml primeiro, do maior para o menor; "un" depois
const amount = (x) => (x.unit === 'kg' || x.unit === 'l' ? x.qty * 1000 : x.qty);
const byAmount = (a, b) => ((a.unit === 'un') - (b.unit === 'un')) || amount(b) - amount(a) || a.name.localeCompare(b.name);

// ---------- curva do dia: que parte do gasto do dia já saiu em cada hora ----------
// 49 pontos, de meia em meia hora (0h a 24h), de 0 a 1. Vem das leituras guardadas ao longo dos dias
// (snaps: [[minuto do dia, gasto acumulado]]); sem elas, gasto igual entre a abertura e o fechamento.
const STEP = 30;
const POINTS = 1440 / STEP + 1;
const hhmm = (s, def) => { const m = String(s || '').match(/^(\d{1,2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : def; };
function linearCurve(abre, fecha) {
	return Array.from({ length: POINTS }, (_, i) => { const m = i * STEP; return m <= abre ? 0 : m >= fecha ? 1 : (m - abre) / (fecha - abre); });
}
function curveFrom(snaps, total) {
	if (!snaps || snaps.length < 3 || !(total > 0)) return null;
	return Array.from({ length: POINTS }, (_, i) => {
		let v = 0;
		for (const [m, t] of snaps) if (m <= i * STEP) v = t;
		return Math.min(1, v / total);
	});
}
// fração do dia já gasta no minuto m (interpolada entre as meias horas)
const curveAt = (c, m) => { const i = Math.max(0, Math.min(POINTS - 2, Math.floor(m / STEP))); const f = Math.max(0, Math.min(1, (m - i * STEP) / STEP)); return c[i] + (c[i + 1] - c[i]) * f; };

// Quando o estoque acaba, andando de 5 em 5 minutos pela previsão (sem a margem: é o gasto esperado).
// Hoje: o que falta do dia (previsão − já gasto) espalhado pelo resto da curva. Olha até 8 dias.
function whenEnds(stock, { today, now, prev, hoje, curveOf }) {
	if (stock <= 0) return { date: today, m: now, ja: true };
	let s = stock;
	for (let k = 0; k < 8; k++) {
		const d = addDays(today, k);
		const c = curveOf(weekday(d));
		const total = k === 0 ? Math.max(0, prev(d) - hoje) : prev(d);
		const from = k === 0 ? now : 0;
		const f0 = curveAt(c, from);
		const span = 1 - f0;
		if (total <= 0 || span <= 1e-9) continue;
		if (s > total) { s -= total; continue; }
		for (let m = from; m <= 1440; m += 5) if (total * (curveAt(c, m) - f0) / span >= s) return { date: d, m };
		return { date: d, m: 1440 };
	}
	return null; // dura mais de 8 dias
}

function plan({ days, kitchen, cfg = {}, today, cobertura, now = 0, snaps = new Map() }) {
	// horário da loja (preparos.json → "horario": { "abre": "11:00", "fecha": "23:30" })
	const hor = cfg.horario || {};
	const abre = hhmm(hor.abre, 11 * 60), fecha = Math.max(hhmm(hor.fecha, 23 * 60 + 30), abre + 60);
	const linear = linearCurve(abre, fecha);
	const itens = cfg.itens || {};
	const setting = (name) => itens[name] || Object.entries(itens).find(([k]) => key(k) === key(name))?.[1] || {};
	const cover = Math.max(1, Math.min(14, Math.round(Number(cobertura || cfg.cobertura) || 2)));
	const sorted = days.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
	const past = sorted.filter((d) => d.date < today).slice(-28);
	const todayDay = sorted.find((d) => d.date === today) || null;
	const shown = sorted.slice(-(HIST_DAYS + 1));
	const window = Array.from({ length: cover }, (_, i) => addDays(today, i));

	// curva de cada dia da semana: média das últimas 4 do mesmo dia com leituras; senão de todos; senão o horário
	const dayCurve = new Map();
	for (const d of past) {
		const total = [...d.usage.values()].reduce((s, v) => s + v, 0);
		const sn = snaps.get(d.date);
		const c = curveFrom(sn, Math.max(total, sn && sn.length ? sn[sn.length - 1][1] : 0));
		if (c) dayCurve.set(d.date, c);
	}
	const avg = (list) => (list.length ? Array.from({ length: POINTS }, (_, i) => list.reduce((s, c) => s + c[i], 0) / list.length) : null);
	const allCurves = avg([...dayCurve.values()]);
	const curves = Array.from({ length: 7 }, (_, w) => avg([...dayCurve.entries()].filter(([d]) => weekday(d) === w).slice(-4).map(([, c]) => c)) || allCurves || linear);
	const curveOf = (w) => curves[w];
	const curvaDias = dayCurve.size;

	const rows = kitchen.map((p) => {
		const k = key(p.name);
		const use = (d) => (d && d.usage.get(k)) || 0;
		// gasto por dia, na ordem de "datas" (resposta 4× menor que um objeto por dia)
		const hist = shown.map(use);
		const media = past.length ? past.reduce((s, d) => s + use(d), 0) / past.length : 0;
		const porSemana = Array.from({ length: 7 }, (_, w) => {
			const same = past.filter((d) => weekday(d.date) === w).slice(-4);
			return same.length ? same.reduce((s, d) => s + use(d), 0) / same.length : null;
		});
		const prev = (d) => { const v = porSemana[weekday(d)]; return v == null ? media : v; };
		const st = setting(p.name);
		const validade = Number(st.validade) > 0 ? Math.round(Number(st.validade)) : null;
		const janela = window.slice(0, validade ? Math.min(cover, validade) : cover);
		const hoje = use(todayDay);
		const semMargem = janela.reduce((s, d, i) => s + (i === 0 ? Math.max(0, prev(d) - hoje) : prev(d)), 0);
		// margem do preparo, senão a geral (0 a 100%)
		const mg = Number(st.margem != null ? st.margem : cfg.margem);
		const margem = mg > 0 && mg <= 1 ? mg : 0;
		const previsao = semMargem * (1 + margem);
		const estoque = st.estoque != null && isFinite(Number(st.estoque)) ? Number(st.estoque) : null;
		// estoque de agora = contado − o que saiu depois da contagem (no dia da contagem, só o que saiu
		// depois dela: "estoqueBase" é o gasto daquele dia na hora em que o estoque foi digitado)
		let agora = null, saiu = 0, acaba = null;
		if (estoque != null) {
			// sem dia da contagem (estoque gravado antes desta conta): vale como contado agora
			const d0 = st.estoqueDia || today;
			const base = st.estoqueDia && st.estoqueBase != null ? Number(st.estoqueBase) || 0 : null;
			for (const d of sorted) if (d.date >= d0 && d.date <= today) saiu += use(d) - (d.date === d0 ? (base == null ? use(d) : base) : 0);
			saiu = Math.max(0, saiu);
			agora = Math.max(0, estoque - saiu);
			acaba = whenEnds(agora, { today, now, prev, hoje, curveOf });
		}
		return {
			name: p.name, unit: p.unit, yield: p.yield || null, ficha: p.ficha || null, items: p.items || [], outro: !!p.outro,
			hist, media, porSemana, hoje, validade, estoque, estoqueEm: st.estoqueEm || null, agora, saiu, acaba,
			janela: janela.length, ate: janela[janela.length - 1], previsao, semMargem, margem, deOutros: 0, produzir: 0, receitas: null,
			vence: validade ? addDays(today, validade) : null,
		};
	});

	// produção: o que vende + o que os outros preparos gastam ao serem produzidos (até 4 níveis)
	const byKey = new Map(rows.map((r) => [key(r.name), r]));
	for (let pass = 0; pass < 5; pass++) {
		const derived = new Map();
		for (const r of rows) {
			const prod = Math.max(0, r.previsao + r.deOutros - (r.agora || 0));
			r.produzir = prod;
			r.receitas = r.yield > 0 ? prod / r.yield : null;
			if (!r.receitas) continue;
			for (const it of r.items) {
				const sub = byKey.get(key(it.name));
				if (sub && sub !== r) derived.set(sub, (derived.get(sub) || 0) + it.qty * r.receitas);
			}
		}
		let changed = false;
		for (const r of rows) {
			const v = derived.get(r) || 0;
			if (Math.abs(v - r.deOutros) > 1e-6) { r.deOutros = v; changed = true; }
		}
		if (!changed) break;
	}

	// ingredientes comprados para fazer tudo o que precisa ser produzido
	const sep = new Map();
	for (const r of rows) {
		if (!r.receitas) continue;
		for (const it of r.items) {
			if (byKey.has(key(it.name))) continue; // preparo: já está na lista de produção
			const s = sep.get(key(it.name)) || { name: it.name, unit: it.unit || 'un', qty: 0, para: [] };
			s.qty += it.qty * r.receitas;
			if (!s.para.includes(r.name)) s.para.push(r.name);
			sep.set(key(it.name), s);
		}
	}

	rows.sort((a, b) => b.produzir - a.produzir || b.media - a.media || a.name.localeCompare(b.name));
	return {
		today, now, abre, fecha, curvaDias, cobertura: cover, janela: window, margem: Number(cfg.margem) > 0 && Number(cfg.margem) <= 1 ? Number(cfg.margem) : 0,
		dias: past.length, guardados: sorted.filter((d) => d.date < today).length, primeiro: sorted.length ? sorted[0].date : null, hojeAt: todayDay ? todayDay.at : null,
		desde: past.length ? past[0].date : null,
		datas: shown.map((d) => d.date),
		preparos: rows,
		// maior quantidade primeiro (g e ml juntos; unidades no fim)
		separar: [...sep.values()].sort(byAmount),
	};
}

module.exports = { plan, addDays, weekday, whenEnds, linearCurve, HIST_DAYS, HIST_DIR };
