package com.r2studio.robotmon.service;

import android.util.Log;

import com.r2studio.robotmon.core.mobile.Bridge;

/** Java side of the GoMobile bridge: Go calls these for screenshots/input. */
final class ServiceBridge implements Bridge {
    private static final String TAG = "RobotmonService";

    private final ScreenCapture capture = new ScreenCapture(this);
    private final InputInjector input = new InputInjector();

    @Override public int screenWidth() { return DisplayInfo.get().width; }
    @Override public int screenHeight() { return DisplayInfo.get().height; }
    @Override public byte[] screenshot() throws Exception { return capture.capture(); }
    @Override public void touchDown(int id, int x, int y) { input.touchDown(id, x, y); }
    @Override public void touchMove(int id, int x, int y) { input.touchMove(id, x, y); }
    @Override public void touchUp(int id, int x, int y) { input.touchUp(id, x, y); }
    @Override public void keyDown(int keyCode) { input.key(keyCode, true); }
    @Override public void keyUp(int keyCode) { input.key(keyCode, false); }

    @Override
    public void log(String level, String message) {
        System.out.println(level + "/" + TAG + ": " + message);
        switch (level) {
            case "E": Log.e(TAG, message); break;
            case "W": Log.w(TAG, message); break;
            default: Log.i(TAG, message); break;
        }
    }

    void release() {
        capture.release();
    }
}