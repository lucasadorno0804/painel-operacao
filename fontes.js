// Agenda do coletor da Saipos: cada página lida é uma "fonte" com nome, intervalo e prioridade.
//
//   principal  — lida em toda volta, antes de tudo (a contagem da TV): itens vendidos e pedidos
//   secundária — lida quando chega a hora dela, só enquanto sobra tempo na volta (orcamentoMs),
//                da mais atrasada para a menos atrasada: uma página lenta não segura a contagem da TV
//
// Consultas à Saipos (buscar um relatório) ficam espaçadas: antesDeConsultar() espera o intervalo mínimo
// desde a última consulta, para o número de fontes não aumentar o risco de a Saipos bloquear (erro 429).
// Cada leitura guarda quando foi, quanto tempo levou e o erro: é o que a tela de saúde (/coletor) mostra.

function criarAgenda({ espacoMs = 3000, orcamentoMs = 10000, agora = () => Date.now(), esperar = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
	const fontes = new Map();
	let ultimaConsulta = 0;

	function registrar(def) {
		fontes.set(def.id, {
			id: def.id,
			nome: def.nome,
			principal: !!def.principal,
			cadaMs: def.cadaMs || (() => 15000),
			ativa: def.ativa || (() => true),
			proxima: 0,
			ultima: null,
			ms: null,
			erro: null,
			erroEm: null,
			leituras: 0,
			erros: 0,
			consultas: 0,
		});
	}

	// roda a leitura de uma fonte medindo o tempo; erro fica registrado (e volta para quem chamou, se pedir)
	async function rodar(id, fn, { relancar = false, cfg } = {}) {
		const f = fontes.get(id);
		const t0 = agora();
		try {
			const r = await fn();
			f.ultima = agora();
			f.ms = f.ultima - t0;
			f.erro = null;
			f.leituras++;
			return r;
		} catch (err) {
			f.ms = agora() - t0;
			f.erro = String((err && err.message) || err).split('\n')[0];
			f.erroEm = agora();
			f.erros++;
			if (relancar) throw err;
			return undefined;
		} finally {
			f.proxima = agora() + f.cadaMs(cfg);
		}
	}

	// espera o intervalo mínimo desde a última consulta à Saipos (chame logo antes de buscar um relatório)
	async function antesDeConsultar(id) {
		const falta = ultimaConsulta + espacoMs - agora();
		if (falta > 0) await esperar(falta);
		ultimaConsulta = agora();
		const f = id && fontes.get(id);
		if (f) f.consultas++;
	}
	// consulta feita fora da agenda (a contagem principal): conta para o espaçamento das próximas
	const marcarConsulta = (id) => { ultimaConsulta = agora(); const f = id && fontes.get(id); if (f) f.consultas++; };

	// fontes secundárias na hora de rodar, da mais atrasada para a menos
	function vencidas(cfg) {
		const t = agora();
		return [...fontes.values()].filter((f) => !f.principal && f.ativa(cfg) && f.proxima <= t).sort((a, b) => a.proxima - b.proxima);
	}

	// roda as secundárias vencidas enquanto couber no orçamento da volta
	async function rodarSecundarias(cfg, leitores) {
		const inicio = agora();
		for (const f of vencidas(cfg)) {
			if (agora() - inicio >= orcamentoMs) break;
			const fn = leitores[f.id];
			if (fn) await rodar(f.id, fn, { cfg });
		}
	}

	function estado(cfg) {
		const t = agora();
		return [...fontes.values()].map((f) => ({
			id: f.id, nome: f.nome, principal: f.principal, ativa: f.ativa(cfg),
			cadaSeg: Math.round(f.cadaMs(cfg) / 1000),
			ultima: f.ultima ? new Date(f.ultima).toISOString() : null,
			haSeg: f.ultima ? Math.round((t - f.ultima) / 1000) : null,
			ms: f.ms, erro: f.erro, erroEm: f.erroEm ? new Date(f.erroEm).toISOString() : null,
			leituras: f.leituras, erros: f.erros, consultas: f.consultas,
		}));
	}

	return { registrar, rodar, antesDeConsultar, marcarConsulta, vencidas, rodarSecundarias, estado, espacoMs, orcamentoMs };
}

module.exports = { criarAgenda };
