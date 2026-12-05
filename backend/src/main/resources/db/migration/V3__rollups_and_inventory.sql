CREATE TABLE telemetry_hourly (
 company_id CHAR(36) NOT NULL, machine_id CHAR(36) NOT NULL, hour_start DATETIME NOT NULL,
 source VARCHAR(12) NOT NULL, samples BIGINT NOT NULL,
 temperature_count BIGINT NOT NULL, temperature_total DOUBLE,
 vibration_count BIGINT NOT NULL, vibration_total DOUBLE,
 sound_count BIGINT NOT NULL, sound_total DOUBLE,
 PRIMARY KEY(company_id,machine_id,hour_start,source), INDEX(hour_start),
 FOREIGN KEY(company_id,machine_id) REFERENCES machines(company_id,id)
);
CREATE TABLE device_connections (
 id CHAR(36) PRIMARY KEY, company_id CHAR(36) NOT NULL, device_id CHAR(36) NOT NULL,
 state VARCHAR(24) NOT NULL, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 FOREIGN KEY(company_id,device_id) REFERENCES devices(company_id,id),
 INDEX(company_id,device_id,created_at)
);
ALTER TABLE devices ADD COLUMN connection_state VARCHAR(24) NOT NULL DEFAULT 'UNASSIGNED';
CREATE TABLE platform_devices (
 hardware_id VARCHAR(100) PRIMARY KEY, label VARCHAR(160) NOT NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3)
);
