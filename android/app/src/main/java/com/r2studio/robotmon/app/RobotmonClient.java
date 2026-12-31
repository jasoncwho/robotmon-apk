package com.r2studio.robotmon.app;

import android.os.Handler;
import android.os.Looper;

import com.r2studio.robotmon.grpc.Empty;
import com.r2studio.robotmon.grpc.LogMessage;
import com.r2studio.robotmon.grpc.PingResponse;
import com.r2studio.robotmon.grpc.RobotmonServiceGrpc;
import com.r2studio.robotmon.grpc.RunScriptRequest;
import com.r2studio.robotmon.grpc.RunScriptResponse;

import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

import io.grpc.ManagedChannel;
import io.grpc.ManagedChannelBuilder;
import io.grpc.stub.ClientCallStreamObserver;
import io.grpc.stub.ClientResponseObserver;
import io.grpc.stub.StreamObserver;

public final class RobotmonClient {
    public interface Callback<T> {
        void onComplete(T response, Throwable error);
    }

    private static final RobotmonClient INSTANCE = new RobotmonClient();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final RobotmonServiceGrpc.RobotmonServiceStub stub;

    private RobotmonClient() {
        ManagedChannel channel = ManagedChannelBuilder.forAddress("127.0.0.1", ServiceLauncher.PORT)
                .usePlaintext()
                .build();
        stub = RobotmonServiceGrpc.newStub(channel);
    }

    public static RobotmonClient get() {
        return INSTANCE;
    }

    public void ping(Callback<PingResponse> callback) {
        stub.ping(Empty.getDefaultInstance(), unary(callback));
    }

    public void shutdown(Callback<Empty> callback) {
        stub.shutdown(Empty.getDefaultInstance(), unary(callback));
    }

    public void stopScript(Callback<Empty> callback) {
        stub.stopScript(Empty.getDefaultInstance(), unary(callback));
    }

    public void startScript(String name, String source, Callback<RunScriptResponse> callback) {
        startScript(name, source, null, callback);
    }

    public void startScript(String name, String source, String settingsJson, Callback<RunScriptResponse> callback) {
        stub.resetVM(Empty.getDefaultInstance(), new StreamObserver<Empty>() {
            @Override
            public void onNext(Empty response) {}

            @Override
            public void onError(Throwable error) {
                complete(callback, null, error);
            }

            @Override
            public void onCompleted() {
                RunScriptRequest request = RunScriptRequest.newBuilder()
                        .setName(name)
                        .setScript(source)
                        .build();
                stub.runScript(request, unary((loaded, error) -> {
                    if (error != null || loaded == null || !loaded.getError().isEmpty()) {
                        callback.onComplete(loaded, error);
                        return;
                    }
                    RunScriptRequest start = RunScriptRequest.newBuilder()
                            .setName(name)
                            .setScript("if (typeof start === 'function') { start(" +
                                (settingsJson == null ? "" : settingsJson) + "); }")
                            .build();
                    stub.runScriptAsync(start, unary(callback));
                }));
            }
        });
    }

    public Runnable streamLogs(Consumer<LogMessage> onMessage) {
        AtomicReference<ClientCallStreamObserver<Empty>> call = new AtomicReference<>();
        stub.streamLogs(Empty.getDefaultInstance(), new ClientResponseObserver<Empty, LogMessage>() {
            @Override
            public void beforeStart(ClientCallStreamObserver<Empty> requestStream) {
                call.set(requestStream);
            }

            @Override
            public void onNext(LogMessage message) {
                mainHandler.post(() -> onMessage.accept(message));
            }

            @Override
            public void onError(Throwable error) {}

            @Override
            public void onCompleted() {}
        });
        return () -> {
            ClientCallStreamObserver<Empty> requestStream = call.get();
            if (requestStream != null) {
                requestStream.cancel("log stream cancelled", null);
            }
        };
    }

    private <T> StreamObserver<T> unary(Callback<T> callback) {
        return new StreamObserver<T>() {
            private T response;

            @Override
            public void onNext(T value) {
                response = value;
            }

            @Override
            public void onError(Throwable error) {
                complete(callback, response, error);
            }

            @Override
            public void onCompleted() {
                complete(callback, response, null);
            }
        };
    }

    private <T> void complete(Callback<T> callback, T response, Throwable error) {
        mainHandler.post(() -> callback.onComplete(response, error));
    }
}