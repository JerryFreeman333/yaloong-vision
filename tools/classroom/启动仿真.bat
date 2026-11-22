@echo off
setlocal EnableExtensions DisableDelayedExpansion
"%SystemRoot%\System32\chcp.com" 65001 >nul
title 亚龙虚拟仿真课堂
if not exist "%~dp0launcher\python\python.exe" goto missing
if not exist "%~dp0launcher\serve.py" goto missing
"%~dp0launcher\python\python.exe" -I -B -X utf8 "%~dp0launcher\serve.py"
if "%errorlevel%"=="0" exit /b 0
echo.
echo 请记录上方错误信息。如系统拦截程序，请联系机房 IT。
pause
exit /b 1
:missing
echo [CL00] 缺少随包启动文件。请先将学校提供的 ZIP 完整解压至本地磁盘，再双击启动。
pause
exit /b 1
