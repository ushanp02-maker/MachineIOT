package com.machineiot.simulator;

public final class ProtocolTest {
    public static void main(String[] args) {
        assert Protocol.setting(0, 0).equals("M1:0");
        assert Protocol.setting(1, 100).equals("M2:100");
        assert Protocol.arm(7).equals("ARM:7");
        assert Protocol.settingAck("OK:HEAT:25")[1] == 25;
        assert Protocol.settingAck("OK:HEAT:101") == null;
        assert Protocol.settingAck("OK:M1:002:99") == null;
        assert Protocol.status("STATUS:M1=0,M2=0,HEAT=0,ARMED=0,GEN=9,HEAT_BLOCKED=0").stopped();
        assert Protocol.status("STATUS:M1=0,M2=0,HEAT=0,ARMED=1,GEN=9,HEAT_BLOCKED=1").heatBlocked;
        assert Protocol.status("STATUS:M1=0,M2=0,HEAT=0,ARMED=0,GEN=4294967296,HEAT_BLOCKED=0") == null;
        try {
            Protocol.setting(2, 101);
            throw new AssertionError("Expected invalid setting");
        } catch (IllegalArgumentException expected) {
            // The command must not be sent.
        }
    }
}
