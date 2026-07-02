/**
 * MediTurno API Gateway
 * Central Entry Point for all REST-full services
 * 
 * SOLID Principles: Single Responsibility Principle (SRP)
 * - This service ONLY handles routing, proxying, CORS, and request logging.
 */

const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const cors = require('cors');
const morgan = require('morgan');
const winston = require('winston');

const app = express();
const PORT = process.env.PORT || 8000;

// Configure Winston Logger for central log management (Required by Log Management analysis)
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console()
  ]
});

// Enable CORS for cross-origin requests from the web frontends
app.use(cors());

// HTTP Request logging middleware (morgan) piped to winston
app.use(morgan('combined', {
  stream: {
    write: (message) => logger.info(message.trim())
  }
}));

// Route Targets from environment variables
const PATIENT_SERVICE_URL = process.env.PATIENT_SERVICE_URL || 'http://localhost:3001';
const CLINIC_SERVICE_URL = process.env.CLINIC_SERVICE_URL || 'http://localhost:3002';

logger.info(`Patient service URL configured at: ${PATIENT_SERVICE_URL}`);
logger.info(`Clinic service URL configured at: ${CLINIC_SERVICE_URL}`);

// Health check endpoint for Gateway
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'UP', service: 'API Gateway', timestamp: new Date() });
});

// Proxy rules for Patient Service
app.use('/api/patient', createProxyMiddleware({
  target: PATIENT_SERVICE_URL,
  changeOrigin: true,
  pathRewrite: {
    '^/api/patient': '', // Remove base path when forwarding to the microservice
  },
  onError: (err, req, res) => {
    logger.error(`Error proxying to Patient Service: ${err.message}`);
    res.status(502).json({ error: 'Patient Service is temporarily unavailable.' });
  }
}));

// Proxy rules for Clinic Service
app.use('/api/clinic', createProxyMiddleware({
  target: CLINIC_SERVICE_URL,
  changeOrigin: true,
  pathRewrite: {
    '^/api/clinic': '', // Remove base path when forwarding to the microservice
  },
  onError: (err, req, res) => {
    logger.error(`Error proxying to Clinic Service: ${err.message}`);
    res.status(502).json({ error: 'Clinic Service is temporarily unavailable.' });
  }
}));

// Global error handler
app.use((err, req, res, next) => {
  logger.error(`Gateway Error: ${err.message}`);
  res.status(500).json({ error: 'Internal Gateway Error' });
});

// Start API Gateway server
app.listen(PORT, () => {
  logger.info(`API Gateway running on port ${PORT}`);
});
