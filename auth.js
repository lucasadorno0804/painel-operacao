// Quem pode mexer nos ajustes e ver os custos.
// No próprio PC do contador: sem PIN. Pelo túnel da Cloudflare ou pela rede: precisa do PIN.
// Depois de 5 PINs errados, recusa qualquer PIN por 10 minutos (evita adivinhar pela internet).

const crypto = require('crypto');

const MAX_FAILS = 5;
const LOCK_MS = 10 * 60 * 1000;
const fails = { n: 0, until: 0 };

function isLocal(req) {
	const ip = req.socket.remoteAddress || '';
	const viaTunnel = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'];
	return !viaTunnel && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
}

function samePin(a, b) {
	const x = Buffer.from(String(a || ''));
	const y = Buffer.from(String(b || ''));
	return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const locked = (now = Date.now()) => now < fails.until;

function canEdit(req, pin, adminPin, now = Date.now()) {
	if (isLocal(req)) return true;
	// abrir a tela sem PIN não conta como tentativa
	if (!adminPin || !pin || locked(now)) return false;
	if (samePin(pin, adminPin)) {
		fails.n = 0;
		return true;
	}
	if (++fails.n >= MAX_FAILS) {
		fails.n = 0;
		fails.until = now + LOCK_MS;
		console.log(`${MAX_FAILS} PINs errados seguidos: PIN bloqueado por 10 minutos`);
	}
	return false;
}

// Resposta 401 com a mensagem certa (PIN errado ou bloqueado)
function denied(adminPin) {
	return {
		error: locked() ? 'Muitas tentativas erradas. Espere 10 minutos e tente de novo.' : 'PIN necessário',
		locked: locked(),
		hasPin: !!adminPin,
	};
}

const reset = () => Object.assign(fails, { n: 0, until: 0 });

module.exports = { isLocal, canEdit, denied, reset };
