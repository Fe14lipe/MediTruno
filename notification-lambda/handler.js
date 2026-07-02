/**
 * MediTurno Notification & Wait-Intel Lambda Function
 * 
 * SOLID Principles: Single Responsibility Principle (SRP)
 * - This function is responsible only for calculating wait times and logging/dispatching notifications.
 * Interface Segregation:
 * - Decoupled from transport mechanism (can be triggered by RabbitMQ, SQS, or REST).
 */

const { Pool } = require('pg');
const { createClient } = require('redis');
const winston = require('winston');

// Logger configuration
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [new winston.transports.Console()]
});

// Database Connection Pool
const dbPool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || 'mediturno',
  user: process.env.DB_USER || 'admin',
  password: process.env.DB_PASS || 'adminpass'
});

// Redis Client
const redisClient = createClient({
  url: `redis://${process.env.REDIS_HOST || 'localhost'}:${process.env.REDIS_PORT || 6379}`
});
redisClient.on('error', err => logger.error('Redis client error in Lambda', err));

let isRedisConnected = false;

/**
 * Serverless Lambda Handler
 * @param {Object} event - Represents the payload consumed from the message broker.
 * @param {Object} context - Execution context / metadata.
 */
async function handler(event, context) {
  logger.info('Lambda function invoked.', { eventId: context.messageId, eventType: event.eventType });

  if (!isRedisConnected) {
    await redisClient.connect();
    isRedisConnected = true;
  }

  const { eventType, turnId, roomId, turnNumber, patientId } = event;

  try {
    switch (eventType) {
      case 'turn.created':
        logger.info(`Processing turn creation: ${turnNumber} for Room ${roomId}`);
        await calculateAndCacheWaitTime(roomId);
        break;

      case 'turn.called':
        logger.info(`Processing turn calling: ${turnNumber} for Room ${roomId}`);
        
        // 1. Recalculate wait times for remaining patients
        await calculateAndCacheWaitTime(roomId);
        
        // 2. Query patient contact details to dispatch alert
        const patientData = await getPatientDetails(turnId);
        if (patientData) {
          await sendNotificationAlert(turnId, turnNumber, patientData.name, patientData.phone, patientData.email, patientData.room_name);
        }
        break;

      case 'turn.cancelled':
        logger.info(`Processing turn cancellation: ${turnNumber}`);
        await calculateAndCacheWaitTime(roomId);
        break;

      default:
        logger.warn(`Unknown event type received: ${eventType}`);
    }
  } catch (err) {
    logger.error('Error executing Lambda function:', err);
    throw err; // Re-throw to cause message rejection/nack if needed
  }
}

/**
 * Wait Time Intelligence
 * Calculates dynamic average wait times based on historical completed turns.
 * Saves result to Redis to be instantly accessible.
 */
async function calculateAndCacheWaitTime(roomId) {
  try {
    // Query average completion duration for this specific room today in minutes
    // Formula: EXTRACT(EPOCH FROM (completed_at - called_at))/60
    const query = `
      SELECT COALESCE(AVG(EXTRACT(EPOCH FROM (completed_at - called_at))/60), 10.0) as avg_duration
      FROM turns
      WHERE room_id = $1 
        AND status = 'completed' 
        AND completed_at::date = CURRENT_DATE
    `;
    const res = await dbPool.query(query, [roomId]);
    let avgDuration = parseFloat(res.rows[0].avg_duration);
    
    // Safety boundaries: default to 8 minutes if 0, cap at 30 minutes
    if (avgDuration <= 0) avgDuration = 8.0;
    if (avgDuration > 30) avgDuration = 30.0;

    // Cache the calculated base wait time in Redis
    const estWaitKey = `room:${roomId}:wait_time`;
    await redisClient.set(estWaitKey, String(avgDuration.toFixed(1)));
    
    logger.info(`Intelligence calculated wait time for Room ${roomId}: ${avgDuration.toFixed(1)} mins/patient`);
  } catch (err) {
    logger.error(`Error calculating wait time for Room ${roomId}:`, err);
  }
}

/**
 * Retrieve patient email/phone and room metadata from PostgreSQL
 */
async function getPatientDetails(turnId) {
  const query = `
    SELECT p.name, p.phone, p.email, r.name as room_name
    FROM turns t
    JOIN patients p ON t.patient_id = p.id
    JOIN rooms r ON t.room_id = r.id
    WHERE t.id = $1
  `;
  const res = await dbPool.query(query, [turnId]);
  return res.rows.length > 0 ? res.rows[0] : null;
}

/**
 * Simulates sending SMS and Email alerts. Logs notifications inside PostgreSQL.
 */
async function sendNotificationAlert(turnId, turnNumber, patientName, phone, email, roomName) {
  const smsMessage = `Hola ${patientName}, tu turno ${turnNumber} ha sido llamado. Por favor acércate a ${roomName}.`;
  
  // Log message simulation (Required for notifications channel requirement)
  logger.info(`--------------------------------------------------`);
  logger.info(`[SMS ALERTA ENVIADA] To: ${phone}`);
  logger.info(`Mensaje: "${smsMessage}"`);
  logger.info(`[EMAIL ALERTA ENVIADA] To: ${email}`);
  logger.info(`--------------------------------------------------`);

  // Insert notification log into Postgres
  const insertQuery = `
    INSERT INTO notification_logs (turn_id, message, status)
    VALUES ($1, $2, 'sent')
  `;
  await dbPool.query(insertQuery, [turnId, smsMessage]);
}

module.exports = { handler };
