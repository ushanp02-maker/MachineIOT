# MachineIOT Arduino Uno simulator

This sketch controls the independent physical simulator through a paired HC-05 or HC-06 Bluetooth serial module. The ESP32 monitor and MachineIOT backend have no link to the simulator. Start with the actuator supply disconnected and follow the [wiring and bench guide](../../docs/machine-simulator-hardware.md).

## Compile and upload

Open `machine-simulator.ino` in Arduino IDE, install **Arduino AVR Boards** in Boards Manager, and select **Arduino Uno** and the USB COM port. Click **Verify**, then **Upload**. Open Serial Monitor at **115200 baud**. SoftwareSerial uses D2/D3 at **9600 baud** by default. Match `BLUETOOTH_BAUD` to the module's data-mode baud rate if it differs.

The sketch boots disarmed and sets the motor enables and MOSFET pin low. After connecting, the controller sends `STOP` and `STATUS`. A readback of zero settings and disarmed state makes the **Enable outputs** action available. Each stop advances a generation number. The operator must request a new status and explicitly arm with the current generation to run anything.

## Serial protocol

Send ASCII commands terminated by LF. CRLF is accepted.

| Command | Response / behavior |
| --- | --- |
| `STOP` | `OK:STOP`. Immediately sets all PWM outputs to zero and disarms. |
| `STATUS` | `STATUS:M1=0,M2=0,HEAT=0,ARMED=0,GEN=1,HEAT_BLOCKED=0` (example). Reports confirmed settings and the current arm generation. |
| `ARM:1` | `OK:ARM` when the generation matches and the thermal input is safe. |
| `M1:50`, `M2:75` | `OK:M1:50`, `OK:M2:75`. Reports the accepted setting. Actual motor PWM ramps up to that setting. |
| `HEAT:30` | `OK:HEAT:25` under the default 25% cap. A locked or cooling output acknowledges its current setting. |
| `PING` | `PONG`. Send every second. |
| Malformed or out-of-range command | `ERROR:INVALID_COMMAND` or `ERROR:INVALID_VALUE`. |
| Setting while disarmed | `ERROR:DISARMED`. An invalid arm request returns `ERROR:ARM_REJECTED`. |

Three seconds without a valid heartbeat or accepted control command triggers `EVENT:WATCHDOG` and disarms all outputs. Heating is limited to 25% and 15 seconds of uninterrupted operation by default. Repeated nonzero heat requests do not extend the run. Each heating stop starts a 10-second cooldown. After `EVENT:HEAT_TIMEOUT`, send `HEAT:0` using **Peltier off**, wait for cooldown, and make a deliberate new request. These constants are in `Simulator.h`. Heating power is an open-loop PWM setting.

The optional D4 normally-closed thermal contact enables software cutoff when `USE_THERMAL_INTERLOCK` is set to `true`. An open contact disarms the simulator and emits `EVENT:THERMAL`. Keep the separate hardware thermal interruption and physical disconnect in place.

## Host verification

From this directory on a system with a C++ compiler:

```sh
g++ -std=c++11 -Wall -Wextra -Werror -I. tests/test_simulator.cpp -o /tmp/machineiot-simulator-test
/tmp/machineiot-simulator-test
```
