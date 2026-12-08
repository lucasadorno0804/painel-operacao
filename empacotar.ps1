# Gera "contador.zip" para levar o contador a outro computador.
# Não leva o login da Saipos (.saipos-perfil), as bibliotecas (o Instalar.cmd baixa) nem o PIN.

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$tmp = Join-Path $env:TEMP 'contador-pacote'
$zip = Join-Path $PSScriptRoot 'contador.zip'
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory $tmp | Out-Null

$itens = 'public', 'server.js', 'source.js', 'saipos.js', 'tunnel.js', 'fichas.js', 'preparos.js', 'atrasos.js', 'comissao.js', 'fontes.js', 'auth.js', 'contagem.js', 'grupos.js', 'package.json', 'package-lock.json',
	'iniciar.ps1', 'instalar.ps1', 'abrir-tela.ps1', 'Contador.cmd', 'Instalar.cmd', 'Tela da TV.cmd', 'Testar som da TV.cmd','LEIA-ME.txt', 'README.md', 'CHANGELOG.md',
	'config.example.json', 'fichas-extras.example.json', 'repasse.example.json', 'preparos.example.json', 'comissao.example.json', 'somar-categorias.example.json'
foreach ($i in $itens) { Copy-Item $i -Destination $tmp -Recurse }
# fichas técnicas já importadas (planilha): o servidor não precisa importar de novo
if (Test-Path 'fichas.json') { Copy-Item 'fichas.json' -Destination $tmp }
# fichas que não estão na planilha (sliders, calabresa, aniversário 9 anos...)
if (Test-Path 'fichas-extras.json') { Copy-Item 'fichas-extras.json' -Destination $tmp }
# itens em que o app paga só uma parte do preço (CMV)
if (Test-Path 'repasse.json') { Copy-Item 'repasse.json' -Destination $tmp }
# preparos da cozinha: validade, estoque e preparos fora da planilha (o histórico fica: o outro PC lê de novo)
if (Test-Path 'preparos.json') { Copy-Item 'preparos.json' -Destination $tmp }
# marca da loja (logo, badge e ícone) e cartões somados da TV
if (Test-Path 'marca') { Copy-Item 'marca' -Destination $tmp -Recurse }
# comissão por pontos: desconto e pontos de cada ciclo
if (Test-Path 'comissao.json') { Copy-Item 'comissao.json' -Destination $tmp }

$cfg = Get-Content config.json -Raw -Encoding utf8 | ConvertFrom-Json
$cfg.PSObject.Properties.Remove('adminPin')
[IO.File]::WriteAllText((Join-Path $tmp 'config.json'), ($cfg | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding $false))

if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $tmp '*') -DestinationPath $zip
Remove-Item $tmp -Recurse -Force
Write-Host "Pacote criado: $zip" -ForegroundColor Green
