# Infrastructure, Deployment, and CI/CD Pipeline - MediTurno

This document outlines the target cloud infrastructure deployment (AWS) and the continuous integration and deployment (CI/CD) pipelines designed for **MediTurno**.

---

## 1. Cloud Infrastructure Architecture (AWS Production Target)

To guarantee high availability, security, redundancy, and automatic scalability, we deploy MediTurno across a multi-AZ VPC architecture on Amazon Web Services (AWS).

```mermaid
graph TB
    Internet[Internet / Pacientes y Médicos] -->|HTTPS| IGW[Internet Gateway]
    
    subgraph VPC [AWS VPC - 10.0.0.0/16]
        IGW -->|Route| ALB[Application Load Balancer]
        NAT[NAT Gateway]
        
        subgraph PublicSubnets [Subredes Públicas - AZ-A & AZ-B]
            ALB
            NAT
        end

        subgraph PrivateSubnets [Subredes Privadas - AZ-A & AZ-B]
            subgraph ECSCluster [Cluster ECS Fargate]
                PatientSvc[Patient Service Instances]
                ClinicSvc[Clinic Service Instances]
            end
            
            subgraph ServerlessSpace [Serverless Space]
                Lambda[Notification Lambda Functions]
            end
            
            Broker[[Amazon MQ / RabbitMQ Cluster]]
        end

        subgraph DBSubnets [Subredes de Datos - AZ-A & AZ-B]
            PostgresMaster[(Aurora PostgreSQL Primary)]
            PostgresReplica[(Aurora PostgreSQL Read-Replica)]
            RedisCache[(ElastiCache Redis Cluster)]
        end
    end

    %% Network flows
    ALB -->|Port 3001| PatientSvc
    ALB -->|Port 3002| ClinicSvc
    
    PatientSvc -->|SQL| PostgresMaster
    PatientSvc -->|Read/Write| RedisCache
    PatientSvc -->|Publish Event| Broker
    
    ClinicSvc -->|SQL| PostgresMaster
    ClinicSvc -->|Read/Write| RedisCache
    ClinicSvc -->|Publish Event| Broker

    Broker -->|Event Trigger| Lambda
    Lambda -->|Read Details| RedisCache
    Lambda -->|Read/Write Logs| PostgresMaster
    Lambda -->|NAT Outbound| SMSGateway[SMS/Email Gateway API]
```

### Network Topology Details
1.  **Public Subnets**: Houses the internet-facing Application Load Balancer (ALB) and NAT Gateways. Direct public access to the microservices or databases is strictly forbidden.
2.  **Private Subnets**: Houses the ECS Fargate containers (running our microservices in a serverless, managed way) and the RabbitMQ cluster. Outbound traffic to third-party SMS/Email APIs goes through the NAT Gateway.
3.  **Serverless Layer (AWS Lambda)**: Automatically scales processing based on the volume of messages in the RabbitMQ queue.
4.  **Database Subnets**: Relational databases (Aurora PostgreSQL) and memory caches (ElastiCache Redis) reside in isolated subnets spanning multiple Availability Zones.

---

## 2. CI/CD Pipeline Design (GitHub Actions)

A complete continuous integration and continuous deployment process is configured via GitHub Actions. This guarantees automated testing, code quality audits (Linter), and seamless container deployments.

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer
    participant Git as GitHub Repo
    participant Action as GitHub Actions Runner
    participant ECR as Amazon ECR (Registry)
    participant ECS as Amazon ECS Fargate
    participant AWSLambda as AWS Lambda

    Dev->>Git: Push / Pull Request to 'develop' or 'main'
    Git->>Action: Trigger Workflow
    
    Note over Action: Stage 1: Code Quality
    Action->>Action: Run Linter (ESLint)
    Action->>Action: Run Unit Tests (Jest / Mocha)
    
    Note over Action: Stage 2: Containerization
    Action->>ECR: Login & Build Docker Images
    Action->>ECR: Tag & Push Images (latest & commit SHA)
    
    Note over Action: Stage 3: Deployment
    Action->>ECS: Update ECS Task Definition
    Action->>ECS: Force New Deployment (Rolling Update)
    Action->>AWSLambda: Deploy Zip / Update Container Image URI
    ECS->>ECS: Health Check verification (Zero Downtime)
```

### Pipeline Stages
*   **Linting**: Runs static code analysis checks to ensure compliance with JavaScript and OOP standard coding guidelines.
*   **Testing**: Runs unit tests validating core database operations, priority queues calculations, and message broker publishers.
*   **Build**: Builds Docker images locally in the Github runner for each microservice (`gateway`, `patient-app`, `clinic-app`, `notification-lambda`) and pushes them to AWS ECR.
*   **Deploy**: Triggers a rolling update on AWS ECS Fargate. Old containers are destroyed only after the new versions pass the target Gateway health checks, guaranteeing zero-downtime deployments.
