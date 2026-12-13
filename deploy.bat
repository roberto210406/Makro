@echo off
chcp 65001 >nul
cd /d "%~dp0"
set GIT="C:\Program Files\Git\cmd\git.exe"

echo === Makro App -> GitHub & Netlify Deploy ===
%GIT% add -A
%GIT% commit -m "Update Makro App (%date% %time:~0,5%)"
%GIT% push -u origin main --force

echo.
echo Fertig! Netlify aktualisiert deine App in ca. 10 Sekunden automatisch.
pause
