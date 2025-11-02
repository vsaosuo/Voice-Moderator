package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
	"sync"

	"github.com/joho/godotenv"
	livekit "github.com/livekit/protocol/livekit"
	"github.com/livekit/protocol/logger"
	"github.com/livekit/server-sdk-go/pkg/samplebuilder"
	lksdk "github.com/livekit/server-sdk-go/v2"
	"github.com/pion/rtp/codecs"
	"github.com/pion/webrtc/v4"
	"github.com/pion/webrtc/v4/pkg/media"
	"github.com/pion/webrtc/v4/pkg/media/h264writer"
	"github.com/pion/webrtc/v4/pkg/media/h265writer"
	"github.com/pion/webrtc/v4/pkg/media/ivfwriter"
	"github.com/pion/webrtc/v4/pkg/media/oggwriter"
)

const (
	maxVideoLate = 1000 // nearly 2s for fhd video
	maxAudioLate = 200  // 4s for audio
)

const (
	writeWG sync.WaitGroup
)

type TrackWriter struct {
	sb     *samplebuilder.SampleBuilder
	writer media.Writer
	track  *webrtc.TrackRemote
}

func main() {
	// Load .env file
	err := godotenv.Load(".env.local")
	if err != nil {
		log.Println("Warning: Error loading .env.local file, trying .env")
		err = godotenv.Load(".env")
		if err != nil {
			log.Fatal("Error loading .env file")
		}
	}

	hostURL := os.Getenv("LIVEKIT_HOST_URL")
	apiKey := os.Getenv("LIVEKIT_API_KEY")
	apiSecret := os.Getenv("LIVEKIT_API_SECRET")

	if hostURL == "" || apiKey == "" || apiSecret == "" {
		log.Fatal("Missing required environment variables: LIVEKIT_HOST_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET")
	}

	roomName := "Room-1"
	identity := "server-listener" // Server identity for listening to the room

	roomClient := lksdk.NewRoomServiceClient(hostURL, apiKey, apiSecret)
	ctx := context.Background()

	// Create a new room
	room, err := roomClient.CreateRoom(ctx, &livekit.CreateRoomRequest{
		Name: roomName,
	})
	if err != nil {
		log.Printf("Error creating room: %v\n", err)
	} else {
		fmt.Printf("Room created: %s (SID: %s)\n", room.Name, room.Sid)
	}

	// List rooms
	roomsRes, err := roomClient.ListRooms(ctx, &livekit.ListRoomsRequest{})
	if err != nil {
		log.Printf("Error listing rooms: %v\n", err)
	} else {
		fmt.Printf("Found %d rooms:\n", len(roomsRes.Rooms))
		for _, r := range roomsRes.Rooms {
			fmt.Printf("  - %s (SID: %s, Participants: %d)\n", r.Name, r.Sid, r.NumParticipants)
		}
	}

	// List participants in a room
	participantsRes, err := roomClient.ListParticipants(ctx, &livekit.ListParticipantsRequest{
		Room: roomName,
	})
	if err != nil {
		log.Printf("Error listing participants: %v\n", err)
	} else {
		fmt.Printf("Found %d participants in room '%s':\n", len(participantsRes.Participants), roomName)
		for _, p := range participantsRes.Participants {
			fmt.Printf("  - %s (SID: %s)\n", p.Identity, p.Sid)
		}
	}

	// Connect to the room as a participant to listen to audio
	listenToRoom(hostURL, apiKey, apiSecret, roomName, identity)

	fmt.Println("\nLiveKit server operations completed successfully!")
}

func listenToRoom(hostURL, apiKey, apiSecret, roomName, identity string) {
	var (
		sb     *samplebuilder.SampleBuilder
		writer media.Writer
		err    error
	)

	// Set up callbacks
	callback := &lksdk.RoomCallback{
		ParticipantCallback: lksdk.ParticipantCallback{
			OnTrackSubscribed: func(track *webrtc.TrackRemote, publication *lksdk.RemoteTrackPublication, rp *lksdk.RemoteParticipant) {
				fileName := fmt.Sprintf("%s-%s", rp.Identity(), track.ID())
				fmt.Println("write track to file ", fileName)
				NewTrackWriter(track, rp.WritePLI, fileName)
			},
			OnTrackUnsubscribed: func(track *webrtc.TrackRemote, publication *lksdk.RemoteTrackPublication, rp *lksdk.RemoteParticipant) {
				fmt.Printf("Track unsubscribed: %s from participant %s\n", publication.SID(), rp.Identity())
			},
		},
		OnParticipantConnected: func(participant *lksdk.RemoteParticipant) {
			fmt.Printf("Participant connected: %s\n", participant.Identity())
		},
		OnDisconnected: func() {
			fmt.Println("Disconnected from room")
		},
	}

	// Connect to the room
	room, err := lksdk.ConnectToRoom(hostURL, lksdk.ConnectInfo{
		APIKey:              apiKey,
		APISecret:           apiSecret,
		RoomName:            roomName,
		ParticipantIdentity: identity,
	}, callback)
	if err != nil {
		log.Fatalf("Error connecting to room: %v", err)
	}
	defer room.Disconnect()

	fmt.Printf("Connected to room %s as %s\n", roomName, identity)
	fmt.Println("Listening for audio tracks...")

	// Keep the connection alive
	select {}
}

func NewTrackWriter(track *webrtc.TrackRemote, pliWriter lksdk.PLIWriter, fileName string) (*TrackWriter, error) {
	var (
		sb     *samplebuilder.SampleBuilder
		writer media.Writer
		err    error
	)
	switch {
	case strings.EqualFold(track.Codec().MimeType, "video/vp8"):
		sb = samplebuilder.New(maxVideoLate, &codecs.VP8Packet{}, track.Codec().ClockRate, samplebuilder.WithPacketDroppedHandler(func() {
			pliWriter(track.SSRC())
		}))
		// ivfwriter use frame count as PTS, that might cause video played in a incorrect framerate(fast or slow)
		writer, err = ivfwriter.New(fileName + ".ivf")

	case strings.EqualFold(track.Codec().MimeType, "video/h264"):
		sb = samplebuilder.New(maxVideoLate, &codecs.H264Packet{}, track.Codec().ClockRate, samplebuilder.WithPacketDroppedHandler(func() {
			pliWriter(track.SSRC())
		}))
		writer, err = h264writer.New(fileName + ".h264")

	case strings.EqualFold(track.Codec().MimeType, "video/h265"):
		sb = samplebuilder.New(maxVideoLate, &codecs.H265Packet{}, track.Codec().ClockRate, samplebuilder.WithPacketDroppedHandler(func() {
			pliWriter(track.SSRC())
		}))
		writer, err = h265writer.New(fileName + ".h265")

	case strings.EqualFold(track.Codec().MimeType, "audio/opus"):
		sb = samplebuilder.New(maxAudioLate, &codecs.OpusPacket{}, track.Codec().ClockRate)
		writer, err = oggwriter.New(fileName+".ogg", 48000, track.Codec().Channels)

	default:
		return nil, errors.New("unsupported codec type")
	}

	if err != nil {
		return nil, err
	}

	t := &TrackWriter{
		sb:     sb,
		writer: writer,
		track:  track,
	}
	writeWG.Add(1)
	go t.start()
	return t, nil
}

func (t *TrackWriter) start() {
	defer func() {
		t.writer.Close()
		writeWG.Done()
	}()

	for {
		pkt, _, err := t.track.ReadRTP()
		if err != nil {
			logger.Errorw("failed to read rtp packet", err)
			break
		}
		t.sb.Push(pkt)

		for _, p := range t.sb.PopPackets() {
			if err := t.writer.WriteRTP(p); err != nil {
				logger.Errorw("failed to write rtp packet", err)
			}
		}
	}
}
