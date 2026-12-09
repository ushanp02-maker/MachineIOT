package com.machineiot.simulator;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Protocol {
    static final String[] OUTPUTS = {"M1", "M2", "HEAT"};
    private static final Pattern SETTING = Pattern.compile("OK:(M1|M2|HEAT):([0-9]{1,3})");
    private static final Pattern STATUS = Pattern.compile(
            "STATUS:M1=([0-9]{1,3}),M2=([0-9]{1,3}),HEAT=([0-9]{1,3}),ARMED=([01]),GEN=([0-9]{1,10}),HEAT_BLOCKED=([01])");

    static String setting(int output, int value) {
        if (output < 0 || output >= OUTPUTS.length || value < 0 || value > 100) {
            throw new IllegalArgumentException("Invalid output setting");
        }
        return OUTPUTS[output] + ":" + value;
    }

    static String arm(long generation) {
        if (generation < 1 || generation > 0xffffffffL) throw new IllegalArgumentException("Invalid generation");
        return "ARM:" + generation;
    }

    static int[] settingAck(String line) {
        Matcher match = SETTING.matcher(line);
        if (!match.matches()) return null;
        int value = Integer.parseInt(match.group(2));
        if (value > 100) return null;
        for (int i = 0; i < OUTPUTS.length; i++) {
            if (OUTPUTS[i].equals(match.group(1))) return new int[] {i, value};
        }
        return null;
    }

    static State status(String line) {
        Matcher match = STATUS.matcher(line);
        if (!match.matches()) return null;
        int[] values = {Integer.parseInt(match.group(1)), Integer.parseInt(match.group(2)), Integer.parseInt(match.group(3))};
        long generation = Long.parseLong(match.group(5));
        for (int value : values) if (value > 100) return null;
        if (generation > 0xffffffffL) return null;
        return new State(values, match.group(4).equals("1"), generation, match.group(6).equals("1"));
    }

    static final class State {
        final int[] values;
        final boolean armed;
        final long generation;
        final boolean heatBlocked;

        State(int[] values, boolean armed, long generation, boolean heatBlocked) {
            this.values = values;
            this.armed = armed;
            this.generation = generation;
            this.heatBlocked = heatBlocked;
        }

        boolean stopped() {
            return !armed && values[0] == 0 && values[1] == 0 && values[2] == 0 && generation > 0;
        }
    }

    private Protocol() {}
}
