@echo off
echo ==================================================
echo   MediTurno - Abriendo portales en el navegador
echo ==================================================
echo.
echo [1/2] Abriendo Portal del Paciente...
start http://localhost:3001
echo.
echo [2/2] Abriendo Dashboard Medico...
start http://localhost:3002
echo.
echo ¡Listo! Puedes interactuar con el sistema en tu navegador.
pause
