// Túnel da Cloudflare (acesso de fora da loja), controlado pelo próprio servidor.
// Usa um "quick tunnel": não precisa de conta, mas o link muda toda vez que o túnel reinicia.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const LINK_FILE = path.join(__dirname, 'link-externo.txt');
const state = { status: 'off', url: null, error: null, since: null };
let proc = null;
let port = 3000;
let wanted = false;
let retry = null;

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), '[túnel]', ...a);

function findCloudflared() {
	try {
		const out = execFileSync('where', ['cloudflared'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
		const first = out.split(/\r?\n/).find(Boolean);
		if (first) return first.trim();
	} catch {}
	const candidates = [
		path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'cloudflared', 'cloudflared.exe'),
		path.join(process.env.ProgramFiles || 'C:\\Program Files', 'cloudflared', 'cloudflared.exe'),
	];
	return candidates.find((p) => fs.existsSync(p)) || null;
}

function launch() {
	clearTimeout(retry);
	const exe = findCloudflared();
	if (!exe) {
		Object.assign(state, { status: 'missing', url: null, error: 'cloudflared não instalado (rode o Instalar.cmd)' });
		return;
	}
	Object.assign(state, { status: 'starting', url: null, error: null, since: new Date() });
	log('abrindo…');
	const p = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], {
		windowsHide: true,
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	proc = p;
	const onData = (buf) => {
		const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
		if (m && proc === p && state.url !== m[0]) {
			Object.assign(state, { status: 'on', url: m[0], error: null, since: new Date() });
			log('no ar:', m[0]);
			try { fs.writeFileSync(LINK_FILE, m[0] + '\n'); } catch {}
		}
	};
	p.stdout.on('data', onData);
	p.stderr.on('data', onData);
	p.on('error', (err) => {
		if (proc !== p) return;
		Object.assign(state, { status: 'error', url: null, error: err.message });
	});
	p.on('exit', (code) => {
		if (proc !== p) return; // foi trocado por um novo de propósito
		proc = null;
		if (!wanted) {
			Object.assign(state, { status: 'off', url: null, error: null });
			return;
		}
		// caiu sozinho: tenta de novo (o link novo aparece nos ajustes)
		Object.assign(state, { status: 'error', url: null, error: `túnel caiu (código ${code}), tentando de novo…` });
		log('caiu, reabrindo em 10s');
		retry = setTimeout(launch, 10000);
	});
	// sem link em 60s: reinicia
	setTimeout(() => {
		if (proc === p && state.status === 'starting') {
			log('sem resposta em 60s, reiniciando');
			restart();
		}
	}, 60000);
}

function kill() {
	clearTimeout(retry);
	const p = proc;
	proc = null;
	if (p) try { p.kill(); } catch {}
}

function start(p) {
	if (p) port = p;
	wanted = true;
	if (!proc) launch();
}

function stop() {
	wanted = false;
	kill();
	Object.assign(state, { status: 'off', url: null, error: null });
	try { fs.unlinkSync(LINK_FILE); } catch {}
	log('desligado');
}

function restart() {
	wanted = true;
	kill();
	launch();
}

// Endereço deste PC na rede da loja (para TVs e celulares no mesmo Wi-Fi)
function lanAddress() {
	const ips = [];
	for (const list of Object.values(os.networkInterfaces())) {
		for (const a of list || []) if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
	}
	return ips.find((ip) => /^(192\.168|10\.)/.test(ip)) || ips.find((ip) => /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) || ips[0] || null;
}

// Ao fechar o contador, fecha o túnel junto
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { kill(); process.exit(0); });
process.on('exit', kill);

module.exports = { start, stop, restart, state, lanAddress };
