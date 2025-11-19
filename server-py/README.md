# Voice Detector - Server (Python)

A real-time audio moderation system built with LiveKit and DeepGram that monitors voice conversations and automatically moderates participants based on banned word detection.

## Overview

This project provides a Python-based moderation bot that connects to a LiveKit room, monitors audio streams from participants in real-time, transcribes speech using DeepGram STT (Speech-to-Text), and automatically mutes participants who use banned words.

## Key Features

- **Real-time Speech Transcription**: Uses DeepGram STT with low-latency configuration for instant speech-to-text conversion
- **Automated Moderation**: Detects banned words and automatically mutes violating participants
- **Temporary Muting**: Participants are muted for a configurable duration (default: 7 seconds) and then automatically unmuted
- **Room Notifications**: Broadcasts moderation actions to all room participants
- **RTT Measurement**: Echoes back data packets for Round-Trip Time measurement
- **Monitoring Mode**: Bot monitors audio without relaying it, allowing participants to hear each other directly

## Main Component: `2_way_comm.py`

The `2_way_comm.py` file contains the core moderation logic. This is the primary moderator bot that:

### Architecture

```
┌──────────────┐
│ Participant  │──────┐
└──────────────┘      │
                      ├──> LiveKit Room <──> Moderator Bot
┌──────────────┐      │                       │
│ Participant  │──────┘                       │
└──────────────┘                              ▼
                                        DeepGram STT
                                              │
                                              ▼
                                      Banned Word Detection
                                              │
                                              ▼
                                      Auto-Mute (7 seconds)
```

### How It Works

1. **Connection**: Bot connects to the LiveKit room with a bot identity
2. **Audio Subscription**: Automatically subscribes to all participant audio tracks
3. **Real-time Transcription**: Streams audio to DeepGram STT for live transcription
4. **Word Detection**: Analyzes transcribed text for banned words
5. **Moderation Action**: When a banned word is detected:
   - Immediately mutes the participant's audio track using LiveKit Server API
   - Sends a notification message to the room
   - Schedules an automatic unmute after 7 seconds
   - Tracks muted participants to prevent duplicate actions

### Configuration

#### Environment Variables

Create a `.env` file in the `server-py` directory:

```env
LIVEKIT_URL=ws://localhost:7880
LIVEKIT_API_KEY=your_api_key
LIVEKIT_API_SECRET=your_api_secret
DEEPGRAM_API_KEY=your_deepgram_api_key
```

#### Customizable Parameters

In `2_way_comm.py`:

```python
# Banned words that trigger muting
BANNED_WORDS = {'dumb', 'damn', 'shit', 'crazy', 'stupid'}

# Mute duration in seconds
MUTE_DURATION = 7
```

### DeepGram Configuration

The bot uses DeepGram's Nova-2 model with optimized settings for low latency:

```python
stt = deepgram.STT(
    model="nova-2",
    language="en-US",
    interim_results=True,      # Real-time interim results
    punctuate=True,
    smart_format=True,
    sample_rate=48000,
    endpointing_ms=200,        # 200ms of silence triggers endpoint
    no_delay=True,             # Minimize latency
    filler_words=True,
)
```

### Key Functions

#### `mute_participant(participant, word, track_sid)`
Mutes a participant using the LiveKit Server API:
- Validates the participant isn't already muted
- Sends a mute request with the specific track SID
- Broadcasts moderation action to the room
- Schedules automatic unmute after `MUTE_DURATION`

#### `unmute_participant(participant, track_sid)`
Unmutes a participant after the timeout period:
- Sends unmute request to LiveKit Server API
- Removes participant from muted tracking
- Broadcasts unmute notification to room

#### `receive_audio(stream, localPart, sender_participant, track_publication)`
Main audio processing pipeline:
- Creates DeepGram STT stream
- Processes incoming audio frames
- Streams audio to DeepGram for transcription
- Monitors for banned words in transcripts

#### `process_transcriptions()`
Analyzes transcription results:
- Receives real-time transcription events from DeepGram
- Splits text into words and cleans punctuation
- Compares against banned words list
- Triggers moderation actions when violations detected

## Additional Files

### `agent.py`
A simpler transcription agent using AssemblyAI STT that demonstrates basic profanity detection without automated muting.

### `room_info.py`
Utility script for monitoring room events and participant activities.

### `requirements.txt`
Project dependencies including:
- `livekit-agents` - LiveKit agent framework
- `livekit-plugins-deepgram` - DeepGram STT integration
- `livekit-plugins-assemblyai` - AssemblyAI STT integration
- `python-dotenv` - Environment variable management

## Installation

1. **Clone the repository and navigate to server-py:**
   ```bash
   cd server-py
   ```

2. **Create a virtual environment:**
   ```bash
   python -m venv venv
   source venv/bin/activate  # On macOS/Linux
   ```

3. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   ```

4. **Configure environment variables:**
   Create a `.env` file with your LiveKit and DeepGram credentials.

## Usage

### Run the Moderator Bot

```bash
python 2_way_comm.py
```

The bot will:
1. Connect to the LiveKit room "Room-1" (configurable in code)
2. Start monitoring all participant audio
3. Display real-time transcriptions in the console
4. Automatically moderate participants who use banned words

### Console Output Example

```
INFO:__main__:Connected to room: Room-1
INFO:__main__:Bot subscribed to track tr_ABC123 from user1 (KIND_AUDIO)
INFO:__main__:Transcription from user1: hello everyone how are you
WARNING:__main__:⚠️  BANNED WORD DETECTED: 'damn' from user1
WARNING:__main__:MODERATOR ACTION: Muting user1 (track: tr_ABC123) for 7s for saying 'damn'
INFO:__main__:✓ Successfully muted user1's track tr_ABC123
INFO:__main__:MODERATOR ACTION: Unmuting user1 (track: tr_ABC123) after 7s timeout
```

## Technical Details

### LiveKit Server API Integration

The bot uses LiveKit's Server API to perform administrative actions:

```python
lkapi = api.LiveKitAPI(
    url=api_url,
    api_key=os.getenv("LIVEKIT_API_KEY"),
    api_secret=os.getenv("LIVEKIT_API_SECRET"),
)
```

This allows the bot to:
- Mute/unmute specific participant tracks
- Send data messages to the room
- Perform administrative operations

### RTT Measurement Support

The bot echoes back data packets to support Round-Trip Time (RTT) measurement:

```python
@room.on("data_received")
def on_data_received(data_packet: rtc.DataPacket):
    """Echo back data packets for RTT measurement"""
    # Immediately echoes the packet back with unreliable transport for lower latency
```

### State Management

The bot maintains a dictionary of muted participants:

```python
muted_participants = {
    'participant_identity': {
        'reason': 'banned_word',
        'unmute_task': asyncio.Task
    }
}
```

This prevents:
- Duplicate mute actions on already-muted participants
- Proper cleanup when participants are unmuted

## Troubleshooting

### Bot not detecting speech
- Verify DeepGram API key is valid
- Check audio tracks are being published by participants
- Ensure sample rate matches (48000 Hz default)

### Mute not working
- Verify LiveKit API credentials are correct
- Check bot has proper permissions in the room
- Ensure track SIDs are being passed correctly

### High latency
- Reduce `endpointing_ms` in DeepGram config
- Check network connection to LiveKit and DeepGram servers
- Consider using DeepGram's latest model (nova-3)

## Future Enhancements

- [ ] Configurable banned words via environment variables or config file
- [ ] Severity-based muting (different durations for different words)
- [ ] Persistent moderation logs
- [ ] Warning system before muting
- [ ] Admin dashboard for moderation settings
- [ ] Multi-language support
- [ ] Machine learning-based toxicity detection

## License

[Add your license information here]

## Contributing

[Add contribution guidelines here]
