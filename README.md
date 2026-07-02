# MediTurno — Intelligent Medical Turn Management System

MediTurno is an ecosystem designed to digitalize medical queues, reduce waiting room times, and provide real-time status updates to patients. It coordinates consultation queues, estimates wait times using background workers, and alerts patients via SMS/Email simulation.

This project is built as a microservices architecture to fulfill software design patterns and architectural requirements.

---

## 🚀 Key Features
*   **Patient Portal**: Responsive UI where patients register, request a general or priority turn (for elderly/pregnant individuals), and view queue status and wait times in real time.
*   **Clinic Dashboard**: Live administrative system for medical staff to view consultation room queues, call the next patient (with dynamic audio-assisted speaker), and complete consultations.
*   **API Gateway**: Single centralized entry point routing RESTful traffic and managing request logging.
*   **Priority Queuing (Redis ZSET)**: Algorithmic queue sorting using Redis Sorted Sets to ensure priority turns automatically jump to the front of the queue without race conditions.
*   **Asynchronous Message Broker (RabbitMQ)**: Decouples high-volume HTTP transactions from resource-intensive wait calculations and SMS dispatch pipelines.
*   **Serverless Notification Lambda**: Background worker triggered by queue events that dynamically calculates queue analytics and simulates alerts.

---

## 🛠️ Architecture & Tech Stack
*   **Backend Services**: Node.js & Express (microservices)
*   **Frontend Client Portals**: Vanilla CSS (Premium Dark Mode & Glassmorphism design), HTML5, JavaScript
*   **Database (SQL)**: PostgreSQL 15 (Docker containerized)
*   **In-Memory Cache (NoSQL)**: Redis 7 (Docker containerized)
*   **Message Broker**: RabbitMQ (Docker containerized)
*   **API Gateway**: Express-based Gateway Proxy
*   **Serverless Runner**: Node.js Event Subscriber (simulating serverless function triggers)

---

## 📂 Project Directory Structure

```text
Proyecto_Final/
├── docker-compose.yml          # Docker Compose orchestration
├── package.json               # Project root meta
├── postgres/                  
│   └── init.sql                # SQL initialization & Seed data
├── gateway/                    # Application API Gateway (Port 8000)
│   ├── Dockerfile
│   └── index.js
├── patient-app/                # Patient microservice & portal UI (Port 3001)
│   ├── Dockerfile
│   ├── index.js
│   └── public/                 # Patient web frontend
├── clinic-app/                 # Clinic microservice & dashboard UI (Port 3002)
│   ├── Dockerfile
│   ├── index.js
│   └── public/                 # Clinic admin frontend
├── notification-lambda/        # Serverless Lambda worker container
│   ├── Dockerfile
│   ├── handler.js              # Serverless lambda handler logic
│   └── index.js                # MQ Subscriber wrapper
├── docs/                       # Project documentation
│   ├── c4_architecture.md     # C4 Model Context, Container & Components
│   ├── swagger_spec.yaml      # OpenAPI 3.0 API Documentation
│   ├── infra_deployment.md    # Cloud Infrastructure & CI/CD deployment
│   └── technical_analysis.md  # Evaluations (Cache, Latency, Concurrency, etc.)
└── README.md                  # This guide
```

---

## 🏃 Getting Started (Local Deployment)

### Prerequisites
*   [Docker](https://www.docker.com/) installed on your machine.
*   [Docker Compose](https://docs.docker.com/compose/) installed.

### Execution Commands
1.  **Clone the repository** and navigate to the project directory:
    ```bash
    cd "Proyecto_Final"
    ```
2.  **Spin up the entire ecosystem** using Docker Compose:
    ```bash
    docker-compose up --build
    ```
3.  Docker will download PostgreSQL, Redis, and RabbitMQ, build the three custom images (`gateway`, `patient-app`, `clinic-app`, and `notification-lambda`), set up the internal network, and start all services.

### 🧪 Interaction and Verification Tools
*   **Interactive Terminal CLI Client**: You can interact with the entire microservices backend directly inside your console using:
    ```bash
    node console_app.js
    ```
    This launches a full-featured text interface simulating both patient check-in loops and clinical dashboards.
*   **Automated Integration Simulation**: Run an end-to-end automated API workflow validating priority queuing using:
    ```bash
    node test_simulation.js
    ```

---

## 🔗 Port & Endpoint Mapping

Once the system is running, the services are mapped as follows:

| Service / Panel | URL / Port | Description |
|---|---|---|
| **API Gateway** | `http://localhost:8000` | Single entry point for microservices routing. |
| **Patient Portal** | `http://localhost:3001` | Customer-facing queue and check-in portal. |
| **Clinic Dashboard** | `http://localhost:3002` | Doctor panel and waiting-room screen controls. |
| **RabbitMQ Management** | `http://localhost:15672` | RabbitMQ administration panel (User: `guest` / Pass: `guest`). |
| **PostgreSQL DB** | `localhost:5432` | Raw database accessibility (User: `admin` / Pass: `adminpass`). |
| **Redis Cache** | `localhost:6379` | Raw cache store accessibility. |

### Gateway Routing Paths
- Patient Service API: `http://localhost:8000/api/patient/*`
- Clinic Service API: `http://localhost:8000/api/clinic/*`
- Health check: `http://localhost:8000/health`

---

## 🧩 Architectural Design Principles (SOLID)
*   **Single Responsibility Principle (SRP)**: Each microservice handles one distinct domain. `patient-app` is responsible for client requests; `clinic-app` is responsible for practitioner actions; `notification-lambda` is dedicated to estimations and external logging.
*   **Interface Segregation Principle (ISP)**: Database, caching, and queuing services communicate via interfaces/abstrations, ensuring that database libraries could be refactored without breaking client endpoints.
*   **Liskov Substitution Principle (LSP)**: In the DB structure, queries targeting the `turns` table operate seamlessly whether the turn type is marked as `normal` or `priority`.
*   **Dependency Inversion Principle (DIP)**: Core business functions depend on abstractions. Config variables are loaded at runtime from environment definitions, decoupling code from target container environments.
