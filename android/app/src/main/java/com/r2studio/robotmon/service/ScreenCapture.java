package com.r2studio.robotmon.service;

import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.os.Build;
import android.os.IBinder;
import android.view.Surface;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Captures the default display using hidden APIs available to the shell user:
 * the display is mirrored into an ImageReader through either
 * DisplayManager.createVirtualDisplay(name, w, h, displayIdToMirror, surface)
 * (Android 14+) or SurfaceControl.createDisplay (older releases). If neither
 * works it falls back to the much slower `screencap` binary.
 *
 * Frames are returned as: int32 BE width, int32 BE height, RGBA pixels.
 */
final class ScreenCapture {
    private static final String NAME = "robotmon";

    private ImageReader reader;
    private VirtualDisplay virtualDisplay;
    private IBinder scDisplay;
    private int width;
    private int height;
    private byte[] lastFrame;
    private boolean useScreencap;
    private final ServiceBridge log;

    ScreenCapture(ServiceBridge log) {
        this.log = log;
    }

    synchronized byte[] capture() throws Exception {
        DisplayInfo info = DisplayInfo.get();
        if (!useScreencap && (reader == null || info.width != width || info.height != height)) {
            try {
                setup(info);
            } catch (Exception e) {
                log.log("W", "mirror capture unavailable, using screencap: " + e);
                release();
                useScreencap = true;
            }
        }
        if (useScreencap) {
            return screencap();
        }
        long deadline = System.currentTimeMillis() + 1000;
        while (true) {
            Image image = reader.acquireLatestImage();
            if (image != null) {
                try {
                    lastFrame = toFrame(image);
                } finally {
                    image.close();
                }
                return lastFrame;
            }
            // No new frame since last call: the screen hasn't changed.
            if (lastFrame != null) {
                return lastFrame;
            }
            if (System.currentTimeMillis() > deadline) {
                throw new IllegalStateException("no frame received from display mirror");
            }
            Thread.sleep(10);
        }
    }

    private void setup(DisplayInfo info) throws Exception {
        release();
        width = info.width;
        height = info.height;
        reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
        Surface surface = reader.getSurface();
        Exception dmError = null;
        if (Build.VERSION.SDK_INT >= 34) {
            try {
                virtualDisplay = (VirtualDisplay) DisplayManager.class
                        .getMethod("createVirtualDisplay", String.class, int.class, int.class, int.class, Surface.class)
                        .invoke(null, NAME, width, height, 0, surface);
                log.log("I", "screen capture via DisplayManager " + width + "x" + height);
                return;
            } catch (Exception e) {
                dmError = e;
            }
        }
        try {
            Class<?> sc = Class.forName("android.view.SurfaceControl");
            boolean secure = Build.VERSION.SDK_INT < 30
                    || (Build.VERSION.SDK_INT == 30 && !"S".equals(Build.VERSION.CODENAME));
            scDisplay = (IBinder) sc.getMethod("createDisplay", String.class, boolean.class).invoke(null, NAME, secure);
            Rect rect = new Rect(0, 0, width, height);
            sc.getMethod("openTransaction").invoke(null);
            try {
                sc.getMethod("setDisplaySurface", IBinder.class, Surface.class).invoke(null, scDisplay, surface);
                sc.getMethod("setDisplayProjection", IBinder.class, int.class, Rect.class, Rect.class)
                        .invoke(null, scDisplay, 0, rect, rect);
                sc.getMethod("setDisplayLayerStack", IBinder.class, int.class).invoke(null, scDisplay, info.layerStack);
            } finally {
                sc.getMethod("closeTransaction").invoke(null);
            }
            log.log("I", "screen capture via SurfaceControl " + width + "x" + height);
        } catch (Exception e) {
            if (dmError != null) {
                e.addSuppressed(dmError);
            }
            throw e;
        }
    }

    private static byte[] toFrame(Image image) {
        int w = image.getWidth();
        int h = image.getHeight();
        Image.Plane plane = image.getPlanes()[0];
        ByteBuffer buf = plane.getBuffer();
        int rowStride = plane.getRowStride();
        int rowBytes = w * 4;
        byte[] out = new byte[8 + rowBytes * h];
        ByteBuffer.wrap(out, 0, 8).order(ByteOrder.BIG_ENDIAN).putInt(w).putInt(h);
        if (rowStride == rowBytes) {
            buf.position(0);
            buf.get(out, 8, rowBytes * h);
        } else {
            for (int y = 0; y < h; y++) {
                buf.position(y * rowStride);
                buf.get(out, 8 + y * rowBytes, rowBytes);
            }
        }
        return out;
    }

    /** Raw `screencap` output: little-endian w, h, format[, colorspace] then RGBA. */
    private static byte[] screencap() throws Exception {
        Process p = new ProcessBuilder("screencap").redirectErrorStream(false).start();
        ByteArrayOutputStream bos = new ByteArrayOutputStream(8 << 20);
        try (InputStream in = p.getInputStream()) {
            byte[] tmp = new byte[1 << 16];
            int n;
            while ((n = in.read(tmp)) > 0) {
                bos.write(tmp, 0, n);
            }
        }
        p.waitFor();
        byte[] raw = bos.toByteArray();
        if (raw.length < 12) {
            throw new IllegalStateException("screencap returned no data");
        }
        ByteBuffer hdr = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN);
        int w = hdr.getInt(0);
        int h = hdr.getInt(4);
        int pixels = w * h * 4;
        int offset = raw.length - pixels;
        if (offset < 12) {
            throw new IllegalStateException("unexpected screencap size");
        }
        byte[] out = new byte[8 + pixels];
        ByteBuffer.wrap(out, 0, 8).order(ByteOrder.BIG_ENDIAN).putInt(w).putInt(h);
        System.arraycopy(raw, offset, out, 8, pixels);
        return out;
    }

    synchronized void release() {
        if (virtualDisplay != null) {
            virtualDisplay.release();
            virtualDisplay = null;
        }
        if (scDisplay != null) {
            try {
                Class.forName("android.view.SurfaceControl").getMethod("destroyDisplay", IBinder.class)
                        .invoke(null, scDisplay);
            } catch (Exception ignored) {
                // best effort
            }
            scDisplay = null;
        }
        if (reader != null) {
            reader.close();
            reader = null;
        }
        lastFrame = null;
    }
}