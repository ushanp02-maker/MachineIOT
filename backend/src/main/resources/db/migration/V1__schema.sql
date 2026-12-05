CREATE TABLE companies (
 id CHAR(36) PRIMARY KEY, name VARCHAR(160) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3)
);
CREATE TABLE users (
 uid VARCHAR(128) PRIMARY KEY, email VARCHAR(254) NOT NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE, platform_admin BOOLEAN NOT NULL DEFAULT FALSE,
 created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3)
);
CREATE TABLE roles (name VARCHAR(24) PRIMARY KEY);
INSERT INTO roles VALUES ('ADMIN'), ('TECHNICIAN'), ('VIEWER');
CREATE TABLE company_memberships (
 uid VARCHAR(128) NOT NULL REFERENCES users(uid), company_id CHAR(36) NOT NULL REFERENCES companies(id),
 role VARCHAR(24) NOT NULL REFERENCES roles(name), active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY(uid,company_id), INDEX(company_id)
);
CREATE TABLE invitations (
 token_hash CHAR(64) PRIMARY KEY, company_id CHAR(36) NOT NULL REFERENCES companies(id),
 email VARCHAR(254) NOT NULL, role VARCHAR(24) NOT NULL REFERENCES roles(name),
 expires_at DATETIME(3) NOT NULL
);
CREATE TABLE machines (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) NOT NULL REFERENCES companies(id),
 name VARCHAR(160) NOT NULL, type VARCHAR(80) NOT NULL, details JSON NOT NULL,
 archived BOOLEAN DEFAULT FALSE, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 updated_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY(company_id,id), INDEX(company_id,archived,name)
);
CREATE TABLE devices (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) NOT NULL REFERENCES companies(id), hardware_id VARCHAR(100) UNIQUE,
 name VARCHAR(160) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, synthetic BOOLEAN NOT NULL DEFAULT FALSE,
 last_seen DATETIME(3), status JSON, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY(company_id,id)
);
CREATE TABLE device_credentials (
 device_id CHAR(36) PRIMARY KEY REFERENCES devices(id), claim_hash CHAR(64), claim_until DATETIME(3),
 secret_hash CHAR(64), revoked BOOLEAN DEFAULT FALSE
);
CREATE TABLE device_assignments (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) NOT NULL, device_id CHAR(36) NOT NULL, machine_id CHAR(36) NOT NULL,
 started_at DATETIME(3) NOT NULL, ended_at DATETIME(3),
 active_device CHAR(36) GENERATED ALWAYS AS (IF(ended_at IS NULL,device_id,NULL)) STORED UNIQUE,
 active_machine CHAR(36) GENERATED ALWAYS AS (IF(ended_at IS NULL,machine_id,NULL)) STORED UNIQUE,
 FOREIGN KEY(company_id,device_id) REFERENCES devices(company_id,id),
 FOREIGN KEY(company_id,machine_id) REFERENCES machines(company_id,id),
 INDEX(company_id,device_id,started_at)
);
CREATE TABLE sensor_readings (
 device_id CHAR(36) NOT NULL, event_id CHAR(36) NOT NULL, company_id CHAR(36) NOT NULL, machine_id CHAR(36) NOT NULL,
 sequence_number BIGINT NOT NULL, measured_at DATETIME(3) NOT NULL, ingested_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
 synthetic BOOLEAN NOT NULL, payload JSON NOT NULL, published BOOLEAN NOT NULL DEFAULT FALSE,
 PRIMARY KEY(device_id,event_id), INDEX(company_id,machine_id,measured_at), INDEX(published,ingested_at),
 FOREIGN KEY(company_id,device_id) REFERENCES devices(company_id,id),
 FOREIGN KEY(company_id,machine_id) REFERENCES machines(company_id,id)
);
CREATE TABLE calibration_sessions (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) NOT NULL, machine_id CHAR(36) NOT NULL, device_id CHAR(36) NOT NULL,
 mode VARCHAR(80) NOT NULL, started_at DATETIME(3) NOT NULL, ended_at DATETIME(3), status VARCHAR(24) NOT NULL, statistics JSON,
 FOREIGN KEY(company_id,machine_id) REFERENCES machines(company_id,id), FOREIGN KEY(company_id,device_id) REFERENCES devices(company_id,id)
);
CREATE TABLE machine_baselines (
 id CHAR(36) PRIMARY KEY REFERENCES calibration_sessions(id), company_id CHAR(36) NOT NULL, machine_id CHAR(36) NOT NULL,
 mode VARCHAR(80) NOT NULL, statistics JSON NOT NULL, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 FOREIGN KEY(company_id,machine_id) REFERENCES machines(company_id,id), INDEX(company_id,machine_id,created_at)
);
CREATE TABLE predictions (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) NOT NULL, machine_id CHAR(36) NOT NULL, result JSON NOT NULL,
 created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3), FOREIGN KEY(company_id,machine_id) REFERENCES machines(company_id,id),
 INDEX(company_id,machine_id,created_at)
);
CREATE TABLE fault_events (
 id CHAR(36) PRIMARY KEY, prediction_id CHAR(36) NOT NULL REFERENCES predictions(id),
 company_id CHAR(36) NOT NULL, machine_id CHAR(36) NOT NULL, condition_name VARCHAR(40) NOT NULL,
 created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3), FOREIGN KEY(company_id,machine_id) REFERENCES machines(company_id,id)
);
CREATE TABLE maintenance_tasks (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) NOT NULL, machine_id CHAR(36) NOT NULL,
 title VARCHAR(160) NOT NULL, assignee VARCHAR(128), priority VARCHAR(16) NOT NULL,
 due_date DATE, status VARCHAR(24) NOT NULL DEFAULT 'OPEN', created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 updated_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY(company_id,id), FOREIGN KEY(company_id,machine_id) REFERENCES machines(company_id,id),
 FOREIGN KEY(assignee,company_id) REFERENCES company_memberships(uid,company_id)
);
CREATE TABLE maintenance_records (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) NOT NULL, task_id CHAR(36) NOT NULL,
 author VARCHAR(128) NOT NULL REFERENCES users(uid), kind VARCHAR(16) NOT NULL, notes TEXT NOT NULL,
 created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3), FOREIGN KEY(company_id,task_id) REFERENCES maintenance_tasks(company_id,id)
);
CREATE TABLE notifications (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) NOT NULL REFERENCES companies(id), resource_id CHAR(36) NOT NULL,
 kind VARCHAR(40) NOT NULL, severity VARCHAR(16) NOT NULL, evidence JSON NOT NULL,
 acknowledged BOOLEAN DEFAULT FALSE, resolved BOOLEAN DEFAULT FALSE, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 INDEX(company_id,resource_id,kind,created_at)
);
CREATE TABLE audit_logs (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) REFERENCES companies(id), actor VARCHAR(128) NOT NULL,
 action VARCHAR(80) NOT NULL, resource_id VARCHAR(128), created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 INDEX(company_id,created_at)
);
