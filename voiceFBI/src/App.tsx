import { useState, useRef, useEffect } from 'react'
import './App.css'
import { Room, RoomEvent, RemoteTrack, RemoteTrackPublication, RemoteParticipant } from 'livekit-client'
import type { TranscriptionSegment } from 'livekit-client'
import { createLocalAudioTrack } from 'livekit-client'

interface RttMeasurement {
  timestamp: number;
  rtt: number;
  packetId: string;
}

function App() {
  const LIVEKIT_URL = import.meta.env.VITE_LIVEKIT_URL as string
  const LIVEKIT_TOKEN_USER_1 = import.meta.env.VITE_LIVEKIT_TOKEN_USER_1 as string
  const LIVEKIT_TOKEN_USER_2 = import.meta.env.VITE_LIVEKIT_TOKEN_USER_2 as string
  const LIVEKIT_TOKEN_USER_3 = import.meta.env.VITE_LIVEKIT_TOKEN_USER_3 as string

  const [roomState, setRoomState] = useState<Room | null>(null)
  const [isConnecting, setIsConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [subscribedTracks, setSubscribedTracks] = useState<string[]>([])
  const [transcriptions, setTranscriptions] = useState<Array<{text: string, participant: string, timestamp: number}>>([])
  const [agentMessages, setAgentMessages] = useState<Array<{text: string, timestamp: number}>>([])
  const [selectedUser, setSelectedUser] = useState<string>('user1')
  
  // RTT measurement states
  const [rttMeasurements, setRttMeasurements] = useState<RttMeasurement[]>([])
  const [avgRtt, setAvgRtt] = useState<number>(0)
  const [minRtt, setMinRtt] = useState<number>(0)
  const [maxRtt, setMaxRtt] = useState<number>(0)
  const sentPacketsRef = useRef<Map<string, number>>(new Map())
  const rttIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [isRecording, setIsRecording] = useState(false)
  
  // Calculate RTT statistics whenever measurements change
  useEffect(() => {
    if (rttMeasurements.length === 0) return;
    
    const rtts = rttMeasurements.map(m => m.rtt);
    const sum = rtts.reduce((a, b) => a + b, 0);
    const avg = sum / rtts.length;
    const min = Math.min(...rtts);
    const max = Math.max(...rtts);
    
    setAvgRtt(avg);
    setMinRtt(min);
    setMaxRtt(max);
  }, [rttMeasurements]);
  
  // Start sending RTT probe packets
  const startRttMeasurement = (room: Room) => {
    // Clear any existing interval
    if (rttIntervalRef.current) {
      clearInterval(rttIntervalRef.current);
    }
    
    // Send RTT probe every 100ms
    rttIntervalRef.current = setInterval(() => {
      const packetId = `rtt-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      const timestamp = performance.now();
      
      // Store the sent time
      sentPacketsRef.current.set(packetId, timestamp);
      
      // Send the probe packet as data message
      const encoder = new TextEncoder();
      const data = encoder.encode(JSON.stringify({ type: 'rtt-probe', id: packetId }));
      
      room.localParticipant.publishData(data, { reliable: false });
      
      // Clean up old packets (older than 10 seconds)
      const cutoff = timestamp - 10000;
      for (const [id, time] of sentPacketsRef.current.entries()) {
        if (time < cutoff) {
          sentPacketsRef.current.delete(id);
        }
      }
    }, 100);
  };
  
  // Stop RTT measurement
  const stopRttMeasurement = () => {
    if (rttIntervalRef.current) {
      clearInterval(rttIntervalRef.current);
      rttIntervalRef.current = null;
    }
    sentPacketsRef.current.clear();
  };

  const connectToRoom = async () => {
    // Prevent connecting if already connected
    if (roomState) {
      console.log('Already connected to room');
      return;
    }

    // Get the selected user token
    const tokenMap: Record<string, string> = {
      user1: LIVEKIT_TOKEN_USER_1,
      user2: LIVEKIT_TOKEN_USER_2,
      user3: LIVEKIT_TOKEN_USER_3,
    };
    const LIVEKIT_TOKEN = tokenMap[selectedUser];

    try {
      setIsConnecting(true)
      setError(null)
      setSubscribedTracks([])

      const room = new Room({
        // Add adaptive stream to help with connection stability
        // adaptiveStream: true,
        // dynacast: true,
        // Add automatic reconnection
        reconnectPolicy: {
          nextRetryDelayInMs: (context) => {
            console.log(`Reconnect attempt ${context.retryCount}`);
            // Stop retrying after 5 attempts
            if (context.retryCount >= 5) return null;
            return Math.min(context.retryCount * 1000, 5000);
          },
        },
      })
      
      // Add connection quality monitoring
      room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
        console.log(`Connection quality for ${participant.identity}:`, quality);
      });
      
      room.on(RoomEvent.Reconnecting, () => {
        console.log('🔄 Reconnecting to room...');
        setError('Connection lost, reconnecting...');
      });
      
      room.on(RoomEvent.Reconnected, () => {
        console.log('✅ Reconnected to room');
        setError(null);
      });
      
      room.on(RoomEvent.Disconnected, (reason) => {
        console.log('❌ Disconnected from room:', reason);
      });
      
      // Set up event listeners before connecting
      room.on(RoomEvent.TrackSubscribed, (
        track: RemoteTrack,
        _publication: RemoteTrackPublication,
        participant: RemoteParticipant
      ) => {
        console.log(`Track subscribed:`, {
          kind: track.kind,
          participant: participant.identity,
          trackSid: track.sid,
          name: _publication.trackName
        });
        
        // Skip if this is our own audio being echoed back
        if (participant.identity === room.localParticipant.identity) {
          console.log('⚠️ Skipping own audio to prevent feedback');
          return;
        }
        
        if (track.kind === 'audio') {
          const audioElement = track.attach();
          audioElement.autoplay = true;
          audioElement.volume = 1.0;
          
          // Add event listeners to verify audio is playing
          audioElement.onplay = () => {
            console.log(`🔊 Audio started playing from ${participant.identity}`);
          };
          audioElement.onerror = (e) => {
            console.error(`❌ Audio error from ${participant.identity}:`, e);
          };
          
          document.body.appendChild(audioElement);
          console.log(`✅ Audio element attached for ${participant.identity}`, {
            element: audioElement,
            muted: audioElement.muted,
            paused: audioElement.paused,
            volume: audioElement.volume
          });
          
          setSubscribedTracks(prev => [...prev, `${participant.identity}: ${_publication.trackName}`]);
        }
      });

      room.on(RoomEvent.TrackUnsubscribed, (
        track: RemoteTrack,
        _publication: RemoteTrackPublication,
        participant: RemoteParticipant
      ) => {
        if (track.kind === 'audio') {
          track.detach().forEach(element => element.remove());
          console.log(`Unsubscribed from audio track from ${participant.identity}`);
          
          setSubscribedTracks(prev => 
            prev.filter(t => !t.startsWith(`${participant.identity}:`))
          );
        }
      });

      room.on(RoomEvent.ParticipantConnected, (participant: RemoteParticipant) => {
        console.log('👤 Participant connected:', participant.identity);
      });

      room.on(RoomEvent.TrackPublished, (_publication, participant) => {
        console.log('📢 Track published by:', participant.identity);
      });

      // Listen for transcriptions from the agent
      room.on(RoomEvent.TranscriptionReceived, (segments: TranscriptionSegment[], participant) => {
        segments.forEach(segment => {
          console.log(`📝 Transcription from ${participant?.identity || 'unknown'}:`, segment.text);
          setTranscriptions(prev => [...prev, {
            text: segment.text,
            participant: participant?.identity || 'unknown',
            timestamp: Date.now()
          }]);
        });
      });

      // Listen for data messages from the agent
      room.on(RoomEvent.DataReceived, (payload: Uint8Array, participant) => {
        const message = new TextDecoder().decode(payload);
        
        // Try to parse as RTT probe response
        try {
          const data = JSON.parse(message);
          if (data.type === 'rtt-probe' && data.id) {
            const sentTime = sentPacketsRef.current.get(data.id);
            if (sentTime !== undefined) {
              const rtt = performance.now() - sentTime;
              console.log(`🔄 RTT measurement: ${rtt.toFixed(2)}ms for packet ${data.id}`);
              
              setRttMeasurements(prev => {
                const newMeasurements = [...prev, {
                  timestamp: Date.now(),
                  rtt,
                  packetId: data.id
                }];
                // Keep only last 100 measurements
                return newMeasurements.slice(-100);
              });
              
              sentPacketsRef.current.delete(data.id);
              return;
            }
          }
        } catch {
          // Not JSON or not an RTT probe, treat as regular message
        }
        
        console.log(`💬 Data from ${participant?.identity || 'agent'}:`, message);
        setAgentMessages(prev => [...prev, {
          text: message,
          timestamp: Date.now()
        }]);
      });

      // Connect to the room
      await room.connect(LIVEKIT_URL, LIVEKIT_TOKEN)
      console.log('✅ Connected to room:', room.name)
      console.log('📊 Room participants:', room.remoteParticipants.size)

      // Get user's microphone and publish with audio constraints
      const audioTrack = await createLocalAudioTrack({
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        sampleRate: 48000,
        channelCount: 1,
      });
      
      await room.localParticipant.publishTrack(audioTrack);
      console.log('🎤 Published audio track with constraints')

      // Log all participants in the room
      console.log('📋 All participants:');
      console.log('  - Me:', room.localParticipant.identity);
      room.remoteParticipants.forEach(participant => {
        console.log('  - Remote:', participant.identity);
        participant.trackPublications.forEach((pub) => {
          console.log(`    - Track: ${pub.trackName} (${pub.kind}) - Subscribed: ${pub.isSubscribed}`);
        });
      });

      setRoomState(room);
      setIsConnecting(false);
      
      // Start RTT measurement
      startRttMeasurement(room);
      console.log('🔄 Started RTT measurement');
    } catch (err) {
      console.error('Failed to connect:', err)
      setError(err instanceof Error ? err.message : 'Failed to connect to room')
      setIsConnecting(false)
    }
  }

  const disconnectFromRoom = () => {
    if (roomState) {
      // Stop RTT measurement
      stopRttMeasurement();
      
      // Remove all audio elements
      document.querySelectorAll('audio').forEach(el => el.remove());
      
      roomState.disconnect()
      setRoomState(null)
      setSubscribedTracks([])
      setTranscriptions([])
      setAgentMessages([])
      setRttMeasurements([])
      console.log('Disconnected from room')
    }
  }

  return (
    <div className="flex flex-col h-screen bg-linear-to-b from-slate-50 to-white text-slate-900">
      {/* Header */}
      <header className="shrink-0 border-b bg-white/70 backdrop-blur">
        <div className="px-8 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-blue-600 text-white font-semibold text-lg">VD</div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">Voice Detector</h1>
              <p className="text-xs text-slate-500">LiveKit demo • speech & agent messages</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${roomState ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
              <span className={`mr-2 inline-block h-2 w-2 rounded-full ${roomState ? 'bg-green-500' : 'bg-red-500'}`} />
              {roomState ? 'Connected' : 'Disconnected'}
            </span>
            {!roomState && (
              <select
                value={selectedUser}
                onChange={(e) => setSelectedUser(e.target.value)}
                className="px-4 py-2 rounded-md border border-slate-300 bg-white text-slate-900 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
              >
                <option value="user1">User 1</option>
                <option value="user2">User 2</option>
                <option value="user3">User 3</option>
              </select>
            )}
            {roomState ? (
              <button
                onClick={disconnectFromRoom}
                className="px-4 py-2 rounded-md bg-red-600 text-white hover:bg-red-700 transition-colors"
              >
                Disconnect
              </button>
            ) : (
              <button
                onClick={connectToRoom}
                disabled={isConnecting}
                className="px-4 py-2 rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300 disabled:cursor-not-allowed transition-colors"
              >
                {isConnecting ? 'Connecting…' : 'Connect'}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main - Full height with flex */}
      <main className="flex-1 overflow-hidden px-8 py-6">
        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-700">
            <span className="font-medium">Error:</span> {error}
          </div>
        )}

        {!roomState && (
          <div className="flex items-center justify-center h-full">
            <div className="max-w-xl rounded-2xl border bg-white p-12 text-center shadow-lg">
              <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-blue-100">
                <svg className="h-8 w-8 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                </svg>
              </div>
              <p className="text-xl text-slate-800 font-medium">Ready to Connect</p>
              <p className="mt-3 text-slate-600">Click <span className="font-semibold text-slate-900">Connect</span> to join a room and start receiving transcriptions and agent messages.</p>
              <p className="mt-2 text-sm text-slate-500">Ensure your LiveKit server is running and the agent worker is online.</p>
            </div>
          </div>
        )}

        {roomState && (
          <div className="grid grid-cols-12 gap-6 h-full">
            {/* Left sidebar: room details & tracks */}
            <div className="col-span-3 space-y-6 overflow-y-auto">
              <div className="rounded-xl border bg-white p-6 shadow-sm">
                <h2 className="text-sm font-semibold text-slate-700 uppercase tracking-wide">Room Info</h2>
                <div className="mt-4 space-y-3">
                  <div>
                    <div className="text-xs text-slate-500 uppercase tracking-wide">Name</div>
                    <div className="mt-1 font-medium text-slate-900">{roomState.name}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 uppercase tracking-wide">Participants</div>
                    <div className="mt-1 font-medium text-slate-900">{roomState.numParticipants}</div>
                  </div>
                </div>
              </div>
              
              {/* RTT Statistics Panel */}
              <div className="rounded-xl border bg-white p-6 shadow-sm">
                <h2 className="text-sm font-semibold text-slate-700 uppercase tracking-wide">🔄 Round-Trip Time</h2>
                <div className="mt-4 space-y-3">
                  <div>
                    <div className="text-xs text-slate-500 uppercase tracking-wide">Average</div>
                    <div className="mt-1 font-bold text-2xl text-blue-600">
                      {avgRtt > 0 ? `${avgRtt.toFixed(1)}ms` : '—'}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="text-xs text-slate-500 uppercase tracking-wide">Min</div>
                      <div className="mt-1 font-medium text-green-600">
                        {minRtt > 0 ? `${minRtt.toFixed(1)}ms` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 uppercase tracking-wide">Max</div>
                      <div className="mt-1 font-medium text-red-600">
                        {maxRtt > 0 ? `${maxRtt.toFixed(1)}ms` : '—'}
                      </div>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 uppercase tracking-wide">Samples</div>
                    <div className="mt-1 font-medium text-slate-900">{rttMeasurements.length}</div>
                  </div>
                  {rttMeasurements.length > 0 && (
                    <div className="mt-4 pt-4 border-t">
                      <div className="text-xs text-slate-500 uppercase tracking-wide mb-2">Last 10 Measurements</div>
                      <div className="space-y-1 max-h-32 overflow-y-auto">
                        {rttMeasurements.slice(-10).reverse().map((m, idx) => (
                          <div key={m.packetId} className="text-xs text-slate-600 flex justify-between">
                            <span>#{rttMeasurements.length - idx}</span>
                            <span className="font-mono font-medium">{m.rtt.toFixed(2)}ms</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border bg-white p-6 shadow-sm flex-1 flex flex-col min-h-0">
                <h2 className="text-sm font-semibold text-slate-700 uppercase tracking-wide">Audio Tracks</h2>
                <div className="mt-4 overflow-y-auto flex-1">
                  {subscribedTracks.length > 0 ? (
                    <ul className="space-y-2">
                      {subscribedTracks.map((track, idx) => (
                        <li key={idx} className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700 flex items-center gap-2">
                          <span className="inline-block h-2 w-2 rounded-full bg-green-500" />
                          {track}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm italic text-slate-400">No tracks subscribed yet</p>
                  )}
                </div>
              </div>
            </div>

            {/* Right: messages & transcriptions - full height */}
            <div className="col-span-9 grid grid-cols-1 gap-6 h-full max-h-96">
              <div className="rounded-xl border bg-white shadow-sm flex flex-col min-h-0">
                <div className="shrink-0 flex items-center justify-between border-b px-6 py-4">
                  <h2 className="text-sm font-semibold text-slate-700 uppercase tracking-wide">📬 Agent Messages</h2>
                  <span className="inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">{agentMessages.length}</span>
                </div>
                <div className="flex-1 overflow-y-auto p-6 space-y-3">
                  {agentMessages.length > 0 ? (
                    agentMessages.map((msg, idx) => (
                      <div key={idx} className="rounded-lg border border-blue-200 bg-blue-50 p-4 shadow-sm">
                        <p className="text-sm text-blue-900 leading-relaxed">{msg.text}</p>
                        <p className="mt-2 text-xs text-slate-500">{new Date(msg.timestamp).toLocaleTimeString()}</p>
                      </div>
                    ))
                  ) : (
                    <div className="flex items-center justify-center h-full">
                      <p className="text-sm italic text-slate-400">No messages yet</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

export default App
