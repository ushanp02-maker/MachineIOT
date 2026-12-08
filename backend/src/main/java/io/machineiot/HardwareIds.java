package io.machineiot;

import java.util.Locale;
import java.util.regex.Pattern;

final class HardwareIds {
    private static final Pattern CANONICAL = Pattern.compile("ESP32-[A-F0-9]{12}");
    private static final Pattern STATION_MAC = Pattern.compile("(?:[A-F0-9]{2}:){5}[A-F0-9]{2}");
    private static final Pattern LEGACY = Pattern.compile("[A-F0-9]{12}");

    private HardwareIds() {}

    static String canonical(String identifier) {
        String upper = identifier.toUpperCase(Locale.ROOT);
        if (CANONICAL.matcher(upper).matches()) return upper;
        if (STATION_MAC.matcher(upper).matches()) return "ESP32-" + upper.replace(":", "");
        // The old sketch printed a little-endian uint64_t populated from the MAC bytes.
        if (LEGACY.matcher(upper).matches()) return "ESP32-" + reverseBytes(upper);
        return identifier;
    }

    static String[] aliases(String identifier) {
        String canonical = canonical(identifier);
        if (!CANONICAL.matcher(canonical).matches()) return new String[] {canonical, canonical, canonical};
        String hex = canonical.substring(6);
        String mac = String.join(":", hex.substring(0, 2), hex.substring(2, 4), hex.substring(4, 6),
                hex.substring(6, 8), hex.substring(8, 10), hex.substring(10, 12));
        return new String[] {canonical, reverseBytes(hex), mac};
    }

    private static String reverseBytes(String hex) {
        StringBuilder reversed = new StringBuilder(12);
        for (int i = 10; i >= 0; i -= 2) reversed.append(hex, i, i + 2);
        return reversed.toString();
    }
}
