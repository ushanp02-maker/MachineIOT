package io.machineiot;

import com.google.firebase.auth.FirebaseToken;
import java.time.LocalDate;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import static io.machineiot.Data.*;

@RestController
@RequestMapping("/api")
class Maintenance {
    private final Data data;
    private final JdbcTemplate sql;
    private final int staleSeconds;
    Maintenance(Data data, @org.springframework.beans.factory.annotation.Value("${machineiot.stale-seconds}") int staleSeconds) {
        this.data = data;
        this.sql = data.sql;
        this.staleSeconds = staleSeconds;
    }

    @GetMapping("/tasks")
    Object tasks(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company) {
        data.member(token, company);
        return sql.queryForList("""
            SELECT t.*,m.name AS machine_name,u.email AS technician FROM maintenance_tasks t
            JOIN machines m ON m.company_id=t.company_id AND m.id=t.machine_id LEFT JOIN users u ON u.uid=t.assignee
            WHERE t.company_id=? ORDER BY t.status='COMPLETED',t.due_date IS NULL,t.due_date,t.created_at DESC LIMIT 250
            """, company);
    }

    @PostMapping("/tasks")
    @Transactional
    Object create(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                  @RequestBody Map<String,Object> body) {
        data.member(token, company, "ADMIN");
        String machine = field(body, "machineId", 36);
        data.machine(company, machine);
        String assignee = body.get("assignee") instanceof String uid && !uid.isBlank() ? uid : null;
        if (assignee != null) data.one("""
            SELECT m.uid FROM company_memberships m JOIN users u ON u.uid=m.uid WHERE m.company_id=? AND m.uid=?
            AND m.role IN ('TECHNICIAN','ADMIN') AND m.active AND u.active
            """, company, assignee);
        String priority = field(body, "priority", 16);
        if (!Set.of("LOW", "NORMAL", "HIGH", "URGENT").contains(priority)) throw error(400, "Invalid priority");
        LocalDate due = null;
        if (body.get("dueDate") instanceof String value && !value.isEmpty()) {
            try { due = LocalDate.parse(value); }
            catch (RuntimeException e) { throw error(400, "Invalid due date"); }
        }
        String task = id();
        sql.update("""
            INSERT INTO maintenance_tasks(id,company_id,machine_id,title,assignee,priority,due_date) VALUES (?,?,?,?,?,?,?)
            """, task, company, machine, field(body, "title", 160), assignee, priority, due);
        data.audit(company, token.getUid(), "TASK_CREATED", task);
        return Map.of("id", task);
    }

    @PatchMapping("/tasks/{task}")
    @Transactional
    void update(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                @PathVariable String task, @RequestBody Map<String,Object> body) {
        String role = data.member(token, company, "ADMIN", "TECHNICIAN");
        var existing = data.one("SELECT assignee,status FROM maintenance_tasks WHERE company_id=? AND id=? FOR UPDATE", company, task);
        if ("TECHNICIAN".equals(role) && !token.getUid().equals(existing.get("assignee"))) throw error(403, "Task is assigned to another user");
        if ("COMPLETED".equals(existing.get("status"))) throw error(409, "Task already completed");
        String status = field(body, "status", 24);
        if (!Set.of("OPEN", "IN_PROGRESS", "COMPLETED").contains(status)) throw error(400, "Invalid task status");
        if ("COMPLETED".equals(status) || body.containsKey("notes")) {
            String kind = field(body, "kind", 16);
            if (!Set.of("INSPECTION", "REPAIR", "SERVICE").contains(kind)) throw error(400, "Invalid record type");
            sql.update("""
                INSERT INTO maintenance_records(id,company_id,task_id,author,kind,notes) VALUES (?,?,?,?,?,?)
                """, id(), company, task, token.getUid(), kind, field(body, "notes", 5000));
        }
        sql.update("UPDATE maintenance_tasks SET status=? WHERE company_id=? AND id=?", status, company, task);
        data.audit(company, token.getUid(), "TASK_UPDATED", task);
    }

    private void requireEditableTask(String company, String task) {
        var existing = data.one("""
            SELECT status FROM maintenance_tasks
            WHERE company_id=? AND id=? FOR UPDATE
            """, company, task);

        if ("COMPLETED".equals(existing.get("status"))) {
            throw error(409, "Completed tasks cannot be modified");
        }

        var records = sql.queryForList("""
            SELECT id FROM maintenance_records
            WHERE company_id=? AND task_id=? LIMIT 1
            """, company, task);

        if (!records.isEmpty()) {
            throw error(409, "Tasks with maintenance history cannot be modified");
        }
    }

    @PatchMapping("/tasks/{task}/details")
    @Transactional
    void editTask(
            @AuthenticationPrincipal FirebaseToken token,
            @RequestHeader("X-Company") String company,
            @PathVariable String task,
            @RequestBody Map<String,Object> body) {

        data.member(token, company, "ADMIN");
        requireEditableTask(company, task);

        String machine = field(body, "machineId", 36);
        data.machine(company, machine);

        String title = field(body, "title", 160);
        String priority = field(body, "priority", 16);

        if (!Set.of("LOW", "NORMAL", "HIGH", "URGENT").contains(priority)) {
            throw error(400, "Invalid priority");
        }

        String assignee = body.get("assignee") instanceof String uid
                && !uid.isBlank() ? uid : null;

        if (assignee != null) {
            data.one("""
                SELECT m.uid FROM company_memberships m
                JOIN users u ON u.uid=m.uid
                WHERE m.company_id=? AND m.uid=?
                AND m.role IN ('TECHNICIAN','ADMIN')
                AND m.active AND u.active
                """, company, assignee);
        }

        LocalDate due = null;

        if (body.get("dueDate") instanceof String value
                && !value.isEmpty()) {
            try {
                due = LocalDate.parse(value);
            } catch (RuntimeException e) {
                throw error(400, "Invalid due date");
            }
        }

        sql.update("""
            UPDATE maintenance_tasks
            SET machine_id=?, title=?, priority=?,
                due_date=?, assignee=?
            WHERE company_id=? AND id=?
            """, machine, title, priority,
                 due, assignee, company, task);

        data.audit(company, token.getUid(), "TASK_EDITED", task);
    }

    @DeleteMapping("/tasks/{task}")
    @Transactional
    void deleteTask(
            @AuthenticationPrincipal FirebaseToken token,
            @RequestHeader("X-Company") String company,
            @PathVariable String task) {

        data.member(token, company, "ADMIN");
        requireEditableTask(company, task);

        if (sql.update("""
            DELETE FROM maintenance_tasks
            WHERE company_id=? AND id=?
            """, company, task) != 1) {
            throw error(404, "Task not found");
        }

        data.audit(company, token.getUid(), "TASK_DELETED", task);
    }

    @GetMapping("/records")
    Object records(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                   @RequestParam(defaultValue="") String machine) {
        data.member(token, company);
        return sql.queryForList("""
            SELECT r.*,t.title,t.machine_id,m.name AS machine_name FROM maintenance_records r
            JOIN maintenance_tasks t ON t.company_id=r.company_id AND t.id=r.task_id
            JOIN machines m ON m.company_id=t.company_id AND m.id=t.machine_id
            WHERE r.company_id=? AND (?='' OR t.machine_id=?) ORDER BY r.created_at DESC LIMIT 250
            """, company, machine, machine);
    }

    @GetMapping("/notifications")
    Object notifications(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company) {
        data.member(token, company);
        return sql.queryForList("SELECT * FROM notifications WHERE company_id=? ORDER BY created_at DESC LIMIT 150", company)
                .stream().map(row -> {
                    row.put("evidence", data.parse(row.get("evidence")));
                    return row;
                }).toList();
    }

    @PatchMapping("/notifications/{notification}")
    @Transactional
    void notification(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                      @PathVariable String notification, @RequestBody Map<String,Object> body) {
        data.member(token, company, "ADMIN", "TECHNICIAN");
        boolean resolve = Boolean.TRUE.equals(body.get("resolve"));
        if (sql.update("""
            UPDATE notifications SET acknowledged=TRUE,resolved=IF(?,TRUE,resolved) WHERE company_id=? AND id=?
            """, resolve, company, notification) == 0) throw error(404, "Notification not found");
        data.audit(company, token.getUid(), resolve ? "ALERT_RESOLVED" : "ALERT_ACKNOWLEDGED", notification);
    }

    @GetMapping("/reports")
    Object reports(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company) {
        data.member(token, company);
        return sql.queryForList("""
            SELECT m.id,m.name,COUNT(r.event_id) AS readings,
            ROUND(AVG(CAST(JSON_UNQUOTE(JSON_EXTRACT(r.payload,'$.temperature.temperatureC')) AS DECIMAL(14,6))),2) AS mean_temperature,
            ROUND(AVG(CAST(JSON_UNQUOTE(JSON_EXTRACT(r.payload,'$.vibration.vibrationRms')) AS DECIMAL(14,6))),3) AS mean_vibration
            FROM machines m LEFT JOIN sensor_readings r ON r.company_id=m.company_id AND r.machine_id=m.id
            AND r.measured_at>=UTC_TIMESTAMP(3)-INTERVAL 7 DAY
            WHERE m.company_id=? AND NOT m.archived GROUP BY m.id,m.name ORDER BY m.name
            """, company);
    }

    @GetMapping("/reports/range")
    @Transactional(readOnly = true)
    Object reportsRange(
            @AuthenticationPrincipal FirebaseToken token,
            @RequestHeader("X-Company") String company,
            @RequestParam String from,
            @RequestParam String to,
            @RequestParam(defaultValue="") String machine) {

        data.member(token, company);

        if (!machine.isEmpty()) {
            data.machine(company, machine);
        }

        LocalDate start;
        LocalDate end;

        try {
            start = LocalDate.parse(from);
            end = LocalDate.parse(to);
        } catch (RuntimeException e) {
            throw error(400, "Invalid report dates");
        }

        LocalDate today = LocalDate.now(java.time.ZoneOffset.UTC);

        if (start.isAfter(end)) {
            throw error(400, "Invalid date range");
        }

        if (end.isAfter(today)) {
            throw error(400, "Future dates are not allowed");
        }

        if (start.isBefore(today.minusDays(89))) {
            throw error(400, "Select dates within the last 90 days");
        }

        var lower = start.atStartOfDay();
        var requestedUpper = end.plusDays(1).atStartOfDay();
        var retrievedAt = java.time.LocalDateTime.now(java.time.ZoneOffset.UTC);
        var upper = requestedUpper.isBefore(retrievedAt)
                ? requestedUpper : retrievedAt;

        var rows = sql.queryForList("""
            WITH sensor_data AS (
                SELECT machine_id, event_id, measured_at, synthetic,
                    CAST(JSON_UNQUOTE(JSON_EXTRACT(payload,
                        '$.temperature.temperatureC')) AS DECIMAL(14,6)) AS temp,
                    CAST(JSON_UNQUOTE(JSON_EXTRACT(payload,
                        '$.vibration.vibrationRms')) AS DECIMAL(14,6)) AS vib,
                    CASE WHEN synthetic OR JSON_UNQUOTE(JSON_EXTRACT(payload, '$.status.acousticProfile'))=?
                        THEN CAST(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.sound.soundRms')) AS DECIMAL(14,6))
                    END AS snd
                FROM sensor_readings
                WHERE company_id=?
                    AND measured_at>=?
                    AND measured_at<?
                    AND (?='' OR machine_id=?)
            )
            SELECT m.id, m.name, m.type,
                COUNT(r.event_id) AS readings,
                COUNT(CASE WHEN r.synthetic=TRUE THEN 1 END) AS synthetic_readings,
                COUNT(CASE WHEN r.synthetic=FALSE THEN 1 END) AS device_readings,

                ROUND(MIN(r.temp),2) AS min_temperature,
                ROUND(AVG(r.temp),2) AS mean_temperature,
                ROUND(MAX(r.temp),2) AS max_temperature,

                ROUND(MIN(r.vib),3) AS min_vibration,
                ROUND(AVG(r.vib),3) AS mean_vibration,
                ROUND(MAX(r.vib),3) AS max_vibration,

                ROUND(MIN(r.snd),3) AS min_sound,
                ROUND(AVG(r.snd),3) AS mean_sound,
                ROUND(MAX(r.snd),3) AS max_sound,

                MIN(r.measured_at) AS first_reading,
                MAX(r.measured_at) AS last_reading

            FROM machines m
            LEFT JOIN sensor_data r ON r.machine_id=m.id
            WHERE m.company_id=?
                AND NOT m.archived
                AND (?='' OR m.id=?)
            GROUP BY m.id,m.name,m.type
            ORDER BY m.name
            """, Telemetry.ACOUSTIC_PROFILE, company, lower, upper, machine, machine,
                 company, machine, machine);

        for (var row : rows) {
            String machineId = row.get("id").toString();

            var faults = sql.queryForMap("""
                SELECT COUNT(*) AS fault_count,
                    COUNT(CASE WHEN condition_name='Critical' THEN 1 END)
                        AS critical_count,
                    COUNT(CASE WHEN condition_name='Warning' THEN 1 END)
                        AS warning_count,
                    COUNT(CASE WHEN condition_name='Inspection recommended'
                        THEN 1 END) AS inspection_count
                FROM fault_events
                WHERE company_id=? AND machine_id=?
                    AND created_at>=? AND created_at<?
                """, company, machineId, lower, upper);

            row.putAll(faults);

            var predictions = sql.queryForList("""
                SELECT result, created_at
                FROM predictions
                WHERE company_id=? AND machine_id=?
                    AND created_at>=? AND created_at<?
                ORDER BY created_at DESC,id DESC
                LIMIT 1
                """, company, machineId, lower, upper);

            row.put("condition_name", "No analysis available");
            row.put("health_score", null);
            row.put("analysis_at", null);
            row.put("analysis_source", null);
            row.put("actions", List.of());

            if (!predictions.isEmpty()) {
                var prediction = predictions.get(0);
                var result = data.parse(prediction.get("result"));

                row.put("condition_name", result.getOrDefault(
                    "condition", "No analysis available"));
                row.put("health_score", result.get("healthScore"));
                row.put("actions", result.getOrDefault(
                    "actions", List.of()));
                row.put("analysis_source", result.get("dataSource"));
                row.put("analysis_at", prediction.get("created_at"));
            }

            row.put("retrieved_at",
                retrievedAt.toInstant(java.time.ZoneOffset.UTC).toString());
        }

        return rows;
    }

    @GetMapping("/reports/hourly")
    Object hourly(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                  @RequestParam String machine) {
        data.member(token, company);
        data.machine(company, machine);
        return sql.queryForList("""
            SELECT hour_start,source,samples,temperature_total/NULLIF(temperature_count,0) AS mean_temperature,
            vibration_total/NULLIF(vibration_count,0) AS mean_vibration,CASE WHEN source='synthetic' THEN sound_total/NULLIF(sound_count,0)
                 ELSE qualified_sound_total/NULLIF(qualified_sound_count,0) END AS mean_sound
            FROM telemetry_hourly WHERE company_id=? AND machine_id=? ORDER BY hour_start DESC LIMIT 168
            """, company, machine);
    }

    @GetMapping("/overview")
    Object overview(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company) {
        data.member(token, company);
        return Map.of("metrics", data.one("""
            SELECT (SELECT COUNT(*) FROM machines WHERE company_id=? AND NOT archived) AS machines,
            (SELECT COUNT(*) FROM devices WHERE company_id=? AND active) AS devices,
            (SELECT COUNT(*) FROM devices d JOIN device_assignments a ON a.company_id=d.company_id AND a.device_id=d.id
            AND a.ended_at IS NULL WHERE d.company_id=? AND d.active
            AND TIMESTAMPDIFF(SECOND,d.last_seen,UTC_TIMESTAMP(3))<=?) AS online,
            (SELECT COUNT(*) FROM maintenance_tasks WHERE company_id=? AND status<>'COMPLETED') AS open_tasks,
            (SELECT COUNT(*) FROM notifications WHERE company_id=? AND severity='CRITICAL' AND NOT resolved) AS critical_alerts
            """, company, company, company, staleSeconds, company, company));
    }

    @PatchMapping("/settings")
    @Transactional
    void settings(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                  @RequestBody Map<String,Object> body) {
        data.member(token, company, "ADMIN");
        sql.update("UPDATE companies SET name=? WHERE id=?", field(body, "name", 160), company);
        data.audit(company, token.getUid(), "COMPANY_SETTINGS_UPDATED", company);
    }
}
