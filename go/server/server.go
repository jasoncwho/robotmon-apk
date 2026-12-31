// Package server implements the RobotmonService gRPC API.
package server

import (
	"context"
	"net"
	"os"

	"google.golang.org/grpc"

	"robotmon/device"
	"robotmon/jsvm"
	"robotmon/logbus"
	"robotmon/pb"
	"robotmon/vision"
)

type Server struct {
	pb.UnimplementedRobotmonServiceServer
	version  string
	dev      device.Device
	vm       *jsvm.VM
	grpc     *grpc.Server
	shutdown func()
}

func New(version string, dev device.Device, vm *jsvm.VM) *Server {
	s := &Server{version: version, dev: dev, vm: vm}
	s.grpc = grpc.NewServer(grpc.MaxRecvMsgSize(64<<20), grpc.MaxSendMsgSize(64<<20))
	pb.RegisterRobotmonServiceServer(s.grpc, s)
	return s
}

// Serve listens on addr and blocks until Stop/Shutdown.
func (s *Server) Serve(addr string) error {
	lis, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	logbus.Infof("gRPC server listening on %s", lis.Addr())
	return s.grpc.Serve(lis)
}

func (s *Server) Stop() {
	s.vm.Stop()
	s.grpc.Stop()
}

func (s *Server) Ping(context.Context, *pb.Empty) (*pb.PingResponse, error) {
	w, h := s.dev.ScreenSize()
	return &pb.PingResponse{
		Version: s.version, ScreenWidth: int32(w), ScreenHeight: int32(h),
		ScriptRunning: s.vm.Running(), Pid: int32(os.Getpid()),
	}, nil
}

func name(r *pb.RunScriptRequest) string {
	if r.Name != "" {
		return r.Name
	}
	return "script"
}

func (s *Server) RunScript(_ context.Context, r *pb.RunScriptRequest) (*pb.RunScriptResponse, error) {
	res, err := s.vm.Run(name(r), r.Script)
	if err != nil {
		return &pb.RunScriptResponse{Error: err.Error()}, nil
	}
	return &pb.RunScriptResponse{Result: res}, nil
}

func (s *Server) RunScriptAsync(_ context.Context, r *pb.RunScriptRequest) (*pb.RunScriptResponse, error) {
	if err := s.vm.RunAsync(name(r), r.Script); err != nil {
		return &pb.RunScriptResponse{Error: err.Error()}, nil
	}
	return &pb.RunScriptResponse{}, nil
}

func (s *Server) StopScript(context.Context, *pb.Empty) (*pb.Empty, error) {
	s.vm.Stop()
	return &pb.Empty{}, nil
}

func (s *Server) ResetVM(context.Context, *pb.Empty) (*pb.Empty, error) {
	s.vm.Reset()
	return &pb.Empty{}, nil
}

func (s *Server) GetScreenshot(_ context.Context, r *pb.ScreenshotRequest) (*pb.ScreenshotResponse, error) {
	shot, err := s.dev.Screenshot()
	if err != nil {
		return nil, err
	}
	defer shot.Close()
	m, err := vision.Modify(shot, int(r.X), int(r.Y), int(r.Width), int(r.Height), int(r.ResizeWidth), int(r.ResizeHeight))
	if err != nil {
		return nil, err
	}
	defer m.Close()
	b, f, err := vision.Encode(m, int(r.Quality))
	if err != nil {
		return nil, err
	}
	return &pb.ScreenshotResponse{Image: b, Format: f, Width: int32(m.Cols()), Height: int32(m.Rows())}, nil
}

func (s *Server) Tap(_ context.Context, r *pb.TapRequest) (*pb.Empty, error) {
	d := int64(r.DuringMs)
	if d <= 0 {
		d = 20
	}
	s.dev.TouchDown(0, int(r.X), int(r.Y))
	jsvm.TimeSleep(d)
	s.dev.TouchUp(0, int(r.X), int(r.Y))
	return &pb.Empty{}, nil
}

func (s *Server) Swipe(_ context.Context, r *pb.SwipeRequest) (*pb.Empty, error) {
	d := int64(r.DuringMs)
	if d <= 0 {
		d = 300
	}
	jsvm.Swipe(s.dev, int(r.X1), int(r.Y1), int(r.X2), int(r.Y2), d, jsvm.TimeSleep)
	return &pb.Empty{}, nil
}

func (s *Server) KeyEvent(_ context.Context, r *pb.KeyEventRequest) (*pb.Empty, error) {
	s.dev.KeyDown(int(r.KeyCode))
	jsvm.TimeSleep(int64(max(r.DuringMs, 20)))
	s.dev.KeyUp(int(r.KeyCode))
	return &pb.Empty{}, nil
}

func (s *Server) StreamLogs(_ *pb.Empty, stream pb.RobotmonService_StreamLogsServer) error {
	ch, cancel := logbus.Subscribe()
	defer cancel()
	for {
		select {
		case <-stream.Context().Done():
			return nil
		case e, ok := <-ch:
			if !ok {
				return nil
			}
			if err := stream.Send(&pb.LogMessage{TimestampMs: e.Time.UnixMilli(), Level: e.Level, Message: e.Message}); err != nil {
				return err
			}
		}
	}
}

func (s *Server) Shutdown(context.Context, *pb.Empty) (*pb.Empty, error) {
	logbus.Infof("shutdown requested")
	go s.Stop()
	return &pb.Empty{}, nil
}