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

    @Bean
    FirebaseApp firebase(@Value("${machineiot.project}") String project,
                         @Value("${machineiot.database}") String database) throws IOException {
        boolean authEmulator = System.getenv("FIREBASE_AUTH_EMULATOR_HOST") != null;
        boolean databaseEmulator = System.getenv("FIREBASE_DATABASE_EMULATOR_HOST") != null;
        if (!project.startsWith("demo-") && (authEmulator || databaseEmulator)) {
            throw new IllegalArgumentException("Firebase emulators require a demo project");
        }
        boolean emulator = project.startsWith("demo-") && authEmulator;
        GoogleCredentials credentials = emulator
                ? GoogleCredentials.create(new AccessToken("owner", Date.from(Instant.now().plusSeconds(86400 * 365))))
                : GoogleCredentials.getApplicationDefault();
        return FirebaseApp.initializeApp(FirebaseOptions.builder().setProjectId(project)
                .setDatabaseUrl(database).setCredentials(credentials).build());
    }

    @Bean FirebaseAuth auth(FirebaseApp app) { return FirebaseAuth.getInstance(app); }

    @Bean
    FirebaseDatabase realtime(FirebaseApp app) {
        String host = System.getenv("FIREBASE_DATABASE_EMULATOR_HOST");
        if (host != null) {
            return FirebaseDatabase.getInstance(app, "http://" + host + "?ns=" + app.getOptions().getProjectId() + "-default-rtdb");
        }
        return FirebaseDatabase.getInstance(app);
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
