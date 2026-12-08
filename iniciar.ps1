# Liga o contador. Ele mesmo abre o túnel da Cloudflare (acesso de fora)
# e mostra os links na tela de ajustes: http://localhost:3000/ajustes
# Uso: clique duas vezes em "Contador.cmd" (ou no atalho da área de trabalho).

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Test-Path (Join-Path $PSScriptRoot 'node_modules'))) {
	Write-Host 'Falta instalar. Clique duas vezes em Instalar.cmd primeiro.' -ForegroundColor Red
	Read-Host 'Aperte Enter para fechar'
	exit 1
}

if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {
	Write-Host 'O contador já está ligado. Abrindo a tela...' -ForegroundColor Yellow
	& (Join-Path $PSScriptRoot 'abrir-tela.ps1')
	Start-Sleep -Seconds 3
	exit 0
}

Write-Host ''
Write-Host '=== CONTADOR ===' -ForegroundColor Green
Write-Host 'Tela:     http://localhost:3000'
Write-Host 'Ajustes:  http://localhost:3000/ajustes  (produtos, meta e o link para acessar de fora)' -ForegroundColor Yellow
Write-Host ''
Write-Host 'Deixe esta janela aberta. Fechar a janela desliga o contador e o túnel.'
Write-Host ''

# abre a tela assim que o servidor responder
# (com o som da meta sempre liberado: abrir-tela.ps1)
Start-Job -ArgumentList (Join-Path $PSScriptRoot 'abrir-tela.ps1') -ScriptBlock {
	param($abrir)
	for ($i = 0; $i -lt 30; $i++) {
		Start-Sleep -Seconds 1
		try { Invoke-WebRequest 'http://localhost:3000/api/settings' -UseBasicParsing -TimeoutSec 2 | Out-Null; break } catch {}
	}
	& $abrir
} | Out-Null

# roda na própria janela: fechar a janela fecha o contador e o cloudflared junto
node server.js
