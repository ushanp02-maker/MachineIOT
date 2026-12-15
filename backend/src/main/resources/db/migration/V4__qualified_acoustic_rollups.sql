ALTER TABLE telemetry_hourly
    ADD COLUMN qualified_sound_count BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN qualified_sound_total DOUBLE NULL;
