CREATE TABLE firebase_cloud_publications (
  project_id VARCHAR(30) NOT NULL,
  company_id CHAR(36) NOT NULL,
  device_id CHAR(36) NOT NULL,
  published_through DATETIME(3) NOT NULL,
  PRIMARY KEY (project_id, company_id, device_id)
);

ALTER TABLE users ADD COLUMN identity_origin ENUM('local','cloud') NOT NULL DEFAULT 'local';
