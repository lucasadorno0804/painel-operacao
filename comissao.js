// Comissão por pontos: valor do ponto = (total das taxas de serviço − 30%) ÷ quantidade de pontos.
// Ciclo: do dia 26 do mês anterior até o dia 25 do mês (ex. 26/11 a 25/12).
// Conta pura, para dar para testar.

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => { const dt = new Date(Date.UTC(y, m, d)); return dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1) + '-' + pad(dt.getUTCDate()); };

// ciclo que contém "today" (offset −1 = o anterior, +1 = o próximo)
function ciclo(today, offset = 0) {
	const [y, m, d] = today.split('-').map(Number);
	// mês (0-11) em que o ciclo TERMINA: até o dia 25 é este mês, a partir do 26 é o próximo
	const endMonth = (d >= 26 ? m : m - 1) + offset;
	return { start: iso(y, endMonth - 1, 26), end: iso(y, endMonth, 25) };
}

// campo do resumo da Saipos com o total das taxas de serviço (o nome exato vem do relatório)
const TAXA = [/service.?(fee|tax|charge)/i, /(tax|fee).?serv/i, /servi[cç]o/i, /service/i];
function pickTaxa(numeros, chosen) {
	if (!numeros) return null;
	if (chosen && chosen in numeros) return { key: chosen, value: numeros[chosen] };
	const keys = Object.keys(numeros).filter((k) => !/count|qtd|quant|percent/i.test(k));
	for (const re of TAXA) {
		const k = keys.find((x) => re.test(x));
		if (k) return { key: k, value: numeros[k] };
	}
	return null;
}

function valorPonto({ taxas, desconto = 0.3, pontos }) {
	if (taxas == null || !isFinite(taxas)) return { base: null, retido: null, valor: null };
	const retido = taxas * desconto;
	const base = taxas - retido;
	return { base, retido, valor: pontos > 0 ? base / pontos : null };
}

module.exports = { ciclo, pickTaxa, valorPonto };
