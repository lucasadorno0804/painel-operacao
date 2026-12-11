// agenda-tv.js — qual tela do painel /tv aparece em cada segundo (puro: roda no navegador e nos testes).
// Regra pelo relógio da parede, então várias TVs ficam sincronizadas e nada "escorrega":
//   a cada 10 min  → valor do ponto (1 min)         — ganha do contador quando os dois caem juntos (nessa rodada o contador não aparece)
//   a cada 2 min   → contador (1 min)
//   o resto        → atrasos (tela principal)
// "escala" encolhe os intervalos para testar (escala 60 = cada minuto vira 1 segundo).
(function (root) {
	const DEFAULT = { contadorCadaMin: 2, contadorSeg: 60, pontoCadaMin: 10, pontoSeg: 60, escala: 1, ponto: true };
	function tela(nowMs, opts) {
		const o = Object.assign({}, DEFAULT, opts || {});
		const k = o.escala > 0 ? o.escala : 1;
		const s = nowMs / 1000 * k;                    // segundos "de verdade" da agenda
		const pos = (cadaMin) => s % (cadaMin * 60);
		if (o.ponto && pos(o.pontoCadaMin) < o.pontoSeg) return { tela: 'ponto', restam: Math.max(0, (o.pontoSeg - pos(o.pontoCadaMin)) / k) };
		if (pos(o.contadorCadaMin) < o.contadorSeg) return { tela: 'contador', restam: Math.max(0, (o.contadorSeg - pos(o.contadorCadaMin)) / k) };
		return { tela: 'atrasos', restam: null };
	}
	const api = { tela, DEFAULT };
	if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AgendaTV = api;
})(typeof self !== 'undefined' ? self : this);
