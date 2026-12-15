package io.machineiot;

import com.google.firebase.auth.FirebaseToken;
import com.google.firebase.database.FirebaseDatabase;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import static io.machineiot.Data.*;

@RestController
@RequestMapping("/api")
class Telemetry {
    static final String ACOUSTIC_PROFILE = "inmp441-stereo-24-v1";
    private static final Map<String, Set<String>> FEATURES = Map.of(
            "temperature", Set.of("temperatureC", "averageC", "minC", "maxC", "rateCPerMinute"),
            "vibration", Set.of("vibrationRms", "x", "y", "z", "peak", "frequencyHz", "crestFactor", "gyroX", "gyroY", "gyroZ"),
            "sound", Set.of("soundRms", "peak", "frequencyHz", "bandEnergy", "centroidHz", "crestFactor"));
    private final Data data;
    private final JdbcTemplate sql;
    private final FirebaseDatabase realtime;
    private final boolean demo;
    private final boolean rtdbEnabled;
    private final int staleSeconds;
    private final int retentionDays;
    private final String cloudProject;
    private final Map<String, long[]> limits = new HashMap<>();

    Telemetry(Data data, FirebaseDatabase realtime, @Value("${machineiot.demo}") boolean demo,
              @Value("${machineiot.stale-seconds}") int staleSeconds, @Value("${machineiot.retention-days}") int retentionDays,
              @Value("${machineiot.rtdb-enabled}") boolean rtdbEnabled,
              @Value("${machineiot.firebase-mode}") String mode, @Value("${machineiot.project}") String project) {
        this.data = data;
        this.sql = data.sql;
        this.realtime = realtime;
        this.demo = demo;
        if (!rtdbEnabled && !demo) throw new IllegalArgumentException("RTDB can only be disabled in demo mode");
        this.rtdbEnabled = rtdbEnabled;
        this.staleSeconds = staleSeconds;
        this.retentionDays = retentionDays;
        this.cloudProject = "cloud".equals(mode) ? project : null;
    }

    @GetMapping("/devices")
    Object devices(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company) {
        data.member(token, company);
        return sql.queryForList("""
            SELECT d.*,a.machine_id,CASE WHEN NOT d.active THEN 'Disabled'
              WHEN a.machine_id IS NULL THEN 'Unassigned' WHEN d.last_seen IS NULL THEN 'Awaiting connection'
              WHEN TIMESTAMPDIFF(SECOND,d.last_seen,UTC_TIMESTAMP(3))>? THEN 'Offline' ELSE 'Online' END AS connection
            FROM devices d LEFT JOIN device_assignments a ON a.company_id=d.company_id AND a.device_id=d.id
              AND a.ended_at IS NULL WHERE d.company_id=? ORDER BY d.name
            """, staleSeconds, company).stream().map(row -> {
                if (row.get("status") != null) row.put("status", data.parse(row.get("status")));
                if (row.get("hardware_id") instanceof String hardware) row.put("hardware_id", HardwareIds.canonical(hardware));
                return row;
            }).toList();
    }

    @GetMapping("/devices/{device}/history")
    Object assignments(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                       @PathVariable String device) {
        data.member(token, company);
        data.one("SELECT id FROM devices WHERE company_id=? AND id=?", company, device);
        return sql.queryForList("""
            SELECT a.id,a.machine_id,m.name,a.started_at,a.ended_at FROM device_assignments a
            JOIN machines m ON m.company_id=a.company_id AND m.id=a.machine_id
            WHERE a.company_id=? AND a.device_id=? ORDER BY a.started_at DESC
            """, company, device);
    }

    @PostMapping("/devices")
    @Transactional
    Object add(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
               @RequestBody Map<String,Object> body) {
        data.member(token, company, "ADMIN");
        boolean synthetic = Boolean.TRUE.equals(body.get("synthetic"));
        if (synthetic && !demo) throw error(403, "Demo mode is disabled");
        String device = id();
        sql.update("INSERT INTO devices(id,company_id,name,synthetic) VALUES (?,?,?,?)",
                device, company, field(body, "name", 160), synthetic);
        sql.update("INSERT INTO device_credentials(device_id) VALUES (?)", device);
        return issueClaim(token, company, device);
    }

    @PostMapping("/devices/{device}/claim-code")
    @Transactional
    Map<String, String> issueClaim(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                                  @PathVariable String device) {
        data.member(token, company, "ADMIN");
        data.one("SELECT id FROM devices WHERE company_id=? AND id=? AND active FOR UPDATE", company, device);
        String code = secret();
        sql.update("""
            UPDATE device_credentials SET claim_hash=?,claim_until=UTC_TIMESTAMP(3)+INTERVAL 15 MINUTE WHERE device_id=?
            """, digest(code), device);
        data.audit(company, token.getUid(), "PAIRING_CODE_ISSUED", device);
        return Map.of("id", device, "code", code);
    }

    @PatchMapping("/devices/{device}")
    @Transactional
    void configure(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                   @PathVariable String device, @RequestBody Map<String,Object> body) {
        data.member(token, company, "ADMIN");
        if (body.get("machineId") instanceof String machine && !machine.isBlank()) {
            data.one("SELECT id FROM machines WHERE company_id=? AND id=? AND NOT archived FOR UPDATE", company, machine);
        }
        data.one("SELECT id FROM devices WHERE company_id=? AND id=? FOR UPDATE", company, device);
        if (body.containsKey("machineId")) {
            Object machine = body.get("machineId");
            if (machine != null && !(machine instanceof String)) throw error(400, "Invalid machineId");
            var existing = sql.queryForList("SELECT machine_id FROM device_assignments WHERE company_id=? AND device_id=? AND ended_at IS NULL", company, device);
            if (existing.isEmpty() || !Objects.equals(existing.get(0).get("machine_id"), machine)) {
                sql.update("""
                    UPDATE device_assignments SET ended_at=UTC_TIMESTAMP(3) WHERE company_id=? AND ended_at IS NULL
                    AND (device_id=? OR machine_id=?)
                    """, company, device, machine);
                if (machine instanceof String value && !value.isBlank()) {
                    sql.update("""
                        INSERT INTO device_assignments(id,company_id,device_id,machine_id,started_at)
                        VALUES (?,?,?,?,UTC_TIMESTAMP(3))
                        """, id(), company, device, value);
                }
            }
        }
        if (body.get("active") instanceof Boolean active) {
            sql.update("UPDATE devices SET active=? WHERE company_id=? AND id=?", active, company, device);
            if (!active) revoke(device);
        }
        if (Boolean.TRUE.equals(body.get("revoke"))) revoke(device);
        data.audit(company, token.getUid(), "DEVICE_UPDATED", device);
    }

    @PostMapping("/platform/devices/transfer")
    @Transactional
    void transferHardware(@AuthenticationPrincipal FirebaseToken token, @RequestBody Map<String,Object> body) {
        data.platform(token);
        String sourceId = uuid(body, "sourceDeviceId");
        String targetId = uuid(body, "targetDeviceId");
        if (sourceId.equals(targetId)) throw error(400, "Choose two different device records");

        var devices = sql.queryForList("""
            SELECT d.id,d.company_id,d.hardware_id,d.synthetic,d.active,c.active AS company_active
            FROM devices d JOIN companies c ON c.id=d.company_id
            WHERE d.id IN (?,?) ORDER BY d.id FOR UPDATE
            """, sourceId, targetId);
        if (devices.size() != 2) throw error(404, "Device record not found");
        var source = devices.stream().filter(row -> sourceId.equals(row.get("id"))).findFirst().orElseThrow();
        var target = devices.stream().filter(row -> targetId.equals(row.get("id"))).findFirst().orElseThrow();
        String sourceCompany = source.get("company_id").toString();
        String targetCompany = target.get("company_id").toString();
        if (sourceCompany.equals(targetCompany)) throw error(400, "Use machine reassignment within a company");
        if (!(source.get("hardware_id") instanceof String registered) || enabled(source.get("synthetic"))
                || enabled(source.get("active")) || !enabled(source.get("company_active"))
                || enabled(target.get("synthetic")) || !enabled(target.get("active"))
                || !enabled(target.get("company_active")) || target.get("hardware_id") != null) {
            throw error(409, "Source must be disabled physical hardware and destination must be a new active physical device");
        }
        String[] aliases = HardwareIds.aliases(registered);
        if (!sql.queryForList("SELECT id FROM devices WHERE id<>? AND hardware_id IN (?,?,?)",
                sourceId, aliases[0], aliases[1], aliases[2]).isEmpty()) {
            throw error(409, "Resolve duplicate legacy hardware records before transferring");
        }
        revoke(sourceId);
        revoke(targetId);
        sql.update("""
            UPDATE device_assignments SET ended_at=UTC_TIMESTAMP(3)
            WHERE company_id=? AND device_id=? AND ended_at IS NULL
            """, sourceCompany, sourceId);
        sql.update("UPDATE devices SET hardware_id=NULL WHERE id=? AND company_id=?", sourceId, sourceCompany);
        sql.update("UPDATE devices SET hardware_id=? WHERE id=? AND company_id=?", aliases[0], targetId, targetCompany);
        data.audit(sourceCompany, token.getUid(), "DEVICE_HARDWARE_RELEASED", sourceId);
        data.audit(targetCompany, token.getUid(), "DEVICE_HARDWARE_RECEIVED", targetId);
        data.audit(null, token.getUid(), "DEVICE_HARDWARE_TRANSFERRED", sourceId + ":" + targetId);
    }

    private void revoke(String device) {
        sql.update("""
            UPDATE device_credentials SET revoked=TRUE,secret_hash=NULL,claim_hash=NULL,claim_until=NULL WHERE device_id=?
            """, device);
    }

    @PostMapping("/iot/claim")
    @Transactional
    Object claim(@RequestBody Map<String,Object> body, HttpServletRequest request) {
        limit("claim:" + request.getRemoteAddr(), 30);
        String device = uuid(body, "deviceId");
        var row = data.one("""
            SELECT d.company_id,d.hardware_id,k.claim_hash FROM devices d JOIN device_credentials k ON k.device_id=d.id
            JOIN companies c ON c.id=d.company_id WHERE d.id=? AND d.active AND c.active
            AND k.claim_until>UTC_TIMESTAMP(3) FOR UPDATE
            """, device);
        if (!matches(row.get("claim_hash"), field(body, "code", 100))) throw error(401, "Invalid pairing code");
        String hardwareId = HardwareIds.canonical(field(body, "hardwareId", 100));
        if (hardwareDisabled(hardwareId)) throw error(403, "Hardware identifier disabled by platform");
        if (row.get("hardware_id") instanceof String registered) {
            if (!HardwareIds.canonical(registered).equals(hardwareId)) throw error(409, "Hardware identifier differs");
        } else {
            String[] aliases = HardwareIds.aliases(hardwareId);
            if (!sql.queryForList("SELECT id FROM devices WHERE hardware_id IN (?,?,?)",
                    (Object[]) aliases).isEmpty()) throw error(409, "Hardware identifier already registered");
            try {
                sql.update("UPDATE devices SET hardware_id=? WHERE id=?", hardwareId, device);
            } catch (DuplicateKeyException used) {
                throw error(409, "Hardware identifier already registered");
            }
        }
        String credential = secret();
        sql.update("""
            UPDATE device_credentials SET claim_hash=NULL,claim_until=NULL,secret_hash=?,revoked=FALSE WHERE device_id=?
            """, digest(credential), device);
        data.audit(row.get("company_id").toString(), device, "DEVICE_CLAIMED", device);
        return Map.of("deviceId", device, "credential", credential);
    }

    @PostMapping("/iot/telemetry")
    @Transactional
    Object ingest(@RequestBody Map<String,Object> body, @RequestHeader(value="Authorization",defaultValue="") String auth,
                  HttpServletRequest request) {
        limit("ingest:" + request.getRemoteAddr(), 1800);
        String device = uuid(body, "deviceId");
        var credentials = sql.queryForList("""
            SELECT d.company_id,d.synthetic,d.hardware_id,k.secret_hash FROM devices d JOIN device_credentials k ON k.device_id=d.id
            JOIN companies c ON c.id=d.company_id WHERE d.id=? AND d.active AND c.active AND NOT k.revoked FOR UPDATE
            """, device);
        if (credentials.isEmpty() || !auth.startsWith("Bearer ") || auth.length() > 120
                || !matches(credentials.get(0).get("secret_hash"), auth.substring(7))) throw error(401, "Invalid device credential");
        if (credentials.get(0).get("hardware_id") instanceof String hardware && hardwareDisabled(hardware)) {
            throw error(401, "Invalid device credential");
        }
        limit("device:" + device, 120);
        String company = credentials.get(0).get("company_id").toString();
        boolean synthetic = enabled(credentials.get(0).get("synthetic"));
        String event = uuid(body, "eventId");
        if (!sql.queryForList("SELECT event_id FROM sensor_readings WHERE device_id=? AND event_id=?", device, event).isEmpty()) {
            return Map.of("duplicate", true, "eventId", event);
        }
        if (!Integer.valueOf(1).equals(body.get("schemaVersion"))) throw error(400, "Unsupported schemaVersion");
        Object sequence = body.get("sequence");
        if (!(sequence instanceof Integer || sequence instanceof Long) || ((Number) sequence).longValue() < 0) {
            throw error(400, "Invalid sequence");
        }
        Instant measured;
        try { measured = Instant.parse(field(body, "measuredAt", 40)); }
        catch (RuntimeException e) { throw error(400, "Invalid measurement timestamp"); }
        Instant now = Instant.now();
        if (measured.isAfter(now.plusSeconds(30)) || measured.isBefore(now.minusSeconds(86400))) {
            throw error(400, "Measurement outside accepted timestamp window");
        }
        var assignment = sql.queryForList("""
            SELECT machine_id FROM device_assignments WHERE company_id=? AND device_id=? AND started_at<=?
            AND (ended_at IS NULL OR ended_at>?) ORDER BY started_at DESC LIMIT 1
            """, company, device, Timestamp.from(measured), Timestamp.from(measured));
        if (assignment.isEmpty()) throw error(409, "Device was unassigned at measurement time");
        String machine = assignment.get(0).get("machine_id").toString();
        Map<String,Object> payload = validated(body);
        payload.put("deviceId", device);
        payload.put("eventId", event);
        payload.put("machineId", machine);
        payload.put("schemaVersion", 1);
        payload.put("sequence", sequence);
        payload.put("measuredAt", measured.toString());
        payload.put("synthetic", synthetic);
        sql.update("""
            INSERT INTO sensor_readings(device_id,event_id,company_id,machine_id,sequence_number,measured_at,synthetic,payload)
            VALUES (?,?,?,?,?,?,?,?)
            """, device, event, company, machine, sequence, Timestamp.from(measured), synthetic, data.json(payload));
        sql.update("UPDATE devices SET last_seen=UTC_TIMESTAMP(3),status=? WHERE company_id=? AND id=?",
                data.json(payload.get("status")), company, device);
        return Map.of("duplicate", false, "eventId", event);
    }

    private boolean hardwareDisabled(String hardware) {
        return !sql.queryForList("SELECT hardware_id FROM platform_devices WHERE hardware_id IN (?,?,?) AND NOT active",
                (Object[]) HardwareIds.aliases(hardware)).isEmpty();
    }

    private Map<String,Object> validated(Map<String,Object> body) {
        Map<String,Object> result = new LinkedHashMap<>();
        Map<String,Boolean> availability = new LinkedHashMap<>();
        for (var entry : FEATURES.entrySet()) {
            Object raw = body.get(entry.getKey());
            if (raw != null && !(raw instanceof Map<?,?>)) throw error(400, "Invalid sensor feature group");
            Map<String,Number> values = new LinkedHashMap<>();
            if (raw instanceof Map<?,?> features) {
                for (String feature : entry.getValue()) {
                    if (features.containsKey(feature)) values.put(feature, number(features.get(feature), -1e6, 1e6));
                }
            }
            availability.put(entry.getKey(), !values.isEmpty());
            if (!values.isEmpty()) result.put(entry.getKey(), values);
        }
        Map<String,Object> status = new LinkedHashMap<>();
        if (body.get("status") instanceof Map<?,?> input) {
            if (input.containsKey("battery")) status.put("battery", number(input.get("battery"), 0, 100));
            if (input.containsKey("rssi")) status.put("rssi", number(input.get("rssi"), -127, 0));
            if (ACOUSTIC_PROFILE.equals(input.get("acousticProfile"))) status.put("acousticProfile", ACOUSTIC_PROFILE);
            if (input.get("firmware") instanceof String fw && fw.length() <= 80) status.put("firmware", fw);
        }
        result.put("availability", availability);
        result.put("status", status);
        return result;
    }

    private static Number number(Object raw, double min, double max) {
        if (!(raw instanceof Number value) || !Double.isFinite(value.doubleValue())
                || value.doubleValue() < min || value.doubleValue() > max) throw error(400, "Invalid numeric measurement");
        return value;
    }

    private static String uuid(Map<String,Object> body, String key) {
        try { return UUID.fromString(field(body, key, 36)).toString(); }
        catch (RuntimeException invalid) { throw error(400, "Invalid " + key); }
    }

    private static boolean matches(Object expected, String supplied) {
        return expected instanceof String hash && MessageDigest.isEqual(hash.getBytes(StandardCharsets.US_ASCII),
                digest(supplied).getBytes(StandardCharsets.US_ASCII));
    }

    private synchronized void limit(String key, int cap) {
        long minute = System.currentTimeMillis() / 60000;
        if (limits.size() > 10000) limits.entrySet().removeIf(entry -> entry.getValue()[0] != minute);
        if (limits.size() > 20000 && !limits.containsKey(key)) throw error(429, "Request rate exceeded");
        var counter = limits.computeIfAbsent(key, ignored -> new long[]{minute, 0});
        if (counter[0] != minute) { counter[0] = minute; counter[1] = 0; }
        if (++counter[1] > cap) throw error(429, "Request rate exceeded");
    }

    @PostMapping("/realtime-access")
    @Transactional
    void access(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company) throws Exception {
        data.one("SELECT id FROM companies WHERE id=? FOR UPDATE", company);
        data.member(token, company);
        if (!rtdbEnabled) throw error(503, "Realtime Database is disabled in this demo");
        realtime.getReference("access/" + company + "/" + token.getUid())
                .setValueAsync(System.currentTimeMillis() + 60_000).get(4, TimeUnit.SECONDS);
    }

    void revokeAccess(String company, String uid) {
        if (!rtdbEnabled) return;
        String path = "access/" + company + (uid == null ? "" : "/" + uid);
        try {
            realtime.getReference(path).removeValueAsync().get(4, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw error(503, "Realtime access revocation interrupted");
        } catch (Exception e) {
            throw error(503, "Cannot revoke realtime access");
        }
    }

    @GetMapping("/machines/{machine}/readings")
    Object history(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                   @PathVariable String machine, @RequestParam(required=false) Instant from,
                   @RequestParam(required=false) Instant to, @RequestParam(defaultValue="240") int limit,
                   @RequestParam(defaultValue="0") int bucketSeconds) {
        data.member(token, company);
        data.machine(company, machine);
        if (bucketSeconds != 0) {
            if (from == null || to == null || !to.isAfter(from) || bucketSeconds < 1 || bucketSeconds > 86400
                    || java.time.Duration.between(from, to).toSeconds() / bucketSeconds > 2000) {
                throw error(400, "Choose a bounded history range and bucket size");
            }
            return sql.queryForList("""
                SELECT payload FROM (
                    SELECT payload, measured_at, ROW_NUMBER() OVER (
                        PARTITION BY TIMESTAMPDIFF(SECOND,?,measured_at) DIV ?
                        ORDER BY measured_at DESC,event_id DESC) AS position
                    FROM sensor_readings WHERE company_id=? AND machine_id=? AND measured_at BETWEEN ? AND ?
                ) sampled WHERE position=1 ORDER BY measured_at
                """, Timestamp.from(from), bucketSeconds, company, machine, Timestamp.from(from), Timestamp.from(to))
                    .stream().map(row -> data.parse(row.get("payload"))).toList();
        }
        return sql.queryForList("""
            SELECT payload FROM sensor_readings WHERE company_id=? AND machine_id=? AND measured_at BETWEEN ? AND ?
            ORDER BY measured_at DESC,event_id DESC LIMIT ?
            """, company, machine, Timestamp.from(from == null ? Instant.EPOCH : from),
                Timestamp.from(to == null ? Instant.now().plusSeconds(30) : to), Math.max(1, Math.min(limit, 2000)))
                .stream().map(row -> data.parse(row.get("payload"))).sorted(java.util.Comparator.comparing(row -> row.get("measuredAt").toString())).toList();
    }

    @Scheduled(fixedDelay = 2000)
    void publish() throws Exception {
        if (!rtdbEnabled) return;
        Timestamp cutoff = Timestamp.from(Instant.now().minusSeconds(2));
        var pending = cloudProject == null ? sql.queryForList("""
            SELECT company_id,device_id,MAX(ingested_at) AS through FROM sensor_readings WHERE NOT published AND ingested_at<=?
            GROUP BY company_id,device_id ORDER BY through LIMIT 20
            """, cutoff) : sql.queryForList("""
            SELECT r.company_id,r.device_id,MAX(r.ingested_at) AS through FROM sensor_readings r
            LEFT JOIN firebase_cloud_publications p ON p.project_id=? AND p.company_id=r.company_id AND p.device_id=r.device_id
            WHERE r.ingested_at<=? AND (p.published_through IS NULL OR r.ingested_at>p.published_through)
            GROUP BY r.company_id,r.device_id ORDER BY through LIMIT 20
            """, cloudProject, cutoff);
        for (var device : pending) {
            Object company = device.get("company_id");
            Object id = device.get("device_id");
            var latest = data.one("""
                SELECT r.payload,DATE_FORMAT(d.last_seen,'%Y-%m-%dT%H:%i:%s.%fZ') AS last_seen,d.active,d.status FROM sensor_readings r JOIN devices d ON d.id=r.device_id
                WHERE r.company_id=? AND r.device_id=? ORDER BY r.measured_at DESC,r.ingested_at DESC,r.event_id DESC LIMIT 1
                """, company, id);
            var status = data.parse(latest.get("status"));
            status.put("lastSeen", latest.get("last_seen"));
            status.put("active", latest.get("active"));
            realtime.getReference("companies/" + company + "/devices/" + id).updateChildrenAsync(Map.of(
                    "latest", data.parse(latest.get("payload")), "status", status)).get(4, TimeUnit.SECONDS);
            if (cloudProject == null) {
                sql.update("UPDATE sensor_readings SET published=TRUE WHERE company_id=? AND device_id=? AND ingested_at<=?",
                        company, id, device.get("through"));
            } else {
                sql.update("""
                    INSERT INTO firebase_cloud_publications(project_id,company_id,device_id,published_through)
                    VALUES (?,?,?,?) AS receipt
                    ON DUPLICATE KEY UPDATE published_through=GREATEST(firebase_cloud_publications.published_through,receipt.published_through)
                    """, cloudProject, company, id, device.get("through"));
            }
        }
    }

    @Scheduled(fixedDelay = 5000)
    @Transactional
    void connections() {
        var changes = sql.queryForList("""
            SELECT * FROM (
              SELECT d.id,d.company_id,d.connection_state,CASE WHEN NOT d.active THEN 'DISABLED'
              WHEN a.machine_id IS NULL THEN 'UNASSIGNED' WHEN d.last_seen IS NULL THEN 'AWAITING_CONNECTION'
              WHEN TIMESTAMPDIFF(SECOND,d.last_seen,UTC_TIMESTAMP(3))>? THEN 'OFFLINE' ELSE 'ONLINE' END AS current_state
              FROM devices d JOIN companies c ON c.id=d.company_id
              LEFT JOIN device_assignments a ON a.company_id=d.company_id AND a.device_id=d.id AND a.ended_at IS NULL
              WHERE c.active
            ) states WHERE current_state<>connection_state
            """, staleSeconds);
        for (var change : changes) {
            int updated = sql.update("UPDATE devices SET connection_state=? WHERE company_id=? AND id=? AND connection_state=?",
                    change.get("current_state"), change.get("company_id"), change.get("id"), change.get("connection_state"));
            if (updated > 0) sql.update("INSERT INTO device_connections(id,company_id,device_id,state) VALUES (?,?,?,?)",
                    id(), change.get("company_id"), change.get("id"), change.get("current_state"));
        }
    }

    @GetMapping("/devices/{device}/connections")
    Object connectionLog(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                         @PathVariable String device) {
        data.member(token, company);
        data.one("SELECT id FROM devices WHERE company_id=? AND id=?", company, device);
        return sql.queryForList("""
            SELECT id,state,created_at FROM device_connections WHERE company_id=? AND device_id=?
            ORDER BY created_at DESC LIMIT 200
            """, company, device);
    }

    @Scheduled(fixedDelay = 3600000, initialDelay = 3600000)
    void retention() {
        if (retentionDays <= 0) return;
        var cutoff = Timestamp.from(Instant.now().minusSeconds(retentionDays * 86400L));
        if (cloudProject != null && rtdbEnabled) {
            sql.update("""
                DELETE FROM sensor_readings WHERE ingested_at < ? AND EXISTS (
                    SELECT 1 FROM firebase_cloud_publications p WHERE p.project_id=?
                    AND p.company_id=sensor_readings.company_id AND p.device_id=sensor_readings.device_id
                    AND p.published_through>=sensor_readings.ingested_at
                ) LIMIT 10000
                """, cutoff, cloudProject);
            return;
        }
        sql.update("""
            DELETE FROM sensor_readings WHERE (published OR ?) AND ingested_at < ? LIMIT 10000
            """, !rtdbEnabled, cutoff);
    }
}
