/**
 * MediTurno Lambda Runner / Subscriber Host
 * Subscribes to RabbitMQ and feeds messages to the serverless handler.
 */

const amqp = require('amqplib');
const { handler } = require('./handler');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [new winston.transports.Console()]
});

const QUEUE_NAME = 'turn_events';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://localhost:5672';

async function start() {
  try {
    logger.info(`Connecting to RabbitMQ Broker at: ${RABBITMQ_URL}`);
    const connection = await amqp.connect(RABBITMQ_URL);
    const channel = await connection.createChannel();
    
    await channel.assertQueue(QUEUE_NAME, { durable: true });
    
    // Set prefetch to 1 to simulate a single concurrent execution per lambda instance
    channel.prefetch(1);
    
    logger.info('Notification Lambda Worker successfully started. Listening for events...');

    channel.consume(QUEUE_NAME, async (msg) => {
      if (msg !== null) {
        const contentString = msg.content.toString();
        try {
          const event = JSON.parse(contentString);
          
          // Construct execution context
          const context = {
            messageId: msg.fields.deliveryTag,
            routingKey: msg.fields.routingKey,
            queue: QUEUE_NAME
          };

          // Invoke the lambda function handler
          await handler(event, context);

          // Acknowledge the message upon successful execution
          channel.ack(msg);
        } catch (err) {
          logger.error('Error processing event message. Rejecting message.', err);
          
          // Re-queue message if it's a temporary issue, otherwise discard
          channel.nack(msg, false, false); 
        }
      }
    });

  } catch (err) {
    logger.error('Worker failed to launch:', err);
    process.exit(1);
  }
}

start();
