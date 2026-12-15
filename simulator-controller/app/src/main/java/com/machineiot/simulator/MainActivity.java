package com.machineiot.simulator;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.SeekBar;
import android.widget.Spinner;
import android.widget.TextView;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;

public final class MainActivity extends Activity implements BluetoothLink.Listener {
    private enum Mode { OFFLINE, CONNECTING, STOPPING, VERIFYING, SAFE, ARMING, ARMED }
    private static final int CONNECT_PERMISSION = 10;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final SeekBar[] sliders = new SeekBar[3];
    private final TextView[] confirmed = new TextView[3];
    private final Button[] off = new Button[3];
    private final Runnable[] delayed = new Runnable[3];
    private final int[] requested = {-1, -1, -1};
    private final boolean[] dragging = new boolean[3];
    private final List<BluetoothDevice> devices = new ArrayList<>();
    private Mode mode = Mode.OFFLINE;
    private BluetoothAdapter adapter;
    private BluetoothLink link;
    private Spinner selector;
    private Button connect, disconnect, arm;
    private TextView connection, stopNotice, heatNotice;
    private String deviceName = "";
    private String waiting;
    private long transactionAt, lastPing, lastStatus, generation, stopAt, lastStop;
    private int valueSent;
    private boolean background, closing;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.activity_main);
        if (Build.VERSION.SDK_INT >= 35) {
            findViewById(R.id.screen).setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        BluetoothManager manager = getSystemService(BluetoothManager.class);
        adapter = manager == null ? null : manager.getAdapter();
        selector = findViewById(R.id.devices);
        connection = findViewById(R.id.connection);
        stopNotice = findViewById(R.id.stopNotice);
        heatNotice = findViewById(R.id.heatNotice);
        connect = findViewById(R.id.connect);
        disconnect = findViewById(R.id.disconnect);
        arm = findViewById(R.id.arm);
        int[] sliderIds = {R.id.motor1, R.id.motor2, R.id.heat};
        int[] textIds = {R.id.motor1Value, R.id.motor2Value, R.id.heatValue};
        int[] offIds = {R.id.motor1Off, R.id.motor2Off, R.id.heatOff};
        for (int i = 0; i < 3; ++i) {
            final int index = i;
            sliders[i] = findViewById(sliderIds[i]);
            confirmed[i] = findViewById(textIds[i]);
            off[i] = findViewById(offIds[i]);
            delayed[i] = () -> queueSetting(index, sliders[index].getProgress());
            off[i].setOnClickListener(view -> {
                main.removeCallbacks(delayed[index]);
                sliders[index].setProgress(0);
                queueSetting(index, 0);
            });
            sliders[i].setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
                public void onProgressChanged(SeekBar bar, int value, boolean fromUser) {
                    if (!fromUser) return;
                    main.removeCallbacks(delayed[index]);
                    main.postDelayed(delayed[index], 150);
                }
                public void onStartTrackingTouch(SeekBar bar) { dragging[index] = true; }
                public void onStopTrackingTouch(SeekBar bar) {
                    dragging[index] = false;
                    main.removeCallbacks(delayed[index]);
                    queueSetting(index, bar.getProgress());
                }
            });
        }
        connect.setOnClickListener(view -> connectSelected());
        disconnect.setOnClickListener(view -> beginStop(true));
        arm.setOnClickListener(view -> {
            if (mode != Mode.SAFE || waiting != null) return;
            mode = Mode.ARMING;
            transmit(Protocol.arm(generation));
            render();
        });
        findViewById(R.id.stop).setOnClickListener(view -> beginStop(false));
        findViewById(R.id.pairSettings).setOnClickListener(view ->
                startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)));
        render();
        refreshDevices(true);
    }

    @Override protected void onResume() {
        super.onResume();
        background = false;
        if (mode == Mode.OFFLINE) refreshDevices(false);
    }

    @Override protected void onStop() {
        background = true;
        if (link != null) beginStop(true);
        super.onStop();
    }

    private boolean permitted() {
        return Build.VERSION.SDK_INT < 31 || checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)
                == PackageManager.PERMISSION_GRANTED;
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == CONNECT_PERMISSION) refreshDevices(false);
    }

    private void refreshDevices(boolean ask) {
        devices.clear();
        List<String> labels = new ArrayList<>();
        if (adapter == null) connection.setText("Bluetooth Classic is unavailable.");
        else if (!permitted()) {
            connection.setText("Bluetooth permission is required to connect. Grant it in Android settings.");
            if (ask) requestPermissions(new String[] {Manifest.permission.BLUETOOTH_CONNECT}, CONNECT_PERMISSION);
        } else {
            try {
                if (!adapter.isEnabled()) connection.setText("Bluetooth is disabled. Turn it on in Bluetooth settings.");
                else {
                    devices.addAll(adapter.getBondedDevices());
                    devices.sort(Comparator.comparing(this::name));
                    for (BluetoothDevice device : devices) labels.add(name(device));
                    connection.setText(devices.isEmpty() ? "Pair your serial module in Bluetooth settings." : "Disconnected");
                }
            } catch (SecurityException exception) {
                connection.setText("Bluetooth permission was revoked.");
            }
        }
        ArrayAdapter<String> items = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, labels);
        items.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        selector.setAdapter(items);
        render();
    }

    private String name(BluetoothDevice device) {
        String label = device.getName();
        return label == null || label.isEmpty() ? "Unnamed Bluetooth device" : label;
    }

    private void connectSelected() {
        if (mode != Mode.OFFLINE || !permitted() || adapter == null) return;
        int selected = selector.getSelectedItemPosition();
        if (selected < 0 || selected >= devices.size()) return;
        try {
            if (!adapter.isEnabled()) { refreshDevices(false); return; }
            BluetoothDevice device = devices.get(selected);
            deviceName = name(device);
            link = new BluetoothLink(device, main, this);
        } catch (IOException | SecurityException error) {
            connection.setText("Could not open the Bluetooth connection.");
            return;
        }
        closing = false;
        zero();
        stopNotice.setText("");
        connection.setText("Connecting to " + deviceName + "…");
        mode = Mode.CONNECTING;
        transactionAt = now();
        render();
        link.start();
        main.removeCallbacks(pump);
        main.post(pump);
    }

    @Override public void connected(BluetoothLink source) {
        if (source != link) return;
        connection.setText("Connected to " + deviceName + " · verifying safe startup");
        mode = Mode.VERIFYING;
        beginStop(background);
    }

    @Override public void disconnected(BluetoothLink source) {
        if (source != link) return;
        if (mode == Mode.STOPPING) stopNotice.setText("Stop acknowledgement unavailable. The Arduino watchdog will shut down outputs.");
        boolean connecting = mode == Mode.CONNECTING;
        link = null;
        waiting = null;
        mode = Mode.OFFLINE;
        zero();
        render();
        connection.setText(connecting ? "Could not connect to " + deviceName + ". Check that the paired module is powered and available."
                : "Disconnected from " + deviceName);
    }

    private static long now() { return SystemClock.elapsedRealtime(); }

    private void transmit(String command) {
        waiting = command;
        transactionAt = now();
        link.send(command, false);
    }

    private void beginStop(boolean disconnectAfter) {
        zero();
        if (link == null || mode == Mode.CONNECTING) {
            stopNotice.setText("STOP could not be delivered. The Arduino watchdog shuts down outputs when communication is lost.");
            if (link != null) link.close();
            return;
        }
        closing |= disconnectAfter;
        mode = Mode.STOPPING;
        connection.setText("Connected to " + deviceName + " · stopping outputs");
        waiting = null;
        stopAt = lastStop = now();
        stopNotice.setText("STOP sent. Waiting for acknowledgement…");
        link.send("STOP", true);
        render();
    }

    private void queueSetting(int index, int value) {
        if (mode == Mode.ARMED) requested[index] = value;
    }

    private final Runnable pump = new Runnable() {
        @Override public void run() {
            if (link == null) return;
            long time = now();
            if (mode == Mode.CONNECTING && time - transactionAt >= 10000) link.close();
            else if (mode == Mode.STOPPING) {
                if (time - stopAt >= 1500) link.close();
                else if (time - lastStop >= 250) {
                    lastStop = time;
                    link.send("STOP", true);
                }
            } else if (waiting != null && time - transactionAt >= 1400) {
                stopNotice.setText("The Arduino stopped responding. Attempting STOP.");
                beginStop(true);
            } else if (waiting == null && (mode == Mode.SAFE || mode == Mode.ARMED)) {
                if (time - lastPing >= 1000) {
                    lastPing = time;
                    transmit("PING");
                } else if (time - lastStatus >= 2000) {
                    lastStatus = time;
                    transmit("STATUS");
                } else if (mode == Mode.ARMED) {
                    for (int i = 0; i < 3; i++) {
                        if (requested[i] < 0) continue;
                        valueSent = requested[i];
                        requested[i] = -1;
                        transmit(Protocol.setting(i, valueSent));
                        break;
                    }
                }
            }
            main.postDelayed(this, 55);
        }
    };

    @Override public void received(BluetoothLink source, String line) {
        if (source != link) return;
        if (line.equals("OK:STOP")) {
            if (mode != Mode.STOPPING) return;
            stopNotice.setText("STOP acknowledged. All outputs disabled.");
            for (int i = 0; i < 3; i++) setConfirmed(i, 0);
            if (closing) {
                mode = Mode.SAFE;
                source.close();
            } else {
                mode = Mode.VERIFYING;
                transmit("STATUS");
            }
        } else if (line.equals("EVENT:WATCHDOG") || line.equals("EVENT:THERMAL")) {
            beginStop(false);
            stopNotice.setText("Arduino safety shutdown. Waiting for STOP confirmation.");
        } else if (line.equals("EVENT:HEAT_TIMEOUT")) {
            requested[2] = -1;
            main.removeCallbacks(delayed[2]);
            setConfirmed(2, 0);
            sliders[2].setProgress(0);
            heatNotice.setText("Heating timed out. Select Peltier off to clear the lock, then wait for cooldown.");
        } else if (line.equals("PONG") && "PING".equals(waiting)) {
            waiting = null;
        } else if (line.equals("OK:ARM") && mode == Mode.ARMING) {
            mode = Mode.ARMED;
            waiting = null;
            connection.setText("Connected to " + deviceName + " · outputs enabled");
            stopNotice.setText("Outputs enabled. Settings start at zero.");
        } else if (line.startsWith("ERROR:") && waiting != null) {
            if (mode == Mode.ARMING) mode = Mode.SAFE;
            waiting = null;
            stopNotice.setText("Arduino rejected the command · " + line.substring(6));
            if (line.equals("ERROR:DISARMED")) beginStop(false);
        } else if (mode != Mode.STOPPING && waiting != null) {
            Protocol.State state = Protocol.status(line);
            int[] ack = Protocol.settingAck(line);
            if (state != null && "STATUS".equals(waiting)) {
                waiting = null;
                generation = state.generation;
                if (mode == Mode.VERIFYING) {
                    if (!state.stopped()) { beginStop(true); return; }
                    mode = Mode.SAFE;
                    connection.setText("Connected to " + deviceName + " · outputs disabled");
                } else if (mode == Mode.ARMED && !state.armed) {
                    beginStop(false);
                    return;
                }
                for (int i = 0; i < 3; i++) setConfirmed(i, state.values[i]);
                heatNotice.setText(state.heatBlocked ? "Heating is locked or cooling down. Select Peltier off before retrying."
                        : "Firmware limits heating power and run time.");
            } else if (ack != null && mode == Mode.ARMED && waiting.startsWith(Protocol.OUTPUTS[ack[0]] + ":")) {
                waiting = null;
                setConfirmed(ack[0], ack[1]);
                if (!dragging[ack[0]] && requested[ack[0]] < 0 && sliders[ack[0]].getProgress() == valueSent) {
                    sliders[ack[0]].setProgress(ack[1]);
                }
                if (ack[0] == 2 && ack[1] < valueSent) heatNotice.setText("Heating request limited by the Arduino.");
            }
        }
        render();
    }

    private void setConfirmed(int index, int value) {
        confirmed[index].setText(value + "% confirmed setting");
    }

    private void zero() {
        Arrays.fill(requested, -1);
        Arrays.fill(dragging, false);
        for (int i = 0; i < 3; i++) {
            main.removeCallbacks(delayed[i]);
            sliders[i].setProgress(0);
            confirmed[i].setText("Setting unconfirmed");
        }
    }

    private void render() {
        boolean armed = mode == Mode.ARMED && !background && !closing;
        for (int i = 0; i < 3; i++) {
            sliders[i].setEnabled(armed);
            off[i].setEnabled(armed);
        }
        connect.setEnabled(mode == Mode.OFFLINE && !devices.isEmpty());
        selector.setEnabled(mode == Mode.OFFLINE);
        disconnect.setEnabled(link != null);
        arm.setEnabled(mode == Mode.SAFE && waiting == null && !background && !closing);
    }
}
