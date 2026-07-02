-- SQL script to initialize the PostgreSQL database schema and seed data for MediTurno

-- Table: Specialties
CREATE TABLE IF NOT EXISTS specialties (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(255)
);

-- Table: Doctors
CREATE TABLE IF NOT EXISTS doctors (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    specialty_id INT REFERENCES specialties(id) ON DELETE CASCADE
);

-- Table: Rooms (Consultorios)
CREATE TABLE IF NOT EXISTS rooms (
    id SERIAL PRIMARY KEY,
    name VARCHAR(50) NOT NULL,
    doctor_id INT REFERENCES doctors(id) ON DELETE SET NULL
);

-- Table: Patients
CREATE TABLE IF NOT EXISTS patients (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    phone VARCHAR(20) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Table: Appointments (Citas programadas)
CREATE TABLE IF NOT EXISTS appointments (
    id SERIAL PRIMARY KEY,
    patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    doctor_id INT REFERENCES doctors(id) ON DELETE CASCADE,
    appointment_time TIMESTAMP NOT NULL,
    status VARCHAR(20) DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Table: Turns (Cola de turnos activos e históricos)
CREATE TABLE IF NOT EXISTS turns (
    id SERIAL PRIMARY KEY,
    turn_number VARCHAR(10) NOT NULL,
    patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    room_id INT REFERENCES rooms(id) ON DELETE CASCADE,
    status VARCHAR(20) DEFAULT 'waiting' CHECK (status IN ('waiting', 'called', 'completed', 'cancelled')),
    priority VARCHAR(10) DEFAULT 'normal' CHECK (priority IN ('normal', 'priority')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    called_at TIMESTAMP,
    completed_at TIMESTAMP
);

-- Table: Notification Logs
CREATE TABLE IF NOT EXISTS notification_logs (
    id SERIAL PRIMARY KEY,
    turn_id INT REFERENCES turns(id) ON DELETE CASCADE,
    message TEXT NOT NULL,
    sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(20) DEFAULT 'sent'
);

-- Indexes for performance optimization (Required for Indexing Analysis)
CREATE INDEX IF NOT EXISTS idx_turns_room_status ON turns(room_id, status);
CREATE INDEX IF NOT EXISTS idx_turns_patient_created ON turns(patient_id, created_at);
CREATE INDEX IF NOT EXISTS idx_appointments_time ON appointments(appointment_time);

-- Seed Initial Data
INSERT INTO specialties (name, description) VALUES
('Medicina General', 'Consultas generales de atención primaria'),
('Pediatría', 'Atención médica para bebés, niños y adolescentes'),
('Cardiología', 'Diagnóstico y tratamiento de enfermedades del corazón')
ON CONFLICT DO NOTHING;

INSERT INTO doctors (name, specialty_id) VALUES
('Dr. Carlos Mendoza', 1), -- Medicina General
('Dra. Ana Silva', 2),     -- Pediatría
('Dr. Roberto Torres', 3)  -- Cardiología
ON CONFLICT DO NOTHING;

INSERT INTO rooms (name, doctor_id) VALUES
('Consultorio 1', 1),
('Consultorio 2', 2),
('Consultorio 3', 3)
ON CONFLICT DO NOTHING;

INSERT INTO patients (name, email, phone) VALUES
('Juan Pérez', 'juan.perez@email.com', '+593998877665'),
('María Rodríguez', 'maria.rod@email.com', '+593991122334'),
('José Delgado', 'jose.del@email.com', '+593995544332')
ON CONFLICT DO NOTHING;

-- Seed a scheduled appointment for today
INSERT INTO appointments (patient_id, doctor_id, appointment_time, status) VALUES
(1, 1, CURRENT_DATE + TIME '09:00:00', 'scheduled'),
(2, 2, CURRENT_DATE + TIME '10:30:00', 'scheduled')
ON CONFLICT DO NOTHING;
