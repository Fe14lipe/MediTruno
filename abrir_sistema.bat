@echo off
echo ==================================================
echo   MediTurno - Abriendo portales en el navegador
echo ==================================================
echo.
echo [1/3] Abriendo Portal del Paciente...
start http://localhost:3001
echo.
echo [2/3] Abriendo Dashboard Medico...
start http://localhost:3002
echo.
echo [3/3] Abriendo Consola de RabbitMQ...
start http://localhost:15672
echo.
echo ¡Listo! Puedes interactuar con el sistema en tu navegador.
pause
