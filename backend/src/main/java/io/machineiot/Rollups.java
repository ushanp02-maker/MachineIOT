package io.machineiot;

import java.sql.Timestamp;
import java.time.Instant;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class Rollups {
    private final JdbcTemplate sql;
    private final int retention;

    Rollups(Data data, @Value("${machineiot.aggregate-retention-days}") int retention) {
        this.sql = data.sql;
        this.retention = retention;
    }

    @Scheduled(fixedDelayString = "${machineiot.aggregate-interval-ms}", initialDelay = 20000)
    @Transactional
    void refresh() {
        sql.update("""
            INSERT INTO telemetry_hourly(company_id,machine_id,hour_start,source,samples,temperature_count,
                temperature_total,vibration_count,vibration_total,sound_count,sound_total,qualified_sound_count,qualified_sound_total)
            SELECT * FROM (
              SELECT company_id,machine_id,DATE_FORMAT(measured_at,'%Y-%m-%d %H:00:00') AS hour_start,
                IF(synthetic,'synthetic','device') AS source,COUNT(*) AS samples,
                COUNT(temperature) AS temperature_count,SUM(temperature) AS temperature_total,
                COUNT(vibration) AS vibration_count,SUM(vibration) AS vibration_total,
                COUNT(sound) AS sound_count,SUM(sound) AS sound_total,
                COUNT(qualified_sound) AS qualified_sound_count,SUM(qualified_sound) AS qualified_sound_total
              FROM (
                SELECT company_id,machine_id,measured_at,synthetic,
                  CAST(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.temperature.temperatureC')) AS DOUBLE) AS temperature,
                  CAST(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.vibration.vibrationRms')) AS DOUBLE) AS vibration,
                  CAST(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.sound.soundRms')) AS DOUBLE) AS sound,
                  CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(payload,'$.status.acousticProfile'))=?
                    THEN CAST(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.sound.soundRms')) AS DOUBLE) END AS qualified_sound
                FROM sensor_readings WHERE measured_at>=CAST(DATE_FORMAT(UTC_TIMESTAMP()-INTERVAL 26 HOUR,
                  '%Y-%m-%d %H:00:00') AS DATETIME)
              ) raw_measurements GROUP BY company_id,machine_id,hour_start,source
            ) aggregated
            ON DUPLICATE KEY UPDATE telemetry_hourly.samples=aggregated.samples,
               telemetry_hourly.temperature_count=aggregated.temperature_count,
               telemetry_hourly.temperature_total=aggregated.temperature_total,
               telemetry_hourly.vibration_count=aggregated.vibration_count,
               telemetry_hourly.vibration_total=aggregated.vibration_total,
               telemetry_hourly.sound_count=aggregated.sound_count,
               telemetry_hourly.sound_total=aggregated.sound_total,
               telemetry_hourly.qualified_sound_count=aggregated.qualified_sound_count,
               telemetry_hourly.qualified_sound_total=aggregated.qualified_sound_total
            """, Telemetry.ACOUSTIC_PROFILE);
        if (retention > 0) {
            sql.update("DELETE FROM telemetry_hourly WHERE hour_start<? LIMIT 10000",
                    Timestamp.from(Instant.now().minusSeconds(retention * 86400L)));
        }
    }
}
