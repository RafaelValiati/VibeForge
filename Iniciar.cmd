@echo off
setlocal
cd /d "%~dp0"
title VibeForge

where node >nul 2>nul
if errorlevel 1 (
  echo O Node.js nao foi encontrado. Instale a versao 22 ou mais nova em https://nodejs.org e tente de novo.
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 22 (
  echo Seu Node.js e muito antigo. Instale a versao 22 ou mais nova em https://nodejs.org.
  pause
  exit /b 1
)

echo Instalando dependencias...
call npx --yes pnpm@10.28.0 install
if errorlevel 1 (
  echo Falha ao instalar as dependencias.
  pause
  exit /b 1
)

echo Abrindo o VibeForge no navegador em alguns segundos...
start "" /b cmd /c "timeout /t 10 /nobreak >nul & start http://127.0.0.1:4317"

call npx --yes pnpm@10.28.0 start
pause
