/**
 * MediTurno Clinic Service Backend
 * Handles room operations, active queue management, call-next logic, and analytics.
 * 
 * SOLID Principles: Single Responsibility Principle (SRP)
 * - Encapsulates all clinical admin workflows (calling patients, completing consults, metrics).
 */

const express = require('express');
const { Pool } = require('pg');
const { createClient } = require('redis');
const amqp = require('amqplib');
const cors = require('cors');
const path = require('path');
const winston = require('winston');

const app = express();
const PORT = process.env.PORT || 3002;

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

// Redis client initialization (Required for Caching and Queue Status tracking)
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
    process.exit(1);
  }
}

// ----------------------------------------------------
// DATABASE ACCESS LAYER (Repository Pattern - SOLID SRP)
// ----------------------------------------------------

class RoomRepository {
  static async getRooms() {
    const query = `
      SELECT r.id, r.name, d.name as doctor_name, s.name as specialty_name 
      FROM rooms r
      JOIN doctors d ON r.doctor_id = d.id
      JOIN specialties s ON d.specialty_id = s.id
      ORDER BY r.name ASC
    `;
    const res = await dbPool.query(query);
    return res.rows;
  }
}

class TurnManager {
  static async getRoomQueue(roomId) {
    const redisQueueKey = `room:${roomId}:queue`;
    
    // ZRANGE key 0 -1 (returns sorted members by score/priority)
    const turnIds = await redisClient.zRange(redisQueueKey, 0, -1);
    
    if (turnIds.length === 0) {
      return [];
    }

    // Retrieve details from PostgreSQL keeping the order of the Redis list
    const placeholders = turnIds.map((_, i) => `$${i + 1}`).join(',');
    const query = `
      SELECT t.id, t.turn_number, t.status, t.priority, p.name as patient_name, p.phone
      FROM turns t
      JOIN patients p ON t.patient_id = p.id
      WHERE t.id IN (${placeholders})
    `;
    
    const res = await dbPool.query(query, turnIds);
    
    // Sort PostgreSQL rows based on the order from Redis
    const turnMap = {};
    res.rows.forEach(row => { turnMap[row.id] = row; });
    
    return turnIds.map(id => turnMap[id]).filter(Boolean);
  }

  static async callNextPatient(roomId) {
    const redisQueueKey = `room:${roomId}:queue`;

    // 1. Pop the first item from the Redis Sorted Set (ZPOPMIN returns the member with the lowest score)
    const popResult = await redisClient.zPopMin(redisQueueKey);
    if (!popResult) {
      return null; // Queue is empty
    }

    const turnId = parseInt(popResult.value);

    // 2. Update status in PostgreSQL to 'called'
    const updateQuery = `
      UPDATE turns 
      SET status = 'called', called_at = CURRENT_TIMESTAMP 
      WHERE id = $1 RETURNING *
    `;
    const dbRes = await dbPool.query(updateQuery, [turnId]);
    const updatedTurn = dbRes.rows[0];

    // 3. Mark any other 'called' turn in this room as 'completed' (auto-complete previous patient)
    await dbPool.query(
      `UPDATE turns SET status = 'completed', completed_at = CURRENT_TIMESTAMP 
       WHERE room_id = $1 AND id != $2 AND status = 'called'`,
      [roomId, turnId]
    );

    return updatedTurn;
  }

  static async completeTurn(turnId) {
    const query = `
      UPDATE turns 
      SET status = 'completed', completed_at = CURRENT_TIMESTAMP 
      WHERE id = $1 RETURNING *
    `;
    const res = await dbPool.query(query, [turnId]);
    return res.rows[0];
  }
}

// ----------------------------------------------------
// API ROUTES
// ----------------------------------------------------

// 1. Get all consultation rooms
app.get('/rooms', async (req, res) => {
  try {
    const list = await RoomRepository.getRooms();
    res.status(200).json(list);
  } catch (err) {
    logger.error('Error fetching rooms:', err);
    res.status(500).json({ error: 'Error fetching rooms list' });
  }
});

// 2. Get active queue for a specific room (Reads from Redis + SQL)
app.get('/rooms/:id/queue', async (req, res) => {
  try {
    const roomId = parseInt(req.params.id);
    const queue = await TurnManager.getRoomQueue(roomId);

    // Also fetch the currently 'called' patient if there is one (from Postgres)
    const calledQuery = `
      SELECT t.id, t.turn_number, t.status, p.name as patient_name
      FROM turns t
      JOIN patients p ON t.patient_id = p.id
      WHERE t.room_id = $1 AND t.status = 'called'
      LIMIT 1
    `;
    const calledRes = await dbPool.query(calledQuery, [roomId]);
    const currentCalled = calledRes.rows.length > 0 ? calledRes.rows[0] : null;

    res.status(200).json({
      currentCalled: currentCalled,
      queue: queue
    });
  } catch (err) {
    logger.error('Error fetching room queue:', err);
    res.status(500).json({ error: 'Error fetching room queue' });
  }
});

// 3. Call the next patient (Trigger state transition + RabbitMQ message broker event)
app.post('/rooms/:id/call-next', async (req, res) => {
  try {
    const roomId = parseInt(req.params.id);
    const turn = await TurnManager.callNextPatient(roomId);

    if (!turn) {
      return res.status(200).json({ message: 'No patients waiting in queue', turn: null });
    }

    // Publish event to RabbitMQ for notification Lambda
    const eventPayload = {
      eventType: 'turn.called',
      turnId: turn.id,
      roomId: roomId,
      turnNumber: turn.turn_number,
      calledAt: turn.called_at
    };

    if (amqpChannel) {
      amqpChannel.sendToQueue(QUEUE_NAME, Buffer.from(JSON.stringify(eventPayload)), { persistent: true });
      logger.info(`Published 'turn.called' event for Turn: ${turn.turn_number}`);
    }

    res.status(200).json({ message: 'Patient called', turn: turn });
  } catch (err) {
    logger.error('Error calling next patient:', err);
    res.status(500).json({ error: 'Error calling next patient' });
  }
});

// 4. Complete a patient consultation
app.post('/turns/:id/complete', async (req, res) => {
  try {
    const turnId = parseInt(req.params.id);
    const turn = await TurnManager.completeTurn(turnId);
    
    if (!turn) {
      return res.status(404).json({ error: 'Turn not found' });
    }

    logger.info(`Turn ${turn.turn_number} marked as completed.`);
    res.status(200).json({ message: 'Turn completed', turn: turn });
  } catch (err) {
    logger.error('Error completing turn:', err);
    res.status(500).json({ error: 'Error completing turn' });
  }
});

// 5. Analytics Endpoint (Demand and Resource Planning Analysis)
app.get('/analytics', async (req, res) => {
  try {
    // Total turns today by status
    const summaryQuery = `
      SELECT status, COUNT(*) as count 
      FROM turns 
      WHERE created_at::date = CURRENT_DATE
      GROUP BY status
    `;
    const summaryRes = await dbPool.query(summaryQuery);
    
    // Average wait time (difference between called_at and created_at in minutes)
    const waitTimeQuery = `
      SELECT EXTRACT(EPOCH FROM (called_at - created_at))/60 as wait_minutes
      FROM turns
      WHERE called_at IS NOT NULL AND status IN ('called', 'completed')
        AND created_at::date = CURRENT_DATE
    `;
    const waitTimeRes = await dbPool.query(waitTimeQuery);
    const waitTimes = waitTimeRes.rows.map(r => r.wait_minutes);
    const avgWaitMinutes = waitTimes.length > 0 
      ? Math.round(waitTimes.reduce((a, b) => a + b, 0) / waitTimes.length) 
      : 0;

    // Load by specialty today
    const specialtyLoadQuery = `
      SELECT s.name as specialty, COUNT(t.id) as count
      FROM turns t
      JOIN rooms r ON t.room_id = r.id
      JOIN doctors d ON r.doctor_id = d.id
      JOIN specialties s ON d.specialty_id = s.id
      WHERE t.created_at::date = CURRENT_DATE
      GROUP BY s.name
    `;
    const specRes = await dbPool.query(specialtyLoadQuery);

    res.status(200).json({
      summary: summaryRes.rows,
      averageWaitTimeMinutes: avgWaitMinutes,
      specialtyDistribution: specRes.rows
    });
  } catch (err) {
    logger.error('Error compiling analytics:', err);
    res.status(500).json({ error: 'Error compiling clinical analytics' });
  }
});

// Start service
initConnections().then(() => {
  app.listen(PORT, () => {
    logger.info(`Clinic dashboard service running on port ${PORT}`);
  });
});
