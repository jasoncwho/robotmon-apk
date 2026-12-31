package com.r2studio.robotmon.service;

import android.util.Log;

import com.r2studio.robotmon.core.mobile.Bridge;

/** Java side of the GoMobile bridge: Go calls these for screenshots/input. 
 * 
 * GoMobile only converts Java execptions into Go errors for methods that 
 * return an error. For every other method a thrown exception stays pending on
 * the JNI threads, and ART aborts the whole process (CheckJNI is enabled on
 * emulators). Those methods must therefore never throw.
*/
final class ServiceBridge implements Bridge {
    private static final String TAG = "RobotmonService";

    private final ScreenCapture capture = new ScreenCapture(this);
    private final InputInjector input = new InputInjector();
    private volatile int lastWidth;
    private volatile int lastHeight;

    @Override 
    public int screenWidth() { 
        try{
            lastWidth = DisplayInfo.get().width;
        }catch (Throwable t){
            warn("screenWidth", t);
        }
        return lastWidth;
    }

    @Override public int screenHeight() { 
        try{
            lastHeight = DisplayInfo.get().height;
        }catch (Throwable t){
            warn("screenHeight", t);
        }
        return lastHeight;
    }

    // Declares an error result in Go, so GoMobile turns exceptions into errors.
    @Override public byte[] screenshot() throws Exception { return capture.capture(); }

    @Override
    public void touchDown(int id, int x, int y) {
        try {
            input.touchDown(id, x, y);
        } catch (Throwable t) {
            warn("touchDown", t);
        }
    }
    
    @Override
    public void touchMove(int id, int x, int y) {
        try {
            input.touchMove(id, x, y);
        } catch (Throwable t) {
            warn("touchMove", t);
        }
    }

    @Override
    public void touchUp(int id, int x, int y) {
        try {
            input.touchUp(id, x, y);
        } catch (Throwable t) {
            warn("touchUp", t);
        }
    }
    
    @Override
    public void keyDown(int keyCode) { 
        try {
            input.key(keyCode, true);
        } catch (Throwable t) {
            warn("keyDown", t);
        }
    }
    @Override public void keyUp(int keyCode) { 
        try {
            input.key(keyCode, false);
        } catch (Throwable t) {
            warn("keyUp", t);
        }
    }

    @Override
    public void log(String level, String message) {
        try{
        System.out.println(level + "/" + TAG + ": " + message);
        switch (level) {
            case "E": Log.e(TAG, message); break;
            case "W": Log.w(TAG, message); break;
            default: Log.i(TAG, message); break;
        }
        }catch (Throwable ignored){
            // Logging must never take the service down.
        }
    }

    private void warn(String call, Throwable t) {
        log("W", call + " failed: " + t);
    }

    void release() {
        capture.release();
    }
}