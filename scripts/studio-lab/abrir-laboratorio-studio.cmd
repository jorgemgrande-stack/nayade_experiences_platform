@echo off
rem Laboratorio local de Elephant Studio: arranca el servidor con datos ficticios y abre el editor.
rem Uso: abrir-laboratorio-studio.cmd [software|servicios|corporativa|vacia|aislamiento]     (sin argumento: software)
setlocal
cd /d "%~dp0\..\.."
set ESC=%1
if "%ESC%"=="" set ESC=software
echo Arrancando el laboratorio de Studio (escenario: %ESC%). La primera vez tarda 1-2 minutos en preparar el cliente.
echo Deja esta ventana abierta; para parar, cierrala o pulsa Ctrl+C.
node scripts\studio-lab\serve.mjs --escenario=%ESC% --abrir
pause
