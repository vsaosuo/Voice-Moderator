# VoiceFBI - Voice Detector Client

A real-time voice detection and monitoring client built with React, TypeScript, and LiveKit. This application connects to a LiveKit room to transmit audio, receive transcriptions, monitor agent messages, and measure round-trip time (RTT) for network performance analysis.

## 🚀 Features

- **🎤 Real-time Audio Streaming**: Publish and subscribe to audio tracks with high-quality settings
- **📝 Live Transcription Display**: View real-time transcriptions from the LiveKit agent
- **💬 Agent Message Monitoring**: Receive and display messages from the server-side agent
- **🔄 RTT Measurement**: Monitor network latency with detailed round-trip time statistics
- **👥 Multi-User Support**: Connect as different users (User 1, 2, or 3)
- **🔌 Auto-Reconnection**: Automatic reconnection with configurable retry logic
- **📊 Connection Quality Monitoring**: Track connection health and quality metrics
- **🎨 Modern UI**: Clean, responsive interface built with Tailwind CSS

## 📋 Prerequisites

- Node.js (v18 or higher recommended)
- npm or pnpm
- A running LiveKit server
- A LiveKit agent worker (e.g., the Python agent in `server-py/`)
- LiveKit access tokens for authentication

## 🛠️ Installation

1. **Clone the repository** (if not already done):
   ```bash
   git clone <repository-url>
   cd voice-detector/voiceFBI
   ```

2. **Install dependencies**:
   ```bash
   npm install
   # or
   pnpm install
   ```

3. **Set up environment variables**:
   Create a `.env` file in the `voiceFBI` directory:
   ```env
   VITE_LIVEKIT_URL=ws://localhost:7880
   VITE_LIVEKIT_TOKEN_USER_1=<your-token-for-user-1>
   VITE_LIVEKIT_TOKEN_USER_2=<your-token-for-user-2>
   VITE_LIVEKIT_TOKEN_USER_3=<your-token-for-user-3>
   ```

   > **Note**: Generate LiveKit tokens using the LiveKit CLI or SDK with appropriate permissions for audio publishing and data transmission.
   > **Note**: Inorder to connect with the moderator, ensure the room is set to 'Room-1'

## 🚦 Running the Application

### Development Mode

```bash
npm run dev
```

This will start the Vite development server with host access enabled. The app will be available at `http://localhost:5173` (or another port if 5173 is in use).

### Production Build

```bash
npm run build
npm run preview
```

## 💡 Usage

1. **Start the LiveKit cloud**:
Go to https://cloud.livekit.io, and set generate a token for a participant for a room calls 'Room-1'. Ideally, create three participants.

2. **Start the agent worker** (Python server):
   ```bash
   cd ../server-py
   python3 2_way_comm.py
   ```

3. **Open the web application** in your browser

4. **Select a user** from the dropdown (User 1, 2, or 3)

5. **Click "Connect"** to join the LiveKit room

6. **Start speaking** into your microphone to:
   - Send audio to the agent
   - See transcriptions appear in real-time
   - Receive agent responses
   - Monitor RTT measurements

## 📊 UI Components

### Header
- **Connection Status**: Visual indicator showing connected/disconnected state
- **User Selection**: Dropdown to choose between User 1, 2, or 3
- **Connect/Disconnect Button**: Control room connection

### Main Dashboard (when connected)

#### Left Sidebar:
1. **Room Info Panel**
   - Room name
   - Number of participants

2. **RTT Statistics Panel**
   - Average RTT
   - Minimum RTT
   - Maximum RTT
   - Sample count
   - Last 10 measurements

3. **Audio Tracks Panel**
   - List of subscribed audio tracks
   - Participant information

#### Right Content Area:
- **Agent Messages Panel**
   - Real-time messages from the agent
   - Timestamps for each message
   - Message counter

## 🔍 How RTT Measurement Works

The application implements a sophisticated RTT measurement system:

1. **Probe Transmission**: Every 100ms, the client sends a data packet with:
   - Unique packet ID
   - Probe type identifier
   - Timestamp

2. **Echo Response**: The server immediately echoes the probe back

3. **RTT Calculation**: When the probe returns:
   - RTT = Current Time - Sent Time
   - Result stored in measurement history (last 100 samples)

4. **Statistics**: Real-time calculation of:
   - Average RTT across all samples
   - Minimum RTT observed
   - Maximum RTT observed

### Expected RTT Values
- **Local network**: 5-20ms (excellent)
- **Same city**: 20-50ms (great)
- **Different regions**: 50-150ms (good)
- **International**: 150-300ms (acceptable)

## 🎛️ Audio Configuration

The application publishes audio with the following optimized settings:

```typescript
{
  echoCancellation: false,    // Disabled for agent processing
  noiseSuppression: false,    // Disabled for agent processing
  autoGainControl: false,     // Disabled for agent processing
  sampleRate: 48000,          // High-quality audio
  channelCount: 1             // Mono audio
}
```

## 🔧 Technical Stack

- **React 19**: Latest React features with hooks
- **TypeScript 5.9**: Type-safe development
- **Vite 7**: Fast build tool and dev server
- **LiveKit Client SDK**: Real-time audio/video communication
- **Tailwind CSS 4**: Modern utility-first styling
- **LiveKit Components React**: Pre-built LiveKit UI components

## 📁 Project Structure

```
voiceFBI/
├── src/
│   ├── App.tsx           # Main application component
│   ├── App.css           # Component styles
│   ├── main.tsx          # Application entry point
│   └── index.css         # Global styles
├── public/               # Static assets
├── package.json          # Dependencies and scripts
├── vite.config.ts        # Vite configuration
├── tsconfig.json         # TypeScript configuration
└── README.md            # This file
```

## 🐛 Troubleshooting

### Connection Issues
- Verify LiveKit server is running
- Check that tokens are valid and not expired
- Ensure WebSocket URL is correct in `.env`
- Check browser console for detailed error messages

### No Audio Playback
- Verify the agent is connected and publishing audio
- Check browser audio permissions
- Look for "Audio element attached" logs in console
- Ensure no feedback prevention is blocking audio

### No RTT Measurements
- Confirm the Python agent (`2_way_comm.py`) is running
- Check that it's echoing data packets
- Look for RTT probe logs in browser console
- Verify data channel is working

### High RTT Values
- Remember RTT includes:
  - Client → LiveKit Server
  - LiveKit Server → Agent
  - Agent → LiveKit Server
  - LiveKit Server → Client
- Check network connection quality
- Verify server location and network latency

## 🔒 Security Notes

- Tokens should be generated server-side in production
- Never commit `.env` files to version control
- Use environment-specific configurations
- Implement proper authentication and authorization

## 📝 Development

### Linting
```bash
npm run lint
```

### Type Checking
```bash
npm run build
# This runs TypeScript compiler before build
```

## 🤝 Integration

This client is designed to work with:
- **LiveKit Server**: Real-time communication infrastructure
- **Python Agent** (`server-py/2_way_comm.py`): Server-side audio processing and transcription
- **Go Echo Server** (optional): Alternative echo server for testing

## 📚 Additional Resources

- [LiveKit Documentation](https://docs.livekit.io/)
- [LiveKit React Components](https://docs.livekit.io/reference/components-react/)
- [Vite Documentation](https://vitejs.dev/)
- [Tailwind CSS Documentation](https://tailwindcss.com/)

## 📄 License

See LICENSE file for details.

---

**Built with ❤️ using LiveKit and React**
