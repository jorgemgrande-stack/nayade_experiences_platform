@echo off
rem Laboratorio local de Admin 2.0: arranca el servidor con datos ficticios y abre el navegador.
rem Uso: abrir-laboratorio.cmd [completa|web|minima]     (sin argumento: completa)
setlocal
cd /d "%~dp0\..\.."
set ESC=%1
if "%ESC%"=="" set ESC=completa
echo Arrancando el laboratorio (escenario: %ESC%). La primera vez tarda 1-2 minutos en preparar el cliente.
echo Deja esta ventana abierta; para parar, cierrala o pulsa Ctrl+C.
node scripts\admin2-lab\serve.mjs --escenario=%ESC% --abrir
pause
