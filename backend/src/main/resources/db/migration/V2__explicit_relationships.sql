ALTER TABLE company_memberships
 ADD CONSTRAINT membership_user_fk FOREIGN KEY(uid) REFERENCES users(uid),
 ADD CONSTRAINT membership_company_fk FOREIGN KEY(company_id) REFERENCES companies(id),
 ADD CONSTRAINT membership_role_fk FOREIGN KEY(role) REFERENCES roles(name);
ALTER TABLE invitations
 ADD CONSTRAINT invite_company_fk FOREIGN KEY(company_id) REFERENCES companies(id),
 ADD CONSTRAINT invite_role_fk FOREIGN KEY(role) REFERENCES roles(name);
ALTER TABLE machines ADD CONSTRAINT machine_company_fk FOREIGN KEY(company_id) REFERENCES companies(id);
ALTER TABLE devices ADD CONSTRAINT device_company_fk FOREIGN KEY(company_id) REFERENCES companies(id);
ALTER TABLE device_credentials ADD CONSTRAINT credential_device_fk FOREIGN KEY(device_id) REFERENCES devices(id);
ALTER TABLE machine_baselines ADD CONSTRAINT baseline_session_fk FOREIGN KEY(id) REFERENCES calibration_sessions(id);
ALTER TABLE fault_events ADD CONSTRAINT event_prediction_fk FOREIGN KEY(prediction_id) REFERENCES predictions(id);
ALTER TABLE maintenance_records ADD CONSTRAINT record_author_fk FOREIGN KEY(author) REFERENCES users(uid);
ALTER TABLE notifications ADD CONSTRAINT notification_company_fk FOREIGN KEY(company_id) REFERENCES companies(id);
ALTER TABLE audit_logs ADD CONSTRAINT audit_company_fk FOREIGN KEY(company_id) REFERENCES companies(id);
