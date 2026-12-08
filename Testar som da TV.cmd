@echo off
rem Confere se o som da meta vai tocar na TV, SEM TOCAR NADA (não estraga a surpresa).
rem Abre uma janela com o resultado; feche com Alt+F4 depois de ler.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0abrir-tela.ps1" -Url "http://localhost:3000/?testarsom"
