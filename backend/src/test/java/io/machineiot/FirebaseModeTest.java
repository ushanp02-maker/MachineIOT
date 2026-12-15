package io.machineiot;

import java.util.Map;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class FirebaseModeTest {
    private static final String CLOUD_DATABASE = "https://coursework-machine-default-rtdb.europe-west1.firebasedatabase.app";
    private static final Map<String, String> LOCAL = Map.of(
        "FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099", "FIREBASE_DATABASE_EMULATOR_HOST", "127.0.0.1:9000");

    @Test
    void localRequiresExplicitEmulators() {
        assertDoesNotThrow(() -> App.validateFirebase("local", "demo-machineiot", "ignored", LOCAL));
        assertThrows(IllegalArgumentException.class,
                () -> App.validateFirebase("local", "demo-machineiot", "ignored", Map.of()));
        assertThrows(IllegalArgumentException.class,
                () -> App.validateFirebase("local", "coursework-machine", CLOUD_DATABASE, LOCAL));
    }

    @Test
    void cloudRejectsEmulatorVariablesAndNonFirebaseTargets() {
        assertDoesNotThrow(() -> App.validateFirebase("cloud", "coursework-machine", CLOUD_DATABASE, Map.of()));
        assertThrows(IllegalArgumentException.class,
                () -> App.validateFirebase("cloud", "coursework-machine", CLOUD_DATABASE, LOCAL));
        assertThrows(IllegalArgumentException.class,
                () -> App.validateFirebase("cloud", "demo-machineiot", CLOUD_DATABASE, Map.of()));
        assertThrows(IllegalArgumentException.class,
                () -> App.validateFirebase("cloud", "coursework-machine", "https://example.org", Map.of()));
    }
}
