/**
 * MediTurno Patient Service Backend
 * Handles patient registration, specialties catalog, turn request, and active queue checking.
 * 
 * SOLID Principles: Single Responsibility Principle (SRP)
 * - Encapsulates all Patient-related workflows (request turn, check status, specialties catalog).
 */

const express = require('express');
const { Pool } = require('pg');
const { createClient } = require('redis');
const amqp = require('amqplib');
const cors = require('cors');
const path = require('path');
const winston = require('winston');

const app = express();
const PORT = process.env.PORT || 3001;

// Logging configuration
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [new winston.transports.Console()]
});

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// PostgreSQL Database Connection Pool
const dbPool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || 'mediturno',
  user: process.env.DB_USER || 'admin',
  password: process.env.DB_PASS || 'adminpass'
});

// Redis client initialization (Required for Caching, Queue status and priority routing)
const redisClient = createClient({
  url: `redis://${process.env.REDIS_HOST || 'localhost'}:${process.env.REDIS_PORT || 6379}`
});

redisClient.on('error', err => logger.error('Redis Client Error', err));

// RabbitMQ variables
let amqpChannel = null;
const QUEUE_NAME = 'turn_events';

// Initialize external resources
async function initConnections() {
  try {
    // 1. Connect Redis
    await redisClient.connect();
    logger.info('Connected to Redis Cache successfully.');

    // 2. Connect RabbitMQ
    const amqpConnection = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://localhost:5672');
    amqpChannel = await amqpConnection.createChannel();
    await amqpChannel.assertQueue(QUEUE_NAME, { durable: true });
    logger.info('Connected to RabbitMQ Message Broker successfully.');
  } catch (err) {
    logger.error('Failed to initialize connection dependencies:', err);
    // Exit container to let docker-compose restart policy handle retry
    process.exit(1);
  }
}

// ----------------------------------------------------
// DATABASE ACCESS LAYER (Repository Pattern / SOLID - SRP)
// ----------------------------------------------------

class PatientRepository {
  static async findOrCreatePatient(name, email, phone) {
    // Retrieve or insert patient
    const selectQuery = 'SELECT * FROM patients WHERE email = $1';
    const selectResult = await dbPool.query(selectQuery, [email]);
    
    if (selectResult.rows.length > 0) {
      const existingPatient = selectResult.rows[0];
      // Compare names (case-insensitive and trimming whitespace)
      if (existingPatient.name.trim().toLowerCase() !== name.trim().toLowerCase()) {
        throw new Error('EmailRegisteredWithDifferentName');
      }
      return existingPatient;
    }
    
    const insertQuery = 'INSERT INTO patients (name, email, phone) VALUES ($1, $2, $3) RETURNING *';
    const insertResult = await dbPool.query(insertQuery, [name, email, phone]);
    return insertResult.rows[0];
  }

  static async getSpecialties() {
    const res = await dbPool.query('SELECT * FROM specialties ORDER BY name ASC');
    return res.rows;
  }

  static async getDoctorsBySpecialty(specialtyId) {
    const res = await dbPool.query(
      `SELECT d.id, d.name, r.id as room_id, r.name as room_name 
       FROM doctors d 
       LEFT JOIN rooms r ON r.doctor_id = d.id 
       WHERE d.specialty_id = $1`,
      [specialtyId]
    );
    return res.rows;
  }
}

class TurnRepository {
  static async createTurn(patientId, roomId, priority) {
    const client = await dbPool.connect();
    try {
      await client.query('BEGIN');

      // Generate sequence number based on room specialty
      const specialtyQuery = `
        SELECT s.name as specialty_name 
        FROM rooms r
        JOIN doctors d ON r.doctor_id = d.id
        JOIN specialties s ON d.specialty_id = s.id
        WHERE r.id = $1
      `;
      const specRes = await client.query(specialtyQuery, [roomId]);
      if (specRes.rows.length === 0) {
        throw new Error('Room / specialty not found');
      }

      // Generate code initials, e.g. "Medicina General" -> "MG"
      const specName = specRes.rows[0].specialty_name;
      const initials = specName.split(' ').map(w => w[0]).join('').toUpperCase();

      // Count existing turns for this room today to get sequence
      const countQuery = `
        SELECT COUNT(*) as count FROM turns 
        WHERE room_id = $1 AND created_at::date = CURRENT_DATE
      `;
      const countRes = await client.query(countQuery, [roomId]);
      const nextNum = parseInt(countRes.rows[0].count) + 1;
      const turnNumber = `${initials}-${String(nextNum).padStart(3, '0')}`;

      // Insert active turn into DB
      const insertQuery = `
        INSERT INTO turns (turn_number, patient_id, room_id, status, priority)
        VALUES ($1, $2, $3, 'waiting', $4) RETURNING *
      `;
      const result = await client.query(insertQuery, [turnNumber, patientId, roomId, priority]);
      const newTurn = result.rows[0];

      await client.query('COMMIT');
      return newTurn;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  static async cancelTurn(turnId) {
    const updateQuery = `
      UPDATE turns SET status = 'cancelled' 
      WHERE id = $1 AND status = 'waiting' RETURNING *
    `;
    const res = await dbPool.query(updateQuery, [turnId]);
    return res.rows[0];
  }
}

// ----------------------------------------------------
// API ROUTES
// ----------------------------------------------------

// 1. Patient Registration / Login
app.post('/patients/register', async (req, res) => {
  try {
    const { name, email, phone } = req.body;
    if (!name || !email || !phone) {
      return res.status(400).json({ error: 'Missing registration parameters' });
    }
    const patient = await PatientRepository.findOrCreatePatient(name, email, phone);
    res.status(200).json(patient);
  } catch (err) {
    if (err.message === 'EmailRegisteredWithDifferentName') {
      return res.status(400).json({ error: 'El correo electrónico ingresado ya está registrado con otro nombre.' });
    }
    logger.error('Error registering patient:', err);
    res.status(500).json({ error: 'Error processing patient registration' });
  }
});

// 2. Get Specialties Catalog
app.get('/specialties', async (req, res) => {
  try {
    const list = await PatientRepository.getSpecialties();
    res.status(200).json(list);
  } catch (err) {
    logger.error('Error fetching specialties:', err);
    res.status(500).json({ error: 'Error fetching specialties catalog' });
  }
});

// 3. Get Doctors by Specialty
app.get('/specialties/:id/doctors', async (req, res) => {
  try {
    const list = await PatientRepository.getDoctorsBySpecialty(req.params.id);
    res.status(200).json(list);
  } catch (err) {
    logger.error('Error fetching doctors:', err);
    res.status(500).json({ error: 'Error fetching doctors' });
  }
});

// 4. Request a Turn (Transaction + Redis Priority Queue)
app.post('/turns/request', async (req, res) => {
  try {
    const { patientId, roomId, priority } = req.body; // priority = 'normal' or 'priority'
    if (!patientId || !roomId) {
      return res.status(400).json({ error: 'Missing turn request parameters' });
    }

    const isPriority = priority === 'priority';
    
    // Save in Relational Database
    const turn = await TurnRepository.createTurn(patientId, roomId, priority);

    // Calculate priority score for Redis Sorted Set
    // Score = Timestamp. If priority, subtract 7200 seconds (2 hours) to jump to the front of the queue
    const timestamp = Math.floor(Date.now() / 1000);
    const score = isPriority ? (timestamp - 7200) : timestamp;

    const redisQueueKey = `room:${roomId}:queue`;
    // ZADD key score member
    await redisClient.zAdd(redisQueueKey, {
      score: score,
      value: String(turn.id)
    });

    logger.info(`Turn ${turn.turn_number} queued in Redis. Key: ${redisQueueKey}`);

    // Publish event to RabbitMQ for asynchronous notifications & wait-time estimates (Microservices Queue)
    const eventPayload = {
      eventType: 'turn.created',
      turnId: turn.id,
      patientId: patientId,
      roomId: roomId,
      turnNumber: turn.turn_number,
      priority: priority,
      createdAt: turn.created_at
    };

    if (amqpChannel) {
      amqpChannel.sendToQueue(QUEUE_NAME, Buffer.from(JSON.stringify(eventPayload)), { persistent: true });
      logger.info(`Published 'turn.created' event for Turn: ${turn.turn_number}`);
    }

    res.status(201).json(turn);
  } catch (err) {
    logger.error('Error requesting turn:', err);
    res.status(500).json({ error: 'Error processing turn request' });
  }
});

// 5. Get Active Turn and Waiting Statistics for a Patient
app.get('/turns/active/:patientId', async (req, res) => {
  try {
    const { patientId } = req.params;
    
    // Fetch active turn from SQL database
    const query = `
      SELECT t.id, t.turn_number, t.status, t.priority, t.room_id, r.name as room_name, d.name as doctor_name, s.name as specialty_name
      FROM turns t
      JOIN rooms r ON t.room_id = r.id
      JOIN doctors d ON r.doctor_id = d.id
      JOIN specialties s ON d.specialty_id = s.id
      WHERE t.patient_id = $1 AND t.status IN ('waiting', 'called')
      ORDER BY t.created_at DESC LIMIT 1
    `;
    const dbRes = await dbPool.query(query, [patientId]);
    if (dbRes.rows.length === 0) {
      return res.status(200).json({ active: false });
    }

    const turn = dbRes.rows[0];
    
    // Use Redis Sorted Set to find patient's position in the queue
    const redisQueueKey = `room:${turn.room_id}:queue`;
    
    // Find index (rank) of the member in the sorted set
    const rank = await redisClient.zRank(redisQueueKey, String(turn.id));

    // Patients ahead of current patient is equal to the rank (since it's 0-indexed)
    const patientsAhead = rank !== null ? rank : 0;

    // Fetch estimated waiting time from Redis (written by Lambda background intelligence worker)
    const estWaitKey = `room:${turn.room_id}:wait_time`;
    let estimatedWaitMinutes = await redisClient.get(estWaitKey);
    
    if (!estimatedWaitMinutes) {
      // Default fallback: 10 minutes per patient ahead
      estimatedWaitMinutes = (patientsAhead + 1) * 10;
    } else {
      // Multiply base room wait time by number of patients ahead plus current
      estimatedWaitMinutes = Math.round(parseFloat(estimatedWaitMinutes) * (patientsAhead + 1));
    }

    res.status(200).json({
      active: true,
      turnId: turn.id,
      turnNumber: turn.turn_number,
      status: turn.status,
      priority: turn.priority,
      roomId: turn.room_id,
      roomName: turn.room_name,
      doctorName: turn.doctor_name,
      specialtyName: turn.specialty_name,
      patientsAhead: patientsAhead,
      estimatedWaitMinutes: estimatedWaitMinutes
    });
  } catch (err) {
    logger.error('Error fetching active turn status:', err);
    res.status(500).json({ error: 'Error fetching active turn status' });
  }
});

// 6. Cancel Turn (Clean up DB and Redis)
app.post('/turns/:id/cancel', async (req, res) => {
  try {
    const turnId = req.params.id;
    const cancelledTurn = await TurnRepository.cancelTurn(turnId);

    if (!cancelledTurn) {
      return res.status(404).json({ error: 'Turn not found or already processed' });
    }

    // Remove from Redis Queue
    const redisQueueKey = `room:${cancelledTurn.room_id}:queue`;
    await redisClient.zRem(redisQueueKey, String(turnId));
    logger.info(`Removed Turn ID ${turnId} from Redis queue: ${redisQueueKey}`);

    // Publish cancellation event to RabbitMQ
    const eventPayload = {
      eventType: 'turn.cancelled',
      turnId: cancelledTurn.id,
      roomId: cancelledTurn.room_id,
      turnNumber: cancelledTurn.turn_number
    };

    if (amqpChannel) {
      amqpChannel.sendToQueue(QUEUE_NAME, Buffer.from(JSON.stringify(eventPayload)), { persistent: true });
    }

    res.status(200).json({ message: 'Turn cancelled successfully', turn: cancelledTurn });
  } catch (err) {
    logger.error('Error cancelling turn:', err);
    res.status(500).json({ error: 'Error processing turn cancellation' });
  }
});

// Initialize connections and start server
initConnections().then(() => {
  app.listen(PORT, () => {
    logger.info(`Patient service running on port ${PORT}`);
  });
});
