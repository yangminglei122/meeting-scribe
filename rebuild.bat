@echo off
REM 豆包语音转写插件编译脚本
REM 重新编译以应用修复

echo.
echo ================================================
echo     豆包语音转写服务 - 重新编译
echo ================================================
echo.

cd /d "%~dp0"

REM 检查 node_modules 是否存在
if not exist "node_modules" (
    echo 正在安装依赖...
    call npm install
    echo.
)

REM 编译项目
echo 正在编译项目...
call npm run esbuild

echo.
echo ================================================
if %ERRORLEVEL% equ 0 (
    echo ✅ 编译成功！
    echo.
    echo 下一步：
    echo 1. 重启 Obsidian
    echo 2. 在会议转写插件设置中配置豆包 API
    echo 3. 启动代理服务：
    echo    node volcengine-proxy.js --port=3000 --appid=YOUR_APPID --token=YOUR_TOKEN
    echo 4. 开始转写会议
) else (
    echo ❌ 编译失败，请检查错误信息
)

echo ================================================
echo.
pause
