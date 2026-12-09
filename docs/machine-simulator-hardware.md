# Arduino machine simulator wiring and bench checks

Disconnect the 12 V supply and USB before wiring. Provide a physical switch that removes actuator power, appropriate branch fusing near the supply, insulated current-rated wiring and connectors, guarded motor parts, and independent thermal protection. Use a suitably sized heatsink with mechanical mounting and thermal interface material on the Peltier hot side. Fit a correctly rated hardware thermostat or thermal cutoff that interrupts Peltier power independently of the Uno and MOSFET.

## Pin connections

| Uno pin | Connection |
| --- | --- |
| D2 (SoftwareSerial RX) | Bluetooth TXD |
| D3 (SoftwareSerial TX) | Bluetooth RXD through the divider described below |
| D5 / D6 | L298N ENA / ENB, respectively, with both enable jumpers removed |
| D7 / D8 | L298N IN1 / IN2 |
| D9 / D10 | L298N IN3 / IN4 |
| D11 | IRLZ44N gate through 220 Ω |
| D4 | Optional normally-closed thermal contact to GND, enabled in the sketch only when installed |
| D0 / D1 | Reserved for USB upload and Serial Monitor |
| GND | Common signal and power ground |

Connect D3 through **1 kΩ** to the Bluetooth RXD node. Connect that node through **2 kΩ** to ground. Connect Bluetooth TXD directly to D2. Connect the module ground to the Uno ground. A compatible regulated breakout may take 5 V at VCC. Confirm the breakout rating before connecting a bare radio module.

Connect motor 1 to L298N OUT1/OUT2 and motor 2 to OUT3/OUT4. Remove the onboard **5 V regulator-enable** jumper before supplying regulated external 5 V logic to the driver. Check your board's silkscreen and pin directions. Use 10 kΩ pull-downs on ENA and ENB so the driver stays off while Uno pins are high impedance. Verify unloaded direction and swap the motor leads if necessary.

## Actuator power

- Power the Uno from USB initially. The 12 V supply powers the actuator branches. Keep motor and Peltier load currents out of the Uno's ground traces and USB cable. Join their return paths and the Uno signal ground at a common supply reference.
- Feed the L298N motor-supply input from the LM2596 buck converter. Measure and set its output with the motors disconnected first. Account for the driver voltage drop and verify each motor remains within its 3–6 V rating. Check the converter and driver against expected starting and stall currents. Verify the driver board has the required flyback diodes.
- Connect fused +12 V through the independent physical disconnect and thermal protection to the Peltier positive terminal. Connect the Peltier negative terminal to the IRLZ44N drain and its source to common ground. Place **10 kΩ** from gate to source. Check pinout, MOSFET temperature, current rating, and wiring before use.

PWM duty controls applied heating power. The simulator has no temperature sensor in this configuration. Arduino time limits, watchdog and the optional D4 software cutoff provide additional shutdown paths. The hardware thermal interruption must function if the Uno freezes or the MOSFET fails closed.

## Upload, pair and verify

1. Leave the actuator supply off. Open and upload the [Uno sketch](../firmware/machine-simulator/README.md). Check the Serial Monitor at 115200 baud for the disarmed startup message. Build and install the [Android APK](../simulator-controller/README.md).
2. Pair the Bluetooth module in Android settings, connect from the app, then verify the initial STOP acknowledgement and three confirmed zero settings. Tap **Enable outputs** only when ready.
3. Apply actuator power with the Peltier branch disconnected. Set motor 1 to a low speed while motor 2 stays at zero, then stop it. Repeat with motor 2. Confirm direction, ramp and current. Use the physical disconnect if anything unexpected occurs.
4. With the hardware thermal protection and heatsink fitted and checked, connect the Peltier branch. Use a low duty cycle and independent thermometer/current measurement. Verify the cap and timed shutoff, then select Peltier off and wait for cooldown. Stay with the bench during operation.
5. Verify **EMERGENCY STOP** sets both motors and Peltier off immediately and requires explicit rearming. Test loss of Bluetooth by interrupting the link without a normal disconnect and verify the Arduino cuts outputs within about three seconds of the last accepted command. Check that reconnecting, app backgrounding, and a power cycle leave all outputs disabled until explicit enablement.

The Android device communicates only with the Arduino. The separate monitoring ESP32 receives physical signals through its own sensors. Actual Bluetooth, motor, thermal and electrical bench checks are required before operation.
