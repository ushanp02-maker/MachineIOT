package com.machineiot.simulator;

import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.os.Handler;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class BluetoothLink {
    interface Listener {
        void connected(BluetoothLink link);
        void received(BluetoothLink link, String line);
        void disconnected(BluetoothLink link);
    }

    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb");
    private final BluetoothSocket socket;
    private final Handler main;
    private final Listener listener;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private volatile boolean closed;
    private volatile int generation;

    BluetoothLink(BluetoothDevice device, Handler main, Listener listener) throws IOException {
        socket = device.createRfcommSocketToServiceRecord(SPP);
        this.main = main;
        this.listener = listener;
    }

    void start() {
        new Thread(() -> {
            try {
                socket.connect();
                if (closed) return;
                main.post(() -> listener.connected(this));
                InputStream input = socket.getInputStream();
                StringBuilder line = new StringBuilder(96);
                boolean invalid = false;
                for (int value; !closed && (value = input.read()) != -1;) {
                    if (value == '\n') {
                        if (!invalid && line.length() > 0) {
                            String reply = line.toString();
                            main.post(() -> listener.received(this, reply));
                        }
                        line.setLength(0);
                        invalid = false;
                    } else if (value != '\r') {
                        if (value < 32 || value > 126 || line.length() >= 96) invalid = true;
                        else if (!invalid) line.append((char) value);
                    }
                }
            } catch (IOException | SecurityException ignored) {
                // A failed link is reported through the same shutdown path as EOF.
            } finally {
                close();
            }
        }, "simulator-bluetooth-reader").start();
    }

    void send(String command, boolean stop) {
        if (closed) return;
        if (stop) generation++;
        final int ticket = generation;
        try {
            writer.execute(() -> {
                if (closed || generation != ticket) return;
                try {
                    socket.getOutputStream().write((command + "\n").getBytes(StandardCharsets.US_ASCII));
                } catch (IOException | SecurityException error) {
                    close();
                }
            });
        } catch (java.util.concurrent.RejectedExecutionException ignored) {
            // Link was closed concurrently.
        }
    }

    synchronized void close() {
        if (closed) return;
        closed = true;
        writer.shutdownNow();
        new Thread(() -> {
            try { socket.close(); }
            catch (IOException ignored) { }
            main.post(() -> listener.disconnected(this));
        }, "simulator-bluetooth-close").start();
    }
}
