package com.r2studio.robotmon.service;

import java.lang.reflect.Field;
import java.lang.reflect.Method;

/** Reads the default display geometry via the hidden DisplayManagerGlobal. */
final class DisplayInfo {
    final int width;
    final int height;
    final int rotation;
    final int layerStack;

    private DisplayInfo(int width, int height, int rotation, int layerStack) {
        this.width = width;
        this.height = height;
        this.rotation = rotation;
        this.layerStack = layerStack;
    }

    private static Object dmg;
    private static Method getDisplayInfo;

    static synchronized DisplayInfo get() {
        try {
            if (dmg == null) {
                Class<?> c = Class.forName("android.hardware.display.DisplayManagerGlobal");
                dmg = c.getMethod("getInstance").invoke(null);
                getDisplayInfo = c.getMethod("getDisplayInfo", int.class);
            }
            Object info = getDisplayInfo.invoke(dmg, 0);
            Class<?> ic = info.getClass();
            return new DisplayInfo(intField(ic, info, "logicalWidth"), intField(ic, info, "logicalHeight"),
                    intField(ic, info, "rotation"), intField(ic, info, "layerStack"));
        } catch (Exception e) {
            throw new IllegalStateException("Cannot read display info", e);
        }
    }

    private static int intField(Class<?> c, Object o, String name) throws Exception {
        Field f = c.getField(name);
        return f.getInt(o);
    }
}