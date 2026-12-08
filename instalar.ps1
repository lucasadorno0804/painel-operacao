# Prepara este computador para rodar o contador de burgers.
# Rode uma vez (clique duas vezes em "Instalar.cmd"). Pode rodar de novo sem problema.

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Passo($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Yellow }
function Tem($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Recarregar-Path {
	$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

try {
	Passo 'Node.js'
	if (-not (Tem node)) {
		if (-not (Tem winget)) { throw 'Instale o Node.js LTS em https://nodejs.org e rode este instalador de novo.' }
		Write-Host 'Instalando o Node.js LTS (pode pedir permissão do Windows)...'
		winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
		Recarregar-Path
		if (-not (Tem node)) { throw 'O Node.js foi instalado, mas o Windows ainda não o reconhece. Feche esta janela e rode o instalador de novo.' }
	}
	Write-Host "Node $(node --version) ok"

	Passo 'Bibliotecas do contador'
	npm install --omit=dev --no-audit --no-fund
	if ($LASTEXITCODE -ne 0) { throw 'npm install falhou' }

	Passo 'Navegador usado para ler a Saipos'
	npx playwright install chromium
	if ($LASTEXITCODE -ne 0) { throw 'Não consegui baixar o Chromium do Playwright' }

	Passo 'Cloudflare (acesso de fora da loja)'
	function Achar-Cloudflared {
		$c = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
		if (-not $c) { foreach ($p in "${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe") { if (Test-Path $p) { $c = $p } } }
		$c
	}
	$cf = Achar-Cloudflared
	if (-not $cf -and (Tem winget)) {
		Write-Host 'Instalando o cloudflared...'
		winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
		Recarregar-Path
		$cf = Achar-Cloudflared
	}
	if ($cf) { Write-Host 'cloudflared ok' }
	else { Write-Host 'cloudflared não instalado: o contador funciona só na rede da loja.' -ForegroundColor DarkYellow }

	Passo 'Atalho na área de trabalho'
	$desk = [Environment]::GetFolderPath('Desktop')
	$sh = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desk 'Contador.lnk'))
	$sh.TargetPath = Join-Path $PSScriptRoot 'Contador.cmd'
	$sh.WorkingDirectory = $PSScriptRoot
	# ícone da marca da loja (marca\icone.ico, fora do repositório), senão o neutro
	$ico = Join-Path $PSScriptRoot 'marca\icone.ico'
	if (-not (Test-Path $ico)) { $ico = Join-Path $PSScriptRoot 'public\assets\contador.ico' }
	if (Test-Path $ico) { $sh.IconLocation = $ico }
	$sh.Save()
	Write-Host 'Atalho "Contador" criado.'

	Write-Host ''
	Write-Host '=== PRONTO ===' -ForegroundColor Green
	Write-Host '1. Clique em "Contador" na área de trabalho.'
	Write-Host '2. Na primeira vez abre uma janela da Saipos: faça o login nela.'
	Write-Host '3. Escolha os produtos em http://localhost:3000/ajustes'
}
catch {
	Write-Host ''
	Write-Host "ERRO: $($_.Exception.Message)" -ForegroundColor Red
}
Write-Host ''
Read-Host 'Aperte Enter para fechar'
