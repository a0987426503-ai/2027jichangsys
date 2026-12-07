@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not exist "node_modules\" (
  echo [preview] 正在安装项目依赖...
  call npm.cmd install
  if errorlevel 1 (
    echo [preview] 依赖安装失败，请检查 Node.js 与网络环境。
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [preview] 正在构建静态站点产物至 dist\...
  call npm.cmd run build
  if errorlevel 1 (
    echo [preview] 构建失败，请查看上方日志。
    pause
    exit /b 1
  )
)

echo [preview] 正在启动 2027机场实验室 本地预览服务（端口占用时将自动切换可用端口并自动打开浏览器）...
node scripts/local-preview.mjs --open
if errorlevel 1 pause
