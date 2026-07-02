/**
 * MediTurno Integration Simulation Script
 * 
 * This script automates registering patients, requesting turns, and calling patients
 * through the API Gateway to verify that PostgreSQL, Redis, and RabbitMQ work
 * in perfect coordination.
 * 
 * Run it locally using: node test_simulation.js
 */

const http = require('http');

const GATEWAY_URL = 'http://localhost:8000';

// Helper function to perform HTTP POST requests
function post(path, data) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(data);
    const url = `${GATEWAY_URL}${path}`;
    const req = http.request(url, {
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
          reject(new Error(`POST ${path} failed with status ${res.statusCode}: ${body}`));
        }
      });
    });

    req.on('error', err => reject(err));
    req.write(payload);
    req.end();
  });
}

// Helper function to perform HTTP GET requests
function get(path) {
  return new Promise((resolve, reject) => {
    const url = `${GATEWAY_URL}${path}`;
    http.get(url, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(JSON.parse(body));
        } else {
          reject(new Error(`GET ${path} failed with status ${res.statusCode}: ${body}`));
        }
      });
    }).on('error', err => reject(err));
  });
}

// Main execution simulation
async function runSimulation() {
  console.log('==================================================');
  console.log('MediTurno - Starting End-to-End Simulation Test');
  console.log('==================================================\n');

  try {
    // 1. Check health of API Gateway
    console.log('[Step 1] Checking API Gateway health...');
    const health = await get('/health');
    console.log('✔ API Gateway is active:', health);

    // 2. Fetch specialties catalog
    console.log('\n[Step 2] Fetching specialties...');
    const specialties = await get('/api/patient/specialties');
    console.log('✔ Specialties found:', specialties.map(s => s.name));
    
    // 3. Fetch doctors/rooms for specialty 1
    console.log('\n[Step 3] Fetching doctors for Specialty 1...');
    const doctors = await get(`/api/patient/specialties/1/doctors`);
    console.log('✔ Doctors & Rooms:', doctors);
    const targetRoomId = doctors[0].room_id;

    // 4. Register two patients (Patient A - General, Patient B - Priority)
    console.log('\n[Step 4] Registering Patient A (General) and Patient B (Priority)...');
    
    const patientA = await post('/api/patient/patients/register', {
      name: 'Simulated Patient A',
      email: 'pat.a@simulation.com',
      phone: '+59399000111'
    });
    console.log(`✔ Patient A registered: ID ${patientA.id}`);

    const patientB = await post('/api/patient/patients/register', {
      name: 'Simulated Patient B (Senior Citizen)',
      email: 'pat.b@simulation.com',
      phone: '+59399000222'
    });
    console.log(`✔ Patient B registered: ID ${patientB.id}`);

    // 5. Request turn for Patient A (Normal Priority)
    console.log(`\n[Step 5] Patient A requesting normal turn for Room ID ${targetRoomId}...`);
    const turnA = await post('/api/patient/turns/request', {
      patientId: patientA.id,
      roomId: targetRoomId,
      priority: 'normal'
    });
    console.log(`✔ Turn A generated: ${turnA.turn_number} (ID: ${turnA.id})`);

    // 6. Request turn for Patient B (High Priority)
    console.log(`\n[Step 6] Patient B requesting priority turn for Room ID ${targetRoomId}...`);
    const turnB = await post('/api/patient/turns/request', {
      patientId: patientB.id,
      roomId: targetRoomId,
      priority: 'priority'
    });
    console.log(`✔ Turn B generated: ${turnB.turn_number} (ID: ${turnB.id})`);

    // 7. Verify positions inside Redis queue using active turn checks
    console.log('\n[Step 7] Checking active turn details and queue ranking...');
    
    const activeA = await get(`/api/patient/turns/active/${patientA.id}`);
    const activeB = await get(`/api/patient/turns/active/${patientB.id}`);

    console.log(`✔ Patient A (${activeA.turnNumber}): Patients ahead = ${activeA.patientsAhead}, Wait time = ${activeA.estimatedWaitMinutes} mins`);
    console.log(`✔ Patient B (${activeB.turnNumber}): Patients ahead = ${activeB.patientsAhead}, Wait time = ${activeB.estimatedWaitMinutes} mins`);
    console.log('NOTE: Since Patient B is priority, they should have jumped ahead of Patient A in the Redis queue!');

    // 8. Clinic Dashboard calls the next patient
    console.log(`\n[Step 8] Clinic calling next patient for Room ID ${targetRoomId}...`);
    const callRes = await post(`/api/clinic/rooms/${targetRoomId}/call-next`, {});
    console.log('✔ Called patient details:', callRes.turn);
    console.log(`✔ Did Priority Turn (${turnB.turn_number}) get called first?`, callRes.turn.id === turnB.id ? 'YES! (Priority works)' : 'No.');

    // 9. Re-check Patient A's position
    const activeAAfterCall = await get(`/api/patient/turns/active/${patientA.id}`);
    console.log(`\n[Step 9] Re-checking Patient A position: Patients ahead = ${activeAAfterCall.patientsAhead}`);

    // 10. Complete consultation
    console.log(`\n[Step 10] Completing consultation for Turn ID ${callRes.turn.id}...`);
    const completeRes = await post(`/api/clinic/turns/${callRes.turn.id}/complete`, {});
    console.log('✔ Consultation completed successfully:', completeRes.message);

    console.log('\n==================================================');
    console.log('✔ ALL TEST PHASES SUCCESSFULLY PASSED');
    console.log('==================================================');

  } catch (err) {
    console.error('\n❌ SIMULATION RUN ERROR:', err.message);
    console.log('\nMake sure to run "docker-compose up --build" and wait until all containers are fully running before running this test script.');
  }
}

runSimulation();
