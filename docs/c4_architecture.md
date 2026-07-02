# C4 Software Architecture Model - MediTurno

This document outlines the architecture of the **MediTurno** system using the C4 model.

---

## Level 1: System Context Diagram

The System Context diagram details how users interact with the MediTurno ecosystem and how it communicates with external systems.

```mermaid
graph TD
    Patient[Paciente] -->|Pide turnos y consulta estado de espera| MediTurno[Sistema MediTurno]
    Doctor[Médico / Recepción] -->|Gestiona la cola de atención| MediTurno
    MediTurno -->|Envía notificaciones de llamada y estimaciones| NotifChannel[Canales de Notificación (SMS/Email)]
```

### Element Catalog
| Element | Type | Description |
|---|---|---|
| **Paciente** | Person | A clinic visitor who wants to request a consultation turn and check their place in the queue without waiting in physical lines. |
| **Médico / Recepción** | Person | Medical staff or receptionist who calls patients to consultation rooms and completes consultations. |
| **Sistema MediTurno** | Software System | The overall software system that digitizes and coordinates queues, turns, estimations, and medical resources. |
| **Canales de Notificación** | External System | Simulates GSM/SMS network and SMTP servers to send notifications to patients. |

---

## Level 2: Container Diagram

The Container diagram details the microservices, database, cache, message broker, and gateway that form the MediTurno system.

```mermaid
graph TB
    subgraph Users
        P[Paciente]
        D[Médico / Recepción]
    end

    subgraph MediTurno Ecosystem
        Gateway[API Gateway<br/>Express Proxy - Port 8000]
        
        PatientApp[Patient Service & UI<br/>Node.js Express - Port 3001]
        ClinicApp[Clinic Service & UI<br/>Node.js Express - Port 3002]
        
        Lambda[Notification Lambda<br/>Node.js Worker]
        
        Queue[[RabbitMQ Message Broker<br/>Port 5672]]
        
        Postgres[(PostgreSQL Database<br/>Port 5432)]
        Redis[(Redis Cache<br/>Port 6379)]
    end

    P -->|HTTPS REST / HTTP UI| Gateway
    D -->|HTTPS REST / HTTP UI| Gateway

    Gateway -->|Forward /api/patient| PatientApp
    Gateway -->|Forward /api/clinic| ClinicApp

    PatientApp -->|Read / Write SQL| Postgres
    PatientApp -->|Read / Write Cache| Redis
    PatientApp -->|Publish 'turn.created'| Queue

    ClinicApp -->|Read / Write SQL| Postgres
    ClinicApp -->|Read / Write Cache| Redis
    ClinicApp -->|Publish 'turn.called'| Queue

    Queue -->|Consume events| Lambda
    Lambda -->|Read / Update Cache| Redis
    Lambda -->|Read Patient details / Log notifications| Postgres
    Lambda -->|Simulate SMS/Email| SMS[SMS/Email Gateway]
```

### Element Catalog
| Container | Tech | Description |
|---|---|---|
| **API Gateway** | Node.js, Express | Acts as the reverse proxy. Single entry point for all API requests. Directs traffic to the correct microservice. |
| **Patient Service** | Node.js, Express, HTML/CSS | Serves the patient frontend portal and processes turn requests. Manages patient-related states in SQL/Redis. |
| **Clinic Service** | Node.js, Express, HTML/CSS | Serves the staff dashboard and processes room calls. Manages clinic-related states and updates analytics. |
| **Notification Lambda** | Node.js, amqplib, pg | Background worker behaving as a serverless Lambda function. Calculates estimations and sends notifications. |
| **Redis Cache** | Redis | Caches active queues using Sorted Sets (ZSET) by priority, and caches calculated estimated wait times. |
| **PostgreSQL Database** | PostgreSQL | Holds SQL relational persistence schema (patients, doctors, rooms, historical turns logs). |
| **RabbitMQ Broker** | RabbitMQ | Standard AMQP message queue manager. Handles decoupling of transaction events. |

---

## Level 3: Component Diagram

Zooming into the **Notification Lambda** container to examine its internal software components.

```mermaid
graph TD
    Broker[[RabbitMQ - Queue 'turn_events']] -->|Consume messages| Subscriber[Event Subscriber]
    
    Subscriber -->|Deserialize & Validate| Handler[Lambda Handler]
    
    Handler -->|Invoke| Estimator[Wait-Time Estimator]
    Handler -->|Invoke| Alerter[Patient Alerter]
    
    Estimator -->|Query completed turns| Postgres[(PostgreSQL)]
    Estimator -->|Cache base room wait time| Redis[(Redis)]
    
    Alerter -->|Query phone / email| Postgres
    Alerter -->|Simulate SMS & email logs| Logger[Winston Logger]
    Alerter -->|Write notification audit| Postgres
```

### Component Catalog
*   **Event Subscriber (`index.js`)**: Connects to the message queue, listens to events (`turn.created`, `turn.called`), and routes them to the lambda handler wrapper.
*   **Lambda Handler (`handler.js`)**: Serverless entry point function. Implements SRP (Single Responsibility Principle) by routing the event type to the appropriate utility component.
*   **Wait-Time Estimator**: Contains the waiting intelligence logic. Periodically queries historical SQL logs of completed turns for a room and recalculates average appointment duration. Caches the result in Redis.
*   **Patient Alerter**: Queries patient details from Postgres and simulates sending SMS and Email alerts. Persists notification logs into the audit table.
