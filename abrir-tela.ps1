# Abre a tela do contador em tela cheia com o SOM SEMPRE LIBERADO (buzina da meta),
# sem precisar tocar na página. Usa o Chrome (ou o Edge) com um perfil só para a TV,
# porque a opção de som só vale numa janela nova do navegador.
# Uso: clique duas vezes em "Tela da TV.cmd" (ou no atalho "TV").
# Sair da tela cheia: F11. Fechar: Alt+F4.

param([string]$Url = 'http://localhost:3000')

$candidatos = @(
	"$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
	"${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
	"$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
	"${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
	"$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)
$nav = $candidatos | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

if (-not $nav) {
	# sem Chrome/Edge: abre no navegador padrão (aí o som pode pedir um toque no botão "Ativar som")
	Start-Process $Url
	exit 0
}

$perfil = Join-Path $env:LOCALAPPDATA 'ContadorTV'
Start-Process $nav -ArgumentList @(
	"--user-data-dir=`"$perfil`"",
	'--autoplay-policy=no-user-gesture-required',
	'--no-first-run',
	'--no-default-browser-check',
	'--start-fullscreen',
	"--app=$Url"
)
