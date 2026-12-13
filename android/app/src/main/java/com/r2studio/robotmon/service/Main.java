package com.r2studio.robotmon.service;

import java.io.File;

import dalvik.system.PathClassLoader;

/**
 * Entry point of the Robotmon Service process (process 2), launched via adb:
 *
 * <pre>
 * CLASSPATH=$(pm path com.r2studio.robotmon | head -n1 | cut -d: -f2) \
 *   app_process /system/bin com.r2studio.robotmon.service.Main --port 8081
 * </pre>
 *
 * app_process does not know the APK's native library directory, so this
 * bootstrap re-loads {@link ServiceMain} through a PathClassLoader that can
 * resolve libgojni.so (needed by the GoMobile runtime).
 */
public final class Main {
    private Main() {}

    public static void main(String[] args) throws Exception {
        String apk = findApk(System.getProperty("java.class.path", ""));
        if (apk == null) {
            System.err.println("Cannot find APK in CLASSPATH");
            System.exit(1);
            return;
        }
        String abi = currentAbi();
        String libSearchPath = new File(new File(apk).getParentFile(), "lib/" + libDirName(abi)).getPath()
                + File.pathSeparator + apk + "!/lib/" + abi;
        ClassLoader loader = new PathClassLoader(apk, libSearchPath, ClassLoader.getSystemClassLoader().getParent());
        Class<?> c = loader.loadClass("com.r2studio.robotmon.service.ServiceMain");
        c.getMethod("main", String[].class).invoke(null, (Object) args);
    }

    private static String findApk(String classPath) {
        for (String p : classPath.split(File.pathSeparator)) {
            if (p.endsWith(".apk")) {
                return p;
            }
        }
        return null;
    }

    private static String currentAbi() {
        String[] abis = android.os.Process.is64Bit()
                ? android.os.Build.SUPPORTED_64_BIT_ABIS : android.os.Build.SUPPORTED_32_BIT_ABIS;
        return abis.length > 0 ? abis[0] : "arm64-v8a";
    }

    private static String libDirName(String abi) {
        switch (abi) {
            case "arm64-v8a": return "arm64";
            case "armeabi-v7a": return "arm";
            default: return abi; // x86, x86_64
        }
    }
}