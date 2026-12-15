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
