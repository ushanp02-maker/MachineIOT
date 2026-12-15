package io.machineiot;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;

class HardwareIdsTest {
    @Test
    void stationMacAndLegacyEfuseWordIdentifyTheSameBoard() {
        String canonical = "ESP32-0123456789AB";
        assertEquals(canonical, HardwareIds.canonical("01:23:45:67:89:ab"));
        assertEquals(canonical, HardwareIds.canonical("esp32-0123456789ab"));
        assertEquals(canonical, HardwareIds.canonical("ab8967452301"));
        assertArrayEquals(new String[]{canonical, "AB8967452301", "01:23:45:67:89:AB"},
                HardwareIds.aliases(canonical));
    }

    @Test
    void leavesPreviouslyRegisteredNonMacIdentifiersUnchanged() {
        assertEquals("demo-device", HardwareIds.canonical("demo-device"));
        assertEquals("vendor-serial-123", HardwareIds.canonical("vendor-serial-123"));
    }
}
