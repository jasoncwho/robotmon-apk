package com.r2studio.robotmon.service;

import android.os.SystemClock;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;

/** Injects multi-touch and key events through the hidden InputManager API. */
final class InputInjector {
    private static final int INJECT_MODE_ASYNC = 0;

    private final Object inputManager;
    private final Method injectInputEvent;
    private final List<int[]> pointers = new ArrayList<>(); // {id, x, y}
    private long downTime;

    InputInjector() {
        try {
            Object im;
            Class<?> c;
            try {
                c = Class.forName("android.hardware.input.InputManagerGlobal"); // Android 14+
                im = c.getMethod("getInstance").invoke(null);
            } catch (ClassNotFoundException e) {
                c = Class.forName("android.hardware.input.InputManager");
                Method getInstance = c.getDeclaredMethod("getInstance");
                getInstance.setAccessible(true);
                im = getInstance.invoke(null);
            }
            inputManager = im;
            injectInputEvent = c.getMethod("injectInputEvent", InputEvent.class, int.class);
        } catch (Exception e) {
            throw new IllegalStateException("InputManager not accessible", e);
        }
    }

    synchronized void touchDown(int id, int x, int y) {
        int idx = indexOf(id);
        if (idx >= 0) {
            touchMove(id, x, y);
            return;
        }
        if (pointers.isEmpty()) {
            downTime = SystemClock.uptimeMillis();
        }
        pointers.add(new int[]{id, x, y});
        int index = pointers.size() - 1;
        int action = pointers.size() == 1 ? MotionEvent.ACTION_DOWN
                : MotionEvent.ACTION_POINTER_DOWN | (index << MotionEvent.ACTION_POINTER_INDEX_SHIFT);
        injectMotion(action);
    }

    synchronized void touchMove(int id, int x, int y) {
        int idx = indexOf(id);
        if (idx < 0) {
            return;
        }
        pointers.get(idx)[1] = x;
        pointers.get(idx)[2] = y;
        injectMotion(MotionEvent.ACTION_MOVE);
    }

    synchronized void touchUp(int id, int x, int y) {
        int idx = indexOf(id);
        if (idx < 0) {
            return;
        }
        pointers.get(idx)[1] = x;
        pointers.get(idx)[2] = y;
        int action = pointers.size() == 1 ? MotionEvent.ACTION_UP
                : MotionEvent.ACTION_POINTER_UP | (idx << MotionEvent.ACTION_POINTER_INDEX_SHIFT);
        injectMotion(action);
        pointers.remove(idx);
    }

    void key(int keyCode, boolean down) {
        long now = SystemClock.uptimeMillis();
        KeyEvent e = new KeyEvent(now, now, down ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, keyCode, 0, 0,
                KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD);
        inject(e);
    }

    private int indexOf(int id) {
        for (int i = 0; i < pointers.size(); i++) {
            if (pointers.get(i)[0] == id) {
                return i;
            }
        }
        return -1;
    }

    private void injectMotion(int action) {
        int n = pointers.size();
        MotionEvent.PointerProperties[] props = new MotionEvent.PointerProperties[n];
        MotionEvent.PointerCoords[] coords = new MotionEvent.PointerCoords[n];
        for (int i = 0; i < n; i++) {
            int[] p = pointers.get(i);
            props[i] = new MotionEvent.PointerProperties();
            props[i].id = p[0];
            props[i].toolType = MotionEvent.TOOL_TYPE_FINGER;
            coords[i] = new MotionEvent.PointerCoords();
            coords[i].x = p[1];
            coords[i].y = p[2];
            coords[i].pressure = 1f;
            coords[i].size = 1f;
        }
        MotionEvent e = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, n, props, coords,
                0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0);
        inject(e);
        e.recycle();
    }

    private void inject(InputEvent e) {
        try {
            injectInputEvent.invoke(inputManager, e, INJECT_MODE_ASYNC);
        } catch (Exception ex) {
            System.err.println("inject failed: " + ex);
        }
    }
}