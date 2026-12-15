package io.machineiot;

import com.google.firebase.auth.FirebaseToken;
import java.net.http.HttpClient;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import static io.machineiot.Data.*;

@RestController
@RequestMapping("/api")
class Condition {
    private static final Logger log = LoggerFactory.getLogger(Condition.class);
    private final Data data;
    private final JdbcTemplate sql;
    private final RestClient ai;
    private final int staleSeconds;
    private final int cooldown;
    private final int calibrationMinimum;
    private final int calibrationDuration;

    Condition(Data data, @Value("${machineiot.ai}") String url, @Value("${machineiot.ai-key}") String key,
              @Value("${machineiot.stale-seconds}") int staleSeconds,
              @Value("${machineiot.alert-cooldown}") int cooldown,
              @Value("${BASELINE_MIN_SAMPLES:12}") int calibrationMinimum,
              @Value("${BASELINE_MIN_SECONDS:55}") int calibrationDuration) {
        this.data = data;
        this.sql = data.sql;
        this.staleSeconds = staleSeconds;
        this.cooldown = cooldown;
        this.calibrationMinimum = Math.max(6, calibrationMinimum);
        this.calibrationDuration = Math.max(0, calibrationDuration);
        var requestFactory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(3)).build());
        requestFactory.setReadTimeout(Duration.ofSeconds(10));
        ai = RestClient.builder().baseUrl(url).requestFactory(requestFactory)
                .defaultHeader("X-Analysis-Key", key).build();
    }

    @GetMapping("/machines/{machine}/calibrations")
    Object calibrations(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                        @PathVariable String machine) {
        data.member(token, company);
        data.machine(company, machine);
        var sessions = decoded("statistics", sql.queryForList("""
            SELECT * FROM calibration_sessions WHERE company_id=? AND machine_id=? ORDER BY started_at DESC
            """, company, machine));
        for (var session : sessions) {
            if (!"COLLECTING".equals(session.get("status"))) continue;
            var samples = calibrationReadings(company, session.get("id").toString());
            Map<String, Object> progress = new LinkedHashMap<>();
            for (var metric : Map.of("temperature", "temperatureC", "vibration", "vibrationRms", "sound", "soundRms").entrySet()) {
                var times = samples.stream().filter(sample -> !metric.getKey().equals("sound")
                        || Boolean.TRUE.equals(sample.get("synthetic"))
                        || sample.get("status") instanceof Map<?,?> status && Telemetry.ACOUSTIC_PROFILE.equals(status.get("acousticProfile")))
                        .filter(sample -> sample.get(metric.getKey()) instanceof Map<?,?> group
                        && group.get(metric.getValue()) instanceof Number)
                        .map(sample -> java.time.Instant.parse(sample.get("measuredAt").toString())).distinct().sorted().toList();
                long seconds = times.isEmpty() ? 0 : Duration.between(times.get(0), times.get(times.size() - 1)).toSeconds();
                progress.put(metric.getValue(), Map.of("count", times.size(), "seconds", seconds));
            }
            session.put("progress", progress);
            session.put("minimumSamples", calibrationMinimum);
            session.put("minimumSeconds", calibrationDuration);
        }
        return sessions;
    }

    private Optional<Map<String, Object>> baseline(String company, String machine, boolean synthetic, String mode) {
        return sql.queryForList("""
            SELECT b.id,b.mode,b.created_at,b.statistics,s.device_id
            FROM machine_baselines b JOIN calibration_sessions s ON s.id=b.id AND s.company_id=b.company_id AND s.machine_id=b.machine_id
            JOIN devices learned ON learned.id=s.device_id AND learned.company_id=s.company_id
            WHERE b.company_id=? AND b.machine_id=? AND learned.synthetic=?
            AND JSON_EXTRACT(b.statistics, '$.historical') IS NULL
            AND (?='' OR b.mode=?) ORDER BY b.created_at DESC,b.id DESC LIMIT 1
            """, company, machine, synthetic, mode, mode).stream().findFirst();
    }

    @GetMapping("/machines/{machine}/baseline")
    Object baselineSummary(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                           @PathVariable String machine) {
        data.member(token, company);
        var row = data.one("""
            SELECT m.details,a.device_id,d.synthetic FROM machines m
            LEFT JOIN device_assignments a ON a.company_id=m.company_id AND a.machine_id=m.id AND a.ended_at IS NULL
            LEFT JOIN devices d ON d.company_id=m.company_id AND d.id=a.device_id
            WHERE m.company_id=? AND m.id=? AND NOT m.archived
            """, company, machine);
        var mode = data.parse(row.get("details")).getOrDefault("baselineMode", "").toString();
        var learned = baseline(company, machine, enabled(row.get("synthetic")), mode);
        boolean learning = !sql.queryForList("""
            SELECT id FROM calibration_sessions WHERE company_id=? AND machine_id=? AND status='COLLECTING'
            """, company, machine).isEmpty();
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("state", learning ? "Learning baseline" : learned.isPresent() ? "Baseline ready" : "Not calibrated");
        learned.ifPresent(value -> {
            var maintenance = sql.queryForList("""
                SELECT r.id FROM maintenance_records r JOIN maintenance_tasks t ON t.company_id=r.company_id AND t.id=r.task_id
                WHERE r.company_id=? AND t.machine_id=? AND r.created_at>? LIMIT 1
                """, company, machine, value.get("created_at"));
            var statistics = data.parse(value.get("statistics"));
            boolean legacyAcoustic = !enabled(row.get("synthetic"))
                    && statistics.get("profiles") instanceof Map<?,?> profiles && profiles.containsKey("soundRms")
                    && !Telemetry.ACOUSTIC_PROFILE.equals(statistics.get("acousticProfile"));
            if (!learning && (legacyAcoustic || !maintenance.isEmpty() || (row.get("device_id") != null &&
                    !Objects.equals(row.get("device_id"), value.get("device_id"))))) {
                result.put("state", "Recalibration required");
            }
            result.put("mode", value.get("mode"));
            result.put("completedAt", value.get("created_at"));
            result.put("statistics", statistics);
        });
        return result;
    }

    @PostMapping("/machines/{machine}/calibrations")
    @Transactional
    Map<String,String> start(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                             @PathVariable String machine, @RequestBody Map<String,Object> body) {
        data.member(token, company, "ADMIN");
        data.one("SELECT id FROM machines WHERE company_id=? AND id=? AND NOT archived FOR UPDATE", company, machine);
        if (!sql.queryForList("""
            SELECT id FROM calibration_sessions WHERE company_id=? AND machine_id=? AND status='COLLECTING'
            """, company, machine).isEmpty()) throw error(409, "Calibration is already collecting");
        var device = data.one("""
            SELECT device_id FROM device_assignments WHERE company_id=? AND machine_id=? AND ended_at IS NULL
            """, company, machine);
        String session = id();
        sql.update("""
            INSERT INTO calibration_sessions(id,company_id,machine_id,device_id,mode,started_at,status)
            VALUES (?,?,?,?,?,UTC_TIMESTAMP(3),'COLLECTING')
            """, session, company, machine, device.get("device_id"), field(body, "mode", 80));
        data.audit(company, token.getUid(), "CALIBRATION_STARTED", session);
        return Map.of("id", session);
    }

    @PostMapping("/machines/{machine}/calibrations/historical")
    @Transactional
    Object historicalCalibration(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                                 @PathVariable String machine, @RequestParam Instant from, @RequestParam Instant to,
                                 @RequestBody Map<String, Object> body) {
        data.member(token, company, "ADMIN");
        data.machine(company, machine);
        validateArchiveRange(from, to);
        String mode = field(body, "mode", 80);
        var readings = archive(company, machine, from, to, 2001, "");
        if (readings.size() > 2000) throw error(422, "Narrow the normal-operation range to at most 2,000 readings.");
        var result = call("/baseline/historical", Map.of("readings", readings, "allowDemo", Boolean.TRUE.equals(body.get("allowDemo"))));
        var statistics = data.parse(data.json(result));
        String device = field(statistics, "deviceId", 36);
        statistics.remove("deviceId");
        statistics.put("selectionFrom", from.toString());
        statistics.put("selectionCutoff", to.toString());
        String session = id();
        sql.update("""
            INSERT INTO calibration_sessions(id,company_id,machine_id,device_id,mode,started_at,ended_at,status,statistics)
            VALUES (?,?,?,?,?,?,?,'REVIEW',?)
            """, session, company, machine, device, mode,
                Timestamp.from(Instant.parse(statistics.get("learningStart").toString())),
                Timestamp.from(Instant.parse(statistics.get("learningEnd").toString())), data.json(statistics));
        data.audit(company, token.getUid(), "HISTORICAL_CALIBRATION_READY", session);
        return Map.of("id", session);
    }

    @GetMapping("/machines/{machine}/historical-baselines")
    Object historicalBaselines(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                               @PathVariable String machine) {
        data.member(token, company);
        data.machine(company, machine);
        return decoded("statistics", sql.queryForList("""
            SELECT id,mode,created_at,statistics FROM machine_baselines
            WHERE company_id=? AND machine_id=? AND JSON_EXTRACT(statistics, '$.historical') IS NOT NULL
            ORDER BY created_at DESC,id DESC
            """, company, machine));
    }

    @GetMapping("/machines/{machine}/historical-replay")
    Object historicalReplay(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                            @PathVariable String machine, @RequestParam String baseline,
                            @RequestParam Instant from, @RequestParam Instant to,
                            @RequestParam(defaultValue="") String event) {
        data.member(token, company);
        data.machine(company, machine);
        validateArchiveRange(from, to);
        var learned = data.one("""
            SELECT b.statistics,s.device_id FROM machine_baselines b
            JOIN calibration_sessions s ON s.id=b.id AND s.company_id=b.company_id AND s.machine_id=b.machine_id
            WHERE b.company_id=? AND b.machine_id=? AND b.id=? AND JSON_EXTRACT(b.statistics, '$.historical') IS NOT NULL
            """, company, machine, baseline);
        var statistics = data.parse(learned.get("statistics"));
        var cutoff = Instant.parse(statistics.get("selectionCutoff").toString());
        if (!from.isAfter(cutoff)) throw error(400, "Start replay after the entire baseline search range.");
        var readings = archive(company, machine, from, to, 361, learned.get("device_id").toString());
        if (readings.isEmpty()) throw error(422, "No later physical readings from the baseline device were found in this range.");
        boolean truncated = readings.size() == 361;
        if (truncated) readings = readings.subList(0, 360);
        int index = 0;
        if (!event.isEmpty()) {
            while (index < readings.size() && !event.equals(readings.get(index).get("eventId"))) index++;
            if (index == readings.size()) throw error(404, "Replay observation not found in this range.");
        }
        var prefix = readings.subList(0, index + 1);
        var result = call("/analyze", Map.of("readings", prefix, "baseline", statistics));
        var timeline = readings.stream().map(row -> Map.of("eventId", row.get("eventId"), "measuredAt", row.get("measuredAt"))).toList();
        return Map.of("historical", true, "timeline", timeline, "truncated", truncated,
                "index", index, "reading", readings.get(index), "result", result);
    }

    private void validateArchiveRange(Instant from, Instant to) {
        if (!to.isAfter(from) || Duration.between(from, to).compareTo(Duration.ofDays(7)) > 0) {
            throw error(400, "Choose a forward time range of at most seven days.");
        }
    }

    private List<Map<String, Object>> archive(String company, String machine, Instant from, Instant to,
                                              int limit, String device) {
        return sql.queryForList("""
            SELECT payload FROM sensor_readings
            WHERE company_id=? AND machine_id=? AND synthetic=FALSE AND measured_at BETWEEN ? AND ?
            AND (?='' OR device_id=?)
            ORDER BY measured_at,device_id,event_id LIMIT ?
            """, company, machine, Timestamp.from(from), Timestamp.from(to), device, device, limit)
                .stream().map(row -> data.parse(row.get("payload"))).toList();
    }

    private List<Map<String, Object>> calibrationReadings(String company, String session) {
        return sql.queryForList("""
            SELECT r.payload FROM sensor_readings r JOIN calibration_sessions s
            ON s.company_id=r.company_id AND s.machine_id=r.machine_id AND s.device_id=r.device_id
            JOIN devices d ON d.company_id=s.company_id AND d.id=s.device_id
            WHERE s.company_id=? AND s.id=? AND r.measured_at>=s.started_at AND r.synthetic=d.synthetic
            ORDER BY r.measured_at DESC LIMIT 2000
            """, company, session).stream().map(r -> data.parse(r.get("payload"))).toList();
    }

    @PostMapping("/calibrations/{session}/{action}")
    @Transactional
    Object calibrationAction(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                             @PathVariable String session, @PathVariable String action) {
        data.member(token, company, "ADMIN");
        var row = data.one("SELECT * FROM calibration_sessions WHERE company_id=? AND id=? FOR UPDATE", company, session);
        String machine = row.get("machine_id").toString();
        data.machine(company, machine);
        if ("calculate".equals(action) && "COLLECTING".equals(row.get("status"))) {
            var readings = calibrationReadings(company, session);
            Map<?,?> statistics = call("/baseline", Map.of("readings", readings));
            sql.update("""
                UPDATE calibration_sessions SET status='REVIEW',statistics=?,ended_at=UTC_TIMESTAMP(3)
                WHERE company_id=? AND id=?
                """, data.json(statistics), company, session);
            return statistics;
        }
        if ("approve".equals(action) && "REVIEW".equals(row.get("status"))) {
            sql.update("INSERT INTO machine_baselines(id,company_id,machine_id,mode,statistics) VALUES (?,?,?,?,?)",
                    session, company, machine, row.get("mode"), row.get("statistics"));
            sql.update("UPDATE calibration_sessions SET status='APPROVED' WHERE company_id=? AND id=?", company, session);
            data.audit(company, token.getUid(), "BASELINE_APPROVED", session);
            return Map.of("status", "APPROVED");
        }
        if ("cancel".equals(action) && Set.of("REVIEW", "COLLECTING").contains(row.get("status"))) {
            sql.update("""
                UPDATE calibration_sessions SET status='CANCELLED',ended_at=UTC_TIMESTAMP(3) WHERE company_id=? AND id=?
                """, company, session);
            return Map.of("status", "CANCELLED");
        }
        throw error(409, "Invalid calibration transition");
    }

    @GetMapping("/predictions")
    Object predictions(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                       @RequestParam(defaultValue="") String machine) {
        data.member(token, company);
        if (!machine.isEmpty()) data.machine(company, machine);
        return decoded("result", sql.queryForList("""
            SELECT p.*,m.name FROM predictions p JOIN machines m ON m.company_id=p.company_id AND m.id=p.machine_id
            WHERE p.company_id=? AND (?='' OR p.machine_id=?) ORDER BY p.created_at DESC,p.id LIMIT 100
            """, company, machine, machine));
    }

    @GetMapping("/machines/{machine}/fault-events")
    Object faultHistory(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                        @PathVariable String machine) {
        data.member(token, company);
        data.machine(company, machine);
        return sql.queryForList("""
            SELECT id,condition_name,created_at FROM fault_events
            WHERE company_id=? AND machine_id=? ORDER BY created_at DESC,id LIMIT 100
            """, company, machine);
    }

    @PostMapping("/machines/{machine}/analyze")
    Object manual(@AuthenticationPrincipal FirebaseToken token, @RequestHeader("X-Company") String company,
                  @PathVariable String machine) {
        data.member(token, company, "ADMIN", "TECHNICIAN");
        data.machine(company, machine);
        return analyze(company, machine);
    }

    Map<?,?> analyze(String company, String machine) {
        var config = data.one("""
            SELECT m.details,a.device_id,a.started_at,d.synthetic,IFNULL(d.active,FALSE) AS active
            FROM machines m LEFT JOIN device_assignments a ON a.company_id=m.company_id AND a.machine_id=m.id AND a.ended_at IS NULL
            LEFT JOIN devices d ON d.company_id=m.company_id AND d.id=a.device_id
            WHERE m.company_id=? AND m.id=? AND NOT m.archived
            """, company, machine);
        var device = config.get("device_id");
        if (device == null || !enabled(config.get("active"))) return Map.of("condition", "Offline");
        var rows = sql.queryForList("""
            SELECT payload FROM sensor_readings WHERE company_id=? AND machine_id=? AND device_id=? AND measured_at>=?
            AND synthetic=? AND measured_at>=UTC_TIMESTAMP(3)-INTERVAL 60 MINUTE ORDER BY measured_at DESC,event_id DESC LIMIT 360
            """, company, machine, device, config.get("started_at"), enabled(config.get("synthetic")));
        if (rows.isEmpty()) return Map.of("condition", "Insufficient data");
        var readings = new ArrayList<>(rows.stream().map(row -> data.parse(row.get("payload"))).toList());
        Collections.reverse(readings);
        var current = readings.get(readings.size() - 1);
        var newest = java.time.Instant.parse(current.get("measuredAt").toString());
        if (newest.isBefore(java.time.Instant.now().minusSeconds(staleSeconds))) return Map.of("condition", "Offline");
        Map<String,Object> body = new HashMap<>();
        body.put("readings", readings);
        var details = data.parse(config.get("details"));
        body.put("thresholds", details.getOrDefault("thresholds", Map.of()));
        String mode = details.getOrDefault("baselineMode", "").toString();
        baseline(company, machine, enabled(config.get("synthetic")), mode)
                .ifPresent(row -> body.put("baseline", data.parse(row.get("statistics"))));
        Map<?,?> result = call("/analyze", body);
        String prediction = id();
        sql.update("INSERT INTO predictions(id,company_id,machine_id,result) VALUES (?,?,?,?)",
                prediction, company, machine, data.json(result));
        String condition = result.get("condition").toString();
        if (Set.of("Inspection recommended", "Warning", "Critical").contains(condition)) {
            sql.update("""
                INSERT INTO fault_events(id,prediction_id,company_id,machine_id,condition_name) VALUES (?,?,?,?,?)
                """, id(), prediction, company, machine, condition);
        }
        if (result.get("evidence") instanceof Map<?,?> evidence) {
            for (String metric : List.of("temperatureC", "vibrationRms", "soundRms")) {
                if (!(evidence.get(metric) instanceof Map<?,?> detail)) continue;
                if (Boolean.TRUE.equals(detail.get("thresholdExceeded"))) {
                    alert(company, machine, "Threshold exceeded: " + metric,
                            Boolean.TRUE.equals(detail.get("persistent")) ? "CRITICAL" : "WARNING", detail);
                }
            }
        }
        if (result.get("faultRisk") instanceof Map<?,?> risk && risk.get("window") != null) {
            alert(company, machine, "Experimental deterioration window", "WARNING", risk);
        }
        return result;
    }

    @Scheduled(fixedDelay = 30000, initialDelay = 10000)
    void monitor() {
        var devices = sql.queryForList("""
            SELECT d.id,d.company_id,d.status,a.machine_id,TIMESTAMPDIFF(SECOND,d.last_seen,UTC_TIMESTAMP(3)) AS age
            FROM devices d JOIN companies c ON c.id=d.company_id JOIN device_assignments a
            ON a.company_id=d.company_id AND a.device_id=d.id AND a.ended_at IS NULL
            WHERE c.active AND d.active AND d.last_seen IS NOT NULL
            """);
        for (var device : devices) {
            String company = device.get("company_id").toString();
            String deviceId = device.get("id").toString();
            String machine = device.get("machine_id").toString();
            if (((Number) device.get("age")).intValue() > staleSeconds) {
                alert(company, deviceId, "Device offline", "WARNING", Map.of("machineId", machine));
                continue;
            }
            var status = data.parse(device.get("status"));
            if (status.get("battery") instanceof Number battery && battery.doubleValue() < 15) {
                alert(company, deviceId, "Low battery", "WARNING", Map.of("battery", battery));
            }
            try { analyze(company, machine); }
            catch (RuntimeException failure) { log.warn("Analysis failed for machine {} ({})", machine, failure.getClass().getSimpleName()); }
        }
        sql.queryForList("""
            SELECT t.id,t.company_id,t.title,t.due_date FROM maintenance_tasks t JOIN companies c ON c.id=t.company_id
            WHERE c.active AND t.status<>'COMPLETED' AND t.due_date<=UTC_DATE()+INTERVAL 1 DAY
            """).forEach(task -> alert(task.get("company_id").toString(), task.get("id").toString(),
                "Maintenance due", "WARNING", Map.of("title", task.get("title"), "dueDate", task.get("due_date")), 86400));
    }

    private void alert(String company, String resource, String kind, String severity, Map<?,?> evidence) {
        alert(company, resource, kind, severity, evidence, cooldown);
    }

    private synchronized void alert(String company, String resource, String kind, String severity, Map<?,?> evidence,
                                    int seconds) {
        sql.update("""
            INSERT INTO notifications(id,company_id,resource_id,kind,severity,evidence)
            SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE company_id=? AND resource_id=?
            AND kind=? AND (NOT resolved OR TIMESTAMPDIFF(SECOND,created_at,UTC_TIMESTAMP(3))<?))
            """, id(), company, resource, kind, severity, data.json(evidence), company, resource, kind, seconds);
    }

    @SuppressWarnings("unchecked")
    private Map<?,?> call(String endpoint, Object body) {
        try {
            return ai.post().uri(endpoint).contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                    .body(body).retrieve().body(Map.class);
        } catch (RestClientResponseException error) {
            if (error.getStatusCode().value() == 422) {
                var detail = data.parse(error.getResponseBodyAsString()).get("detail");
                throw Data.error(422, detail instanceof String message ? message : "Calibration samples could not be accepted");
            }
            throw Data.error(503, "Analysis service unavailable");
        } catch (org.springframework.web.client.RestClientException error) {
            throw Data.error(503, "Analysis service unavailable");
        }
    }

    List<Map<String,Object>> decoded(String key, List<Map<String,Object>> rows) {
        for (var row : rows) if (row.get(key) != null) row.put(key, data.parse(row.get(key)));
        return rows;
    }
}
