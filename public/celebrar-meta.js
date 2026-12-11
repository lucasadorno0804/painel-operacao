// Comemoração da meta para o /painel: quando a contagem chega na meta com a tela aberta,
// cobre a tela toda por ~10 s com "META BATIDA!", confete e os dois sons (buzina e "Batemos a meta").
// Só dispara na passagem (faltava e agora não falta): abrir a tela com a meta já batida não comemora.
// Respeita o aviso da meta dos ajustes (goalEnabled). Para ver sem esperar a meta: ?testarmeta no endereço.
(function () {
	const SEG = 10;
	const css = document.createElement('style');
	css.textContent = `
	#metaHit { position: fixed; inset: 0; z-index: 100; display: grid; place-content: center; text-align: center; gap: .4em; background: radial-gradient(circle at 50% 45%, #2e1a0a 0%, #212322 70%); opacity: 0; visibility: hidden; transition: opacity .5s ease, visibility 0s .5s; }
	#metaHit.show { opacity: 1; visibility: visible; transition: opacity .4s ease; }
	#metaHit h1 { font: 700 7.5em/1 'Clash', sans-serif; text-transform: uppercase; letter-spacing: .04em; color: #E56910; text-shadow: 0 .04em 0 #00000066; transform: scale(.8); }
	#metaHit.show h1 { animation: metaPop .8s cubic-bezier(.16,1,.3,1) both; }
	#metaHit #metaHitNum { font: 700 13em/1 'Clash', sans-serif; color: #F4EFE6; font-variant-numeric: tabular-nums; text-shadow: 0 .03em 0 #00000066; margin: -.1em 0; }
	#metaHit .mais { color: #FFCD00; display: inline-block; }
	#metaHit p { font: 700 2.2em/1.2 'Clash', sans-serif; letter-spacing: .1em; text-transform: uppercase; color: #F2E4CB; }
	#metaHit canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
	#metaHit h1, #metaHit #metaHitNum, #metaHit p { position: relative; z-index: 1; }   /* o texto fica na frente dos grafismos */
	@keyframes metaMais { 40% { transform: scale(1.5); } }
	#metaHit .mais.pulo { animation: metaMais .5s ease; }
	@keyframes metaPop { from { transform: scale(.55); opacity: 0; } 60% { transform: scale(1.06); opacity: 1; } to { transform: scale(1); } }`;
	document.head.appendChild(css);
	const box = document.createElement('div');
	box.id = 'metaHit'; box.setAttribute('aria-live', 'assertive');
	box.innerHTML = '<canvas></canvas><h1>Meta batida!</h1><div id="metaHitNum"></div><p id="metaHitSub"></p>';
	document.body.appendChild(box);

	// ---- som: buzina, depois "Batemos a meta" (arquivos em public/audio) ----
	const sons = ['DJairhorn', 'BatemosMeta'].map((n) => { const a = new Audio('/audio/' + n + '.mp3'); a.preload = 'auto'; return a; });
	let liberado = false;
	async function liberar() {
		try { for (const a of sons) { a.muted = true; await a.play(); a.pause(); a.currentTime = 0; a.muted = false; } liberado = true; } catch { /* espera um toque */ }
	}
	addEventListener('pointerdown', () => { if (!liberado) liberar(); });
	addEventListener('keydown', () => { if (!liberado) liberar(); });
	liberar();   // TV aberta com --autoplay-policy=no-user-gesture-required já passa direto
	async function tocar() {
		for (const a of sons) {
			try { a.muted = false; a.currentTime = 0; await a.play(); await new Promise((r) => { a.onended = r; a.onerror = r; }); }
			catch { return; }                 // bloqueado: sem som, mas a animação continua
		}
	}

	// ---- grafismos da marca: se houver marca/grafismos no contador, eles caem no lugar do confete ----
	const imgs = [];
	fetch('/assets/grafismos').then((r) => r.json()).then((lista) => { for (const u of lista) { const im = new Image(); im.src = u; imgs.push(im); } }).catch(() => {});
	let raf = 0;
	function grafismos(ms, usar) {
		const cv = box.querySelector('canvas'), ctx = cv.getContext('2d');
		const dpr = Math.min(2, devicePixelRatio || 1);
		const W = (cv.width = innerWidth * dpr), H = (cv.height = innerHeight * dpr);
		const base = Math.min(W, H), ps = [];
		const novo = (x, y, vx, vy, grav) => {
			const im = usar[(Math.random() * usar.length) | 0], s = base * (.075 + Math.random() * .09);
			ps.push({ im, x, y, vx, vy, grav, r: Math.random() * 6.28, vr: (Math.random() - .5) * .06, w: s * im.naturalWidth / Math.max(im.naturalWidth, im.naturalHeight), h: s * im.naturalHeight / Math.max(im.naturalWidth, im.naturalHeight), fase: Math.random() * 6.28 });
		};
		// dois canhões nos cantos de baixo lançam grafismos para cima; depois chove de cima, de vários tamanhos
		for (let i = 0; i < 16; i++) {
			const a1 = -Math.PI / 3 + (Math.random() - .5) * .9, a2 = -Math.PI * 2 / 3 + (Math.random() - .5) * .9, v = (.7 + Math.random() * .7) * H / 55;
			novo(0, H, Math.cos(a1) * v, Math.sin(a1) * v, H / 3200); novo(W, H, Math.cos(a2) * v, Math.sin(a2) * v, H / 3200);
		}
		const fim = performance.now() + ms; let proximo = 0;
		cancelAnimationFrame(raf);
		(function quadro(t) {
			ctx.clearRect(0, 0, W, H);
			if (t < fim - ms * .3 && t > proximo) { novo(Math.random() * W, -base * .1, (Math.random() - .5) * 2, H / 300 * (.8 + Math.random() * .9), 0); proximo = t + 85; }
			for (let i = ps.length - 1; i >= 0; i--) {
				const p = ps[i]; p.vy += p.grav; p.vx *= p.grav ? .995 : 1; p.x += p.vx + (p.grav ? 0 : Math.sin(t / 600 + p.fase) * 1.2); p.y += p.vy; p.r += p.vr;
				if (p.y > H + base * .2) { ps.splice(i, 1); continue; }
				ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.drawImage(p.im, -p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
			}
			if (t < fim || ps.length) raf = requestAnimationFrame(quadro); else ctx.clearRect(0, 0, W, H);
		})(performance.now());
	}

	// ---- confete (sem os grafismos da marca) ----
	function confete(ms) {
		const usar = imgs.filter((i) => i.complete && i.naturalWidth);
		if (usar.length) return grafismos(ms, usar);
		const cv = box.querySelector('canvas'), ctx = cv.getContext('2d');
		const dpr = Math.min(2, devicePixelRatio || 1);
		const W = (cv.width = innerWidth * dpr), H = (cv.height = innerHeight * dpr);
		const cores = ['#E56910', '#FFCD00', '#F4EFE6', '#F2E4CB'], tam = Math.max(8, Math.min(W, H) / 70), ps = [];
		const lancar = (x, y, dir) => { for (let i = 0; i < 140; i++) { const a = dir + (Math.random() - .5) * 1.1, v = (.6 + Math.random()) * H / 55; ps.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6, vr: (Math.random() - .5) * .3, w: tam * (.6 + Math.random() * .6), h: tam * (.3 + Math.random() * .4), c: cores[i % cores.length] }); } };
		lancar(0, H, -Math.PI / 3); lancar(W, H, -Math.PI * 2 / 3);
		const fogos = []; let proximoFogo = 0;
		const estourar = () => { const cx = W * (.15 + Math.random() * .7), cy = H * (.15 + Math.random() * .4), cor = cores[(Math.random() * 4) | 0]; for (let i = 0; i < 70; i++) { const an = Math.random() * Math.PI * 2, v = (.3 + Math.random()) * H / 70; fogos.push({ x: cx, y: cy, vx: Math.cos(an) * v, vy: Math.sin(an) * v, vida: 1, c: cor }); } };
		const fim = performance.now() + ms; let choveu = false;
		cancelAnimationFrame(raf);
		(function quadro(t) {
			ctx.clearRect(0, 0, W, H);
			if (!choveu && t > fim - ms * .55) { choveu = true; for (let i = 0; i < 90; i++) ps.push({ x: Math.random() * W, y: -tam * 2, vx: (Math.random() - .5) * 3, vy: 2 + Math.random() * 4, r: Math.random() * 6, vr: (Math.random() - .5) * .3, w: tam, h: tam * .5, c: cores[i % 4] }); }
			if (t < fim - ms * .2 && t > proximoFogo) { estourar(); proximoFogo = t + 420; }
			for (const f of fogos) { f.vy += H / 9000; f.vx *= .985; f.x += f.vx; f.y += f.vy; f.vida -= .014; if (f.vida > 0) { ctx.globalAlpha = Math.max(0, f.vida); ctx.fillStyle = f.c; ctx.beginPath(); ctx.arc(f.x, f.y, tam / 3, 0, 7); ctx.fill(); } }
			ctx.globalAlpha = 1;
			for (let i = fogos.length - 1; i >= 0; i--) if (fogos[i].vida <= 0) fogos.splice(i, 1);
			for (const p of ps) { p.vy += H / 3200; p.vx *= .995; p.x += p.vx; p.y += p.vy; p.r += p.vr; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore(); }
			if (t < fim) raf = requestAnimationFrame(quadro); else ctx.clearRect(0, 0, W, H);
		})(performance.now());
	}

	let timer = 0, base = '', cr = 0, maisAntes = 0;
	// o número da meta sobe de 0 até a meta enquanto a tela comemora
	function contar(goal) {
		const el = document.getElementById('metaHitNum'); cancelAnimationFrame(cr); maisAntes = 0;
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = Number(goal).toLocaleString('pt-BR'); return; }
		const t0 = performance.now(), D = 1800;
		(function q(t) { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(goal * e).toLocaleString('pt-BR'); if (k < 1) cr = requestAnimationFrame(q); })(t0);
	}
	// pedidos que entram acima da meta durante a comemoração: "+N" que salta
	function passou(n) {
		if (!box.classList.contains('show') || !(n > 0)) return;
		$sub().innerHTML = base + ' · <span class="mais">+' + n + ' acima</span>';
		if (n !== maisAntes) { maisAntes = n; const m = $sub().querySelector('.mais'); m.classList.add('pulo'); }
	}
	function celebrar(goal, escopo) {
		base = (escopo ? 'Meta ' + escopo + ': ' : 'Meta: ') + Number(goal).toLocaleString('pt-BR') + ' pedidos';
		$sub().textContent = base;
		contar(goal);
		box.classList.remove('show'); void box.offsetWidth; box.classList.add('show');
		clearTimeout(timer); timer = setTimeout(() => box.classList.remove('show'), SEG * 1000);
		if (!matchMedia('(prefers-reduced-motion: reduce)').matches) confete(SEG * 800);
		tocar();
	}
	const $sub = () => document.getElementById('metaHitSub');

	// ---- passagem pela meta ----
	let antes = null;                                    // { chave, falta } da leitura anterior
	function checar(o) {                                 // { atual, goal, escopo (texto, ex.: "do delivery"), ativo }
		if (!(o.goal > 0) || o.atual == null) return;
		const chave = o.goal + '|' + (o.escopo || ''), falta = Math.max(0, o.goal - o.atual);
		if (o.ativo !== false && antes && antes.chave === chave && antes.falta > 0 && falta === 0) celebrar(o.goal, o.escopo);
		antes = { chave, falta };
	}
	if (/[?&]testarmeta/.test(location.search)) setTimeout(() => celebrar(528, 'do delivery'), 3000);
	window.CelebrarMeta = { checar, celebrar, passou };
})();
