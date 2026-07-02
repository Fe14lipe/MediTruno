/**
 * MediTurno - Interactive Console Application (CLI Client)
 * 
 * Allows students and professors to interact with the entire microservices 
 * ecosystem directly from the terminal, bypassing the web browser.
 * 
 * Run it locally using: node console_app.js
 */

const http = require('http');
const readline = require('readline');

const GATEWAY_URL = 'http://localhost:8000';

// Configure readline interface for interactive input
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

// Helper for colored console outputs (ANSI codes)
const colors = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  green: '\x1b[32m',
  cyan: '\x1b[36m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m'
};

// Generic HTTP GET request helper
function get(path) {
  return new Promise((resolve, reject) => {
    http.get(`${GATEWAY_URL}${path}`, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(JSON.parse(body));
        } else {
          reject(new Error(`GET failed (${res.statusCode}): ${body}`));
        }
      });
    }).on('error', err => reject(err));
  });
}

// Generic HTTP POST request helper
function post(path, data) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(data);
    const req = http.request(`${GATEWAY_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(JSON.parse(body));
        } else {
          reject(new Error(`POST failed (${res.statusCode}): ${body}`));
        }
      });
    });
    req.on('error', err => reject(err));
    req.write(payload);
    req.end();
  });
}

// Prompter helper using Promises
function ask(questionText) {
  return new Promise((resolve) => {
    rl.question(colors.bold + questionText + colors.reset, (answer) => {
      resolve(answer.trim());
    });
  });
}

// MAIN MENU
async function mainMenu() {
  console.clear();
  console.log(`${colors.cyan}==================================================`);
  console.log(`          MEDITURNO - CONSOLE CLIENT           `);
  console.log(`==================================================${colors.reset}`);
  console.log('1. [Modo Paciente] Solicitar Turno y Monitorear');
  console.log('2. [Modo Médico]   Llamar Pacientes y Ver Consultorio');
  console.log('3. [Estadísticas]  Ver Reporte de Carga del Día');
  console.log('4. Salir\n');

  const option = await ask('Seleccione una opción (1-4): ');

  switch (option) {
    case '1':
      await patientMode();
      break;
    case '2':
      await doctorMode();
      break;
    case '3':
      await showAnalytics();
      break;
    case '4':
      console.log(`\n${colors.green}¡Gracias por usar MediTurno! Saliendo...${colors.reset}`);
      rl.close();
      process.exit(0);
    default:
      await ask('\nOpción inválida. Presione Enter para reintentar...');
      mainMenu();
  }
}

// ==================================================
// 1. PATIENT DOMAIN WORKFLOWS
// ==================================================
async function patientMode() {
  console.clear();
  console.log(`${colors.bold}=== MODO PACIENTE: REGISTRO Y SOLICITUD DE TURNO ===${colors.reset}\n`);

  try {
    const name = await ask('Ingrese su nombre completo: ');
    const email = await ask('Ingrese su correo electrónico: ');
    const phone = await ask('Ingrese su número de celular: ');

    if (!name || !email || !phone) {
      await ask(`\n${colors.red}Todos los campos son obligatorios. Presione Enter para regresar...${colors.reset}`);
      return mainMenu();
    }

    console.log(`\nConectando al API Gateway...`);
    const patient = await post('/api/patient/patients/register', { name, email, phone });
    console.log(`${colors.green}✔ Ingreso exitoso. Paciente registrado con ID: ${patient.id}${colors.reset}\n`);

    // Fetch specialties
    const specialties = await get('/api/patient/specialties');
    console.log(`${colors.cyan}Especialidades Disponibles:${colors.reset}`);
    specialties.forEach(spec => {
      console.log(`  [ID: ${spec.id}] - ${spec.name}: ${spec.description}`);
    });

    const specId = await ask('\nIngrese el ID de la especialidad deseada: ');
    
    // Fetch doctors/rooms
    const doctors = await get(`/api/patient/specialties/${specId}/doctors`);
    if (doctors.length === 0) {
      await ask(`\n${colors.red}No hay médicos disponibles para esta especialidad. Presione Enter...${colors.reset}`);
      return mainMenu();
    }

    console.log(`\nMédicos y Consultorios Disponibles:`);
    doctors.forEach(doc => {
      console.log(`  [ID Consultorio: ${doc.room_id}] - ${doc.name} (${doc.room_name})`);
    });

    const roomId = await ask('\nIngrese el ID del consultorio del médico: ');
    const priorityOpt = await ask('¿Es atención Preferencial (Tercera edad/Embarazo)? (s/n): ');
    const priority = (priorityOpt.toLowerCase() === 's') ? 'priority' : 'normal';

    // Request Turn
    console.log('\nGenerando turno y registrando en la cola de Redis...');
    const turn = await post('/api/patient/turns/request', {
      patientId: patient.id,
      roomId: parseInt(roomId),
      priority: priority
    });

    console.log(`\n${colors.green}🎉 ¡Turno generado exitosamente!`);
    console.log(`Código de Turno: ${colors.bold}${turn.turn_number}${colors.reset}`);

    // Monitor turn loop
    await monitorTurn(patient.id);

  } catch (err) {
    await ask(`\n${colors.red}Error: ${err.message}. Presione Enter para regresar...${colors.reset}`);
    mainMenu();
  }
}

async function monitorTurn(patientId) {
  while (true) {
    console.clear();
    console.log(`${colors.magenta}=== MONITOREO DE TURNO EN TIEMPO REAL ===${colors.reset}\n`);
    
    const status = await get(`/api/patient/turns/active/${patientId}`);
    
    if (!status.active) {
      console.log(`${colors.green}✔ Tu turno ha sido completado o cancelado. Volviendo al menú principal...${colors.reset}`);
      await ask('\nPresione Enter para continuar...');
      return mainMenu();
    }

    console.log(`Tu código: ${colors.bold}${colors.cyan}${status.turnNumber}${colors.reset}`);
    console.log(`Médico:    ${colors.bold}${status.doctorName}${colors.reset}`);
    console.log(`Consultorio: ${colors.bold}${status.roomName}${colors.reset}`);
    console.log(`Estado:    ${status.status === 'called' ? colors.red + '¡LLAMADO! ACÉRQUESE DE INMEDIATO' : colors.yellow + 'EN ESPERA'}${colors.reset}`);
    console.log(`--------------------------------------------------`);
    console.log(`Pacientes por delante en la fila: ${colors.bold}${status.patientsAhead}${colors.reset}`);
    console.log(`Espera aproximada restante:      ${colors.bold}${status.estimatedWaitMinutes} minutos${colors.reset}`);
    console.log(`--------------------------------------------------`);
    
    console.log('\nOpciones:');
    console.log('  [R] - Actualizar estado');
    console.log('  [C] - Cancelar mi turno');
    console.log('  [M] - Volver al menú principal');
    
    const choice = await ask('\nSeleccione una opción: ');
    
    if (choice.toLowerCase() === 'm') {
      return mainMenu();
    }
    
    if (choice.toLowerCase() === 'c') {
      const confirmCancel = await ask('¿Seguro que desea cancelar su turno? (s/n): ');
      if (confirmCancel.toLowerCase() === 's') {
        await post(`/api/patient/turns/${status.turnId}/cancel`, {});
        console.log(`\n${colors.green}✔ Turno cancelado correctamente.${colors.reset}`);
        await ask('\nPresione Enter...');
        return mainMenu();
      }
    }
    
    // Default is refresh (R), loops again
  }
}

// ==================================================
// 2. CLINIC / DOCTOR DOMAIN WORKFLOWS
// ==================================================
async function doctorMode() {
  console.clear();
  console.log(`${colors.bold}=== MODO PANEL MÉDICO Y CONSULTORIO ===${colors.reset}\n`);

  try {
    const rooms = await get('/api/clinic/rooms');
    console.log(`${colors.cyan}Consultorios Disponibles:${colors.reset}`);
    rooms.forEach(room => {
      console.log(`  [ID: ${room.id}] - ${room.name} (${room.doctor_name} - ${room.specialty_name})`);
    });

    const roomId = await ask('\nIngrese el ID del consultorio a gestionar: ');
    const selectedRoom = rooms.find(r => r.id === parseInt(roomId));
    
    if (!selectedRoom) {
      await ask(`\n${colors.red}Consultorio no válido. Presione Enter...${colors.reset}`);
      return mainMenu();
    }

    await doctorWorkplace(selectedRoom);

  } catch (err) {
    await ask(`\n${colors.red}Error: ${err.message}. Presione Enter para regresar...${colors.reset}`);
    mainMenu();
  }
}

async function doctorWorkplace(room) {
  while (true) {
    console.clear();
    console.log(`${colors.green}=== CONSULTORIO GESTIONADO: ${room.name} ===${colors.reset}`);
    console.log(`Médico: ${room.doctor_name} | Especialidad: ${room.specialty_name}\n`);

    const data = await get(`/api/clinic/rooms/${room.id}/queue`);

    console.log(`--------------------------------------------------`);
    console.log(`LLAMADA ACTIVA: ${data.currentCalled ? colors.red + colors.bold + data.currentCalled.turn_number + ' - ' + data.currentCalled.patient_name : colors.yellow + 'NINGUNO'}${colors.reset}`);
    console.log(`--------------------------------------------------`);
    
    console.log(`\nPacientes esperando en fila (Redis Cache):`);
    if (data.queue.length === 0) {
      console.log('  (No hay pacientes esperando)');
    } else {
      data.queue.forEach((turn, idx) => {
        const priorityLabel = turn.priority === 'priority' ? colors.yellow + '[PREFERENCIAL]' + colors.reset : '[GENERAL]';
        console.log(`  ${idx + 1}. Turno: ${colors.bold}${turn.turn_number}${colors.reset} - ${turn.patient_name} ${priorityLabel}`);
      });
    }
    console.log(`--------------------------------------------------`);

    console.log('\nAcciones:');
    console.log('  [L] - Llamar al siguiente paciente (ZPOPMIN de Redis)');
    console.log('  [F] - Finalizar consulta del paciente llamado');
    console.log('  [R] - Refrescar cola');
    console.log('  [V] - Volver al menú principal');

    const action = await ask('\nSeleccione una acción: ');

    if (action.toLowerCase() === 'v') {
      return mainMenu();
    }
    
    if (action.toLowerCase() === 'l') {
      console.log('\nLlamando...');
      const res = await post(`/api/clinic/rooms/${room.id}/call-next`, {});
      if (res.turn) {
        console.log(`\n${colors.green}✔ Paciente llamado: Turno ${res.turn.turn_number}${colors.reset}`);
      } else {
        console.log(`\n${colors.yellow}No hay pacientes esperando en la cola.${colors.reset}`);
      }
      await ask('\nPresione Enter...');
    }

    if (action.toLowerCase() === 'f') {
      if (!data.currentCalled) {
        console.log(`\n${colors.red}No hay ninguna llamada activa que finalizar.${colors.reset}`);
        await ask('\nPresione Enter...');
      } else {
        await post(`/api/clinic/turns/${data.currentCalled.id}/complete`, {});
        console.log(`\n${colors.green}✔ Consulta de ${data.currentCalled.patient_name} completada. Guardado en Postgres.${colors.reset}`);
        await ask('\nPresione Enter...');
      }
    }

    // Loop continues for refresh (R) or loop updates
  }
}

// ==================================================
// 3. ANALYTICS WORKFLOW
// ==================================================
async function showAnalytics() {
  console.clear();
  console.log(`${colors.cyan}=== REPORTES Y ANALÍTICA DE DEMANDA DEL DÍA ===${colors.reset}\n`);

  try {
    const data = await get('/api/clinic/analytics');
    
    console.log(`Métricas de Atención:`);
    let waiting = 0;
    let completed = 0;
    
    data.summary.forEach(item => {
      if (item.status === 'waiting') waiting = item.count;
      if (item.status === 'completed') completed = item.count;
    });

    console.log(`  - Pacientes esperando actualmente: ${colors.bold}${colors.yellow}${waiting}${colors.reset}`);
    console.log(`  - Pacientes atendidos exitosamente: ${colors.bold}${colors.green}${completed}${colors.reset}`);
    console.log(`  - Tiempo promedio de espera:        ${colors.bold}${colors.cyan}${data.averageWaitTimeMinutes} minutos${colors.reset}\n`);

    console.log(`Distribución de Demanda por Especialidad (Planificación de Recursos):`);
    if (data.specialtyDistribution.length === 0) {
      console.log('  (No hay datos de turnos registrados hoy)');
    } else {
      data.specialtyDistribution.forEach(item => {
        const barLength = parseInt(item.count);
        const bar = '█'.repeat(barLength);
        console.log(`  - ${item.specialty.padEnd(20)}: ${colors.green}${bar}${colors.reset} (${item.count} turnos)`);
      });
    }

    await ask('\nPresione Enter para volver al menú principal...');
    mainMenu();

  } catch (err) {
    await ask(`\n${colors.red}Error cargando estadísticas: ${err.message}. Presione Enter para regresar...${colors.reset}`);
    mainMenu();
  }
}

// Start CLI client execution
mainMenu();
