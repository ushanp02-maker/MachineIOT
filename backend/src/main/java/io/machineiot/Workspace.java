package io.machineiot;

import com.google.firebase.auth.FirebaseToken;
import org.springframework.beans.factory.annotation.Value;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import static io.machineiot.Data.*;

@RestController
@RequestMapping("/api")
class Workspace {
    private final Data data;
    private final JdbcTemplate sql;
    private final Telemetry telemetry;
    private final int machineLimit;
    private final String identityOrigin;
    Workspace(Data data, Telemetry telemetry, @Value("${machineiot.machine-limit}") int machineLimit,
              @Value("${machineiot.firebase-mode}") String mode) {
        this.data = data;
        this.sql = data.sql;
        this.telemetry = telemetry;
        this.machineLimit = machineLimit;
        this.identityOrigin = mode;
    }

    @GetMapping("/health")
    Map<String, Object> health() { return Map.of("database", sql.queryForObject("SELECT 1", Integer.class)); }

    @GetMapping("/me")
    Map<String, Object> me(@AuthenticationPrincipal FirebaseToken token) {
        return Map.of("uid", token.getUid(), "email", token.getEmail(), "memberships", sql.queryForList("""
            SELECT c.id,c.name,m.role FROM company_memberships m JOIN companies c ON c.id=m.company_id
            JOIN users u ON u.uid=m.uid WHERE m.uid=? AND c.active AND m.active AND u.active ORDER BY c.name
            """, token.getUid()), "platformAdmin", !sql.queryForList(
                "SELECT uid FROM users WHERE uid=? AND active AND platform_admin", token.getUid()).isEmpty());
    }

    private void ensureUser(FirebaseToken token) {
        sql.update("INSERT IGNORE INTO users(uid,email,identity_origin) VALUES (?,?,?)",
                token.getUid(), token.getEmail(), identityOrigin);
        data.one("SELECT uid FROM users WHERE uid=? AND active", token.getUid());
    }

    @PostMapping("/companies")
    @Transactional
    Map<String, String> register(@AuthenticationPrincipal FirebaseToken token, @RequestBody Map<String, Object> body) {
        ensureUser(token);
        String company = id();
        sql.update("INSERT INTO companies(id,name) VALUES (?,?)", company, field(body, "name", 160));
        sql.update("INSERT INTO company_memberships(uid,company_id,role) VALUES (?,?,'ADMIN')", token.getUid(), company);
        data.audit(company, token.getUid(), "COMPANY_REGISTERED", company);
        return Map.of("id", company);
    }

    @GetMapping("/employees")
    Object employees(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company) {
        data.member(token, company, "ADMIN");
        return sql.queryForList("""
            SELECT u.uid,u.email,m.role,m.active FROM company_memberships m JOIN users u ON u.uid=m.uid
            WHERE m.company_id=? ORDER BY u.email
            """, company);
    }

    @PostMapping("/invitations")
    Map<String, String> invite(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                               @RequestBody Map<String, Object> body) {
        data.member(token, company, "ADMIN");
        String role = field(body, "role", 24);
        if (!Set.of("TECHNICIAN", "VIEWER", "ADMIN").contains(role)) throw error(400, "Invalid role");
        String code = secret();
        sql.update("""
            INSERT INTO invitations(token_hash,company_id,email,role,expires_at)
            VALUES (?,?,?,?,UTC_TIMESTAMP(3)+INTERVAL 2 DAY)
            """, digest(code), company, field(body, "email", 254).toLowerCase(Locale.ROOT), role);
        data.audit(company, token.getUid(), "INVITATION_CREATED", null);
        return Map.of("code", code);
    }

    @PostMapping("/invitations/accept")
    @Transactional
    Map<String, Object> accept(@AuthenticationPrincipal FirebaseToken token, @RequestBody Map<String, Object> body) {
        ensureUser(token);
        String hash = digest(field(body, "code", 100));
        var invitation = data.one("""
            SELECT i.company_id,i.role FROM invitations i JOIN companies c ON c.id=i.company_id
            WHERE i.token_hash=? AND i.email=? AND i.expires_at>UTC_TIMESTAMP(3) AND c.active FOR UPDATE
            """, hash, token.getEmail().toLowerCase(Locale.ROOT));
        sql.update("INSERT IGNORE INTO company_memberships(uid,company_id,role) VALUES (?,?,?)",
                token.getUid(), invitation.get("company_id"), invitation.get("role"));
        sql.update("DELETE FROM invitations WHERE token_hash=?", hash);
        data.audit(invitation.get("company_id").toString(), token.getUid(), "INVITATION_ACCEPTED", token.getUid());
        return invitation;
    }

    @PatchMapping("/employees/{uid}")
    @Transactional
    void employee(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                  @PathVariable String uid, @RequestBody Map<String, Object> body) {
        data.member(token, company, "ADMIN");
        if (token.getUid().equals(uid)) throw error(400, "Cannot change your own membership");
        if (!(body.get("active") instanceof Boolean active)) throw error(400, "Expected active status");
        data.one("SELECT id FROM companies WHERE id=? FOR UPDATE", company);
        data.one("SELECT uid FROM company_memberships WHERE company_id=? AND uid=?", company, uid);
        if (!active) telemetry.revokeAccess(company, uid);
        if (sql.update("UPDATE company_memberships SET active=? WHERE uid=? AND company_id=?", active, uid, company) == 0) {
            throw error(404, "Membership not found");
        }
        data.audit(company, token.getUid(), "MEMBERSHIP_STATUS_CHANGED", uid);
    }

    @GetMapping("/machines")
    Object machines(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                    @RequestParam(defaultValue="") String search, @RequestParam(defaultValue="") String type,
                    @RequestParam(defaultValue="name") String sort, @RequestParam(defaultValue="0") int page) {
        data.member(token, company);
        String order = "recent".equals(sort) ? "m.created_at DESC,m.id" : "m.name,m.id";
        return sql.queryForList("""
            SELECT m.*,a.device_id,a.started_at AS assigned_at,d.last_seen,d.active AS device_active,d.synthetic,
            (SELECT MAX(r.measured_at) FROM sensor_readings r WHERE r.company_id=m.company_id AND r.machine_id=m.id
            AND r.device_id=a.device_id AND r.measured_at>=a.started_at) AS last_measurement
            FROM machines m LEFT JOIN device_assignments a ON a.company_id=m.company_id AND a.machine_id=m.id AND a.ended_at IS NULL
            LEFT JOIN devices d ON d.company_id=m.company_id AND d.id=a.device_id
            WHERE m.company_id=? AND NOT m.archived AND INSTR(m.name,?)>0 AND (?='' OR m.type=?)
            ORDER BY %s LIMIT 25 OFFSET ?
            """.formatted(order), company, search, type, type, Math.max(0, page) * 25L)
            .stream().map(this::decodeMachine).toList();
    }

    private Map<String,Object> decodeMachine(Map<String,Object> machine) {
        machine.put("details", data.parse(machine.get("details")));
        return machine;
    }

    @GetMapping("/machines/{machine}")
    Object machine(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                   @PathVariable String machine) {
        data.member(token, company);
        return decodeMachine(data.one("""
            SELECT m.*,a.device_id,a.started_at AS assigned_at,d.last_seen,d.synthetic,d.active AS device_active,
            (SELECT MAX(r.measured_at) FROM sensor_readings r WHERE r.company_id=m.company_id AND r.machine_id=m.id
            AND r.device_id=a.device_id AND r.measured_at>=a.started_at) AS last_measurement FROM machines m
            LEFT JOIN device_assignments a ON a.company_id=m.company_id AND a.machine_id=m.id AND a.ended_at IS NULL
            LEFT JOIN devices d ON d.company_id=m.company_id AND d.id=a.device_id
            WHERE m.company_id=? AND m.id=? AND NOT m.archived
            """, company, machine));
    }

    @PostMapping("/machines")
    @Transactional
    Map<String, String> addMachine(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                                   @RequestBody Map<String, Object> body) {
        data.member(token, company, "ADMIN");
        if (machineLimit > 0) {
            data.one("SELECT id FROM companies WHERE id=? FOR UPDATE", company);
            Long count = sql.queryForObject("SELECT COUNT(*) FROM machines WHERE company_id=? AND NOT archived", Long.class, company);
            if (count != null && count >= machineLimit) throw error(409, "Company machine limit reached");
        }
        String machine = id();
        sql.update("INSERT INTO machines(id,company_id,name,type,details) VALUES (?,?,?,?,?)",
                machine, company, field(body, "name", 160), field(body, "type", 80), details(body));
        data.audit(company, token.getUid(), "MACHINE_CREATED", machine);
        return Map.of("id", machine);
    }

    @PatchMapping("/machines/{machine}")
    @Transactional
    void editMachine(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                     @PathVariable String machine, @RequestBody Map<String, Object> body) {
        data.member(token, company, "ADMIN");
        data.machine(company, machine);
        sql.update("UPDATE machines SET name=?,type=?,details=? WHERE company_id=? AND id=?",
                field(body, "name", 160), field(body, "type", 80), details(body), company, machine);
        data.audit(company, token.getUid(), "MACHINE_UPDATED", machine);
    }

    private String details(Map<String,Object> body) {
        Map<String,Object> out = new LinkedHashMap<>();
        for (String key : List.of("manufacturer", "model", "serial", "installationDate", "location", "description", "operatingStatus")) {
            if (body.containsKey(key) && !"".equals(body.get(key))) out.put(key, field(body, key, 1000));
        }
        if (body.get("baselineMode") instanceof String mode && !mode.isBlank()) {
            out.put("baselineMode", field(body, "baselineMode", 80));
        }
        if (body.get("thresholds") instanceof Map<?,?> limits) {
            Map<String,Object> valid = new HashMap<>();
            for (String metric : List.of("temperatureC", "vibrationRms", "soundRms")) {
                if (limits.get(metric) instanceof Number limit && Double.isFinite(limit.doubleValue())) valid.put(metric, limit);
            }
            out.put("thresholds", valid);
        }
        return data.json(out);
    }

    @DeleteMapping("/machines/{machine}")
    @Transactional
    void archive(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                 @PathVariable String machine) {
        data.member(token, company, "ADMIN");
        data.one("SELECT id FROM machines WHERE company_id=? AND id=? AND NOT archived FOR UPDATE", company, machine);
        sql.update("UPDATE machines SET archived=TRUE WHERE company_id=? AND id=?", company, machine);
        sql.update("UPDATE device_assignments SET ended_at=UTC_TIMESTAMP(3) WHERE company_id=? AND machine_id=? AND ended_at IS NULL",
                company, machine);
        data.audit(company, token.getUid(), "MACHINE_ARCHIVED", machine);
    }

    @GetMapping("/platform/{section}")
    Object platform(@AuthenticationPrincipal FirebaseToken token, @PathVariable String section) {
        data.platform(token);
        return switch (section) {
            case "companies" -> sql.queryForList("SELECT id,name,active,created_at FROM companies ORDER BY name");
            case "devices" -> sql.queryForList("SELECT * FROM platform_devices ORDER BY label").stream().map(row -> {
                row.put("hardware_id", HardwareIds.canonical(row.get("hardware_id").toString()));
                return row;
            }).toList();
            case "device-totals" -> sql.queryForList("SELECT active,synthetic,COUNT(*) AS total FROM devices GROUP BY active,synthetic");
            case "audit" -> sql.queryForList("SELECT * FROM audit_logs WHERE company_id IS NULL ORDER BY created_at DESC LIMIT 100");
            case "status" -> health();
            default -> throw error(404, "Section not found");
        };
    }

    @PostMapping("/platform/devices")
    @Transactional
    void platformDevice(@AuthenticationPrincipal FirebaseToken token, @RequestBody Map<String,Object> body) {
        data.platform(token);
        String hardware = HardwareIds.canonical(field(body, "hardwareId", 100));
        String label = field(body, "label", 160);
        boolean active = !Boolean.FALSE.equals(body.get("active"));
        String[] aliases = HardwareIds.aliases(hardware);
        if (sql.queryForList("SELECT hardware_id FROM platform_devices WHERE hardware_id IN (?,?,?)", (Object[]) aliases).isEmpty()) {
            sql.update("""
            INSERT INTO platform_devices(hardware_id,label,active) VALUES (?,?,?)
            ON DUPLICATE KEY UPDATE label=?,active=?
            """, hardware, label, active, label, active);
        } else {
            sql.update("UPDATE platform_devices SET label=?,active=? WHERE hardware_id IN (?,?,?)",
                    label, active, aliases[0], aliases[1], aliases[2]);
        }
        data.audit(null, token.getUid(), "PLATFORM_DEVICE_UPDATED", hardware);
    }

    @PatchMapping("/platform/companies/{company}")
    @Transactional
    void companyStatus(@AuthenticationPrincipal FirebaseToken token, @PathVariable String company,
                       @RequestBody Map<String,Object> body) {
        data.platform(token);
        if (!(body.get("active") instanceof Boolean active)) throw error(400, "Expected active status");
        data.one("SELECT id FROM companies WHERE id=? FOR UPDATE", company);
        if (!active) telemetry.revokeAccess(company, null);
        sql.update("UPDATE companies SET active=? WHERE id=?", active, company);
        data.audit(null, token.getUid(), active ? "COMPANY_ACTIVATED" : "COMPANY_SUSPENDED", company);
    }
}
