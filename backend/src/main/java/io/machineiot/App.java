package io.machineiot;

import com.google.auth.oauth2.AccessToken;
import com.google.auth.oauth2.GoogleCredentials;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.database.FirebaseDatabase;
import java.io.IOException;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;

@SpringBootApplication(exclude = org.springframework.boot.autoconfigure.security.servlet.UserDetailsServiceAutoConfiguration.class)
@EnableScheduling
public class App {
    public static void main(String[] args) {
        SpringApplication.run(App.class, args);
    }

    @Bean(destroyMethod = "delete")
    FirebaseApp firebase(@Value("${machineiot.firebase-mode}") String mode,
                         @Value("${machineiot.project}") String project,
                         @Value("${machineiot.database}") String database) throws IOException {
        validateFirebase(mode, project, database, System.getenv());
        GoogleCredentials credentials = "local".equals(mode)
                ? GoogleCredentials.create(new AccessToken("owner", Date.from(Instant.now().plusSeconds(86400 * 365))))
                : GoogleCredentials.getApplicationDefault();
        return FirebaseApp.initializeApp(FirebaseOptions.builder().setProjectId(project)
                .setDatabaseUrl(database).setCredentials(credentials).build());
    }

    static void validateFirebase(String mode, String project, String database, java.util.Map<String, String> environment) {
        boolean authEmulator = environment.containsKey("FIREBASE_AUTH_EMULATOR_HOST");
        boolean databaseEmulator = environment.containsKey("FIREBASE_DATABASE_EMULATOR_HOST");
        if ("local".equals(mode)) {
            if (!project.matches("demo-[a-z0-9-]+") || !authEmulator
                    || environment.get("FIREBASE_AUTH_EMULATOR_HOST").isBlank()
                    || (databaseEmulator && environment.get("FIREBASE_DATABASE_EMULATOR_HOST").isBlank())
                    || (!databaseEmulator && !"false".equalsIgnoreCase(environment.get("RTDB_ENABLED")))) {
                throw new IllegalArgumentException("Local Firebase requires a demo project and explicit emulator hosts");
            }
        } else if (!"cloud".equals(mode)) {
            throw new IllegalArgumentException("FIREBASE_MODE must be local or cloud");
        } else if (!project.matches("[a-z][a-z0-9-]{4,28}[a-z0-9]") || project.startsWith("demo-")
                || authEmulator || databaseEmulator
                || !database.matches("https://[a-z0-9-]+(?:[.][a-z0-9-]+)?[.](?:firebaseio[.]com|firebasedatabase[.]app)/?")) {
            throw new IllegalArgumentException("Cloud Firebase requires a real project, HTTPS database URL and no emulator variables");
        }
    }

    @Bean
    FirebaseAuth auth(FirebaseApp app, @Value("${machineiot.firebase-mode}") String mode)
            throws com.google.firebase.auth.FirebaseAuthException {
        FirebaseAuth auth = FirebaseAuth.getInstance(app);
        if ("cloud".equals(mode)) auth.listUsers(null, 1);
        return auth;
    }

    @Bean
    FirebaseDatabase realtime(FirebaseApp app, @Value("${machineiot.firebase-mode}") String mode) throws Exception {
        FirebaseDatabase database = FirebaseDatabase.getInstance(app);
        if ("cloud".equals(mode)) {
            var ready = new java.util.concurrent.CompletableFuture<Void>();
            var probe = database.getReference("_machineiot_connection_check");
            var listener = new com.google.firebase.database.ValueEventListener() {
                @Override public void onDataChange(com.google.firebase.database.DataSnapshot snapshot) {
                    ready.complete(null);
                }
                @Override public void onCancelled(com.google.firebase.database.DatabaseError error) {
                    ready.completeExceptionally(error.toException());
                }
            };
            probe.addListenerForSingleValueEvent(listener);
            try {
                ready.get(15, java.util.concurrent.TimeUnit.SECONDS);
            } finally {
                probe.removeEventListener(listener);
            }
        }
        return database;
    }

    @Bean
    org.springframework.boot.web.servlet.FilterRegistrationBean<Identity> identityRegistration(Identity identity) {
        var bean = new org.springframework.boot.web.servlet.FilterRegistrationBean<>(identity);
        bean.setEnabled(false);
        return bean;
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http, Identity identity,
                                 @Value("${machineiot.origin}") String origin) throws Exception {
        return http.csrf(csrf -> csrf.disable())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .cors(cors -> cors.configurationSource(request -> {
                    CorsConfiguration config = new CorsConfiguration();
                    config.setAllowedOrigins(List.of(origin));
                    config.setAllowedMethods(List.of("GET", "POST", "PATCH", "DELETE", "OPTIONS"));
                    config.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-Company"));
                    return config;
                }))
                .addFilterBefore(identity, org.springframework.security.web.authentication.AnonymousAuthenticationFilter.class)
                .authorizeHttpRequests(a -> a.requestMatchers("/api/health", "/api/iot/**", "/error").permitAll()
                        .anyRequest().authenticated())
                .exceptionHandling(e -> e.authenticationEntryPoint((request, response, exception) ->
                        response.sendError(401, "Firebase ID token required")))
                .build();
    }
}
