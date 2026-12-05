package io.machineiot;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.firebase.auth.FirebaseToken;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
class Data {
    final JdbcTemplate sql;
    final ObjectMapper mapper;
    Data(JdbcTemplate sql, ObjectMapper mapper) { this.sql = sql; this.mapper = mapper; }

    static String id() { return UUID.randomUUID().toString(); }

    static boolean enabled(Object value) {
        return Boolean.TRUE.equals(value) || value instanceof Number number && number.intValue() != 0;
    }

    static String secret() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String digest(String secret) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(secret.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static String field(Map<String, ?> input, String field, int max) {
        if (input.get(field) instanceof String value && !value.isBlank() && value.length() <= max) {
            return value.strip();
        }
        throw error(400, "Invalid " + field);
    }

    static ResponseStatusException error(int code, String message) {
        return new ResponseStatusException(HttpStatus.valueOf(code), message);
    }

    String json(Object value) {
        try { return mapper.writeValueAsString(value); }
        catch (Exception e) { throw error(400, "Invalid JSON"); }
    }

    Map<String, Object> parse(Object value) {
        try { return mapper.readValue(value.toString(), new TypeReference<>() {}); }
        catch (Exception e) { throw new IllegalStateException("Cannot read persisted JSON", e); }
    }

    Map<String, Object> one(String query, Object... args) {
        return sql.queryForList(query, args).stream().findFirst().orElseThrow(() -> error(404, "Resource not found"));
    }

    String member(FirebaseToken token, String company, String... roles) {
        var entries = sql.queryForList("""
            SELECT m.role FROM company_memberships m JOIN companies c ON c.id=m.company_id
            JOIN users u ON u.uid=m.uid WHERE m.uid=? AND m.company_id=? AND u.active AND m.active AND c.active
            """, token.getUid(), company);
        if (entries.isEmpty()) throw error(403, "Company membership required");
        String role = entries.get(0).get("role").toString();
        if (roles.length > 0 && !List.of(roles).contains(role)) throw error(403, "Permission required");
        return role;
    }

    void platform(FirebaseToken token) {
        if (sql.queryForList("SELECT uid FROM users WHERE uid=? AND active AND platform_admin", token.getUid()).isEmpty()) {
            throw error(403, "Platform permission required");
        }
    }

    void machine(String company, String machine) {
        one("SELECT id FROM machines WHERE company_id=? AND id=? AND NOT archived", company, machine);
    }

    void audit(String company, String actor, String action, String resource) {
        sql.update("INSERT INTO audit_logs(id,company_id,actor,action,resource_id) VALUES (?,?,?,?,?)",
                id(), company, actor, action, resource);
    }
}
