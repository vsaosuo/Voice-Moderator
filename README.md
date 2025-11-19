
# Voice Detector Project

## Diagrams

### 1. System Architecture Overview
![System Architecture](assets/diagram-1.svg)

This diagram provides a high-level overview of the voice detector system architecture. It illustrates the main components, their interactions, and the data flow between modules. The diagram helps understand how audio input is processed, analyzed, and routed through the system using WebRTC.

The diagram above shows the P2P connections using WebRTC:
1. The caller initiates a connection by creating an SDP offer, which describes the desired connection parameters. This offer is sent to the callee via a signaling server. In our system, we use Google Cloud Firestore as the signaling server to store the SDP offer in a document, which generates a unique document ID.
2. The caller shares this document ID (used as a room ID) with the callee.
3. The callee retrieves the SDP offer using the document ID, creates its own SDP answer, and stores it in the same Firestore document.
4. For most P2P connections, this exchange is sufficient. However, if devices are behind firewalls or NATs, direct communication may be blocked. To resolve this, a STUN server is used to discover public-facing IP addresses and ports, producing ICE candidates. Google provides public STUN servers for this purpose.
5. The WebRTC library selects the optimal ICE candidate for both peers. These candidates are also exchanged via Firestore.
6. Once both peers have exchanged SDP offers/answers and ICE candidates, the WebRTC P2P connection is established.

### 2. Multi-User Communication Architecture (MCU)
![Multi-User Communication](assets/diagram-2.svg)

This diagram illustrates multi-user communication architecture, ideal for scenarios like gaming or conference calls where multiple participants need to communicate simultaneously. There are several architectural patterns for handling multi-participant communication:

- **Mesh**: Each participant connects directly to every other participant (P2P connections between all peers)
- **Selective Forwarding Unit (SFU)**: A server forwards audio/video streams from each participant to all others without processing
- **Multipoint Control Unit (MCU)**: A server receives all streams, mixes them into a single unified stream, and forwards the mixed result to participants

For a voice moderation application, an SFU is insufficient because it only forwards packets without processing the content. Therefore, an **MCU architecture** is used to enable real-time voice analysis and moderation.

**How the MCU Architecture Works:**

1. The centralized MCU server establishes P2P connections with each participant using the WebRTC library (as described in Diagram 1).
2. Once connected, each participant's audio stream is transmitted to the server. The server places incoming audio packets into a queue for processing.
3. A machine learning model reads packets from the queue and analyzes them for inappropriate content (profanity detection, hate speech, etc.).
4. Clean audio streams are then mixed together in the MCU server and the combined stream is forwarded back to all participants.

**Limitations of this Design:**

- **CPU Intensive**: The server must receive audio from all participants, process each stream through ML models for content moderation, and mix multiple streams into a single output—all in real-time.
- **Difficult to Scale**: This is a stateful architecture where each participant maintains a persistent connection to a specific server instance. This requires sticky sessions at the load balancer level, making horizontal scaling challenging. Adding or removing server instances is complex because participants must maintain their connections to the same server throughout the session.

### 3. Real-Time Communication Flow with LiveKit
![Real-Time Communication](assets/diagram-3.svg)

An alternative approach uses an open-source library called **LiveKit**. LiveKit simplifies the architecture by eliminating the need for manual P2P connection establishment, focusing instead on a client-server model with distributed SFU nodes.

**How LiveKit Architecture Works:**

1. Each participant connects to the nearest available SFU server (based on geographic proximity or network latency).
2. Once connected to an SFU, participants join a "room"—a logical grouping that determines who can communicate with whom.
3. Participants in the same room can exchange audio and video. When a speaker transmits, their audio packets are forwarded from their connected SFU to the SFUs of all listeners in the room.
4. This distributed SFU architecture allows for better scalability and geographic distribution compared to a centralized MCU approach.

**Benefits of LiveKit:**

- **Simplified Setup**: Abstracts away the complexity of WebRTC signaling and connection management
- **Better Scalability**: Distributed SFU nodes can handle participants across different regions
- **Lower Server CPU**: SFUs forward packets without mixing, reducing computational overhead compared to MCU
- **Built-in Features**: Includes room management, participant tracking, and pub/sub patterns out of the box
- **Multi-Platform SDK Support**: LiveKit provides SDKs for multiple platforms, including Unity, which opens doors for game developers to integrate real-time voice communication into games and metaverse applications. While mainstream gaming hasn't widely adopted LiveKit yet, there's a growing trend toward using it for gaming voice chat, especially with the established Unity SDK support.

### 4. LiveKit-Based Voice Moderation Architecture
![Deployment & Integration](assets/diagram-4.svg)

This diagram shows an improved architecture that leverages LiveKit's features to implement voice moderation more efficiently than the MCU approach in Diagram 2.

**Architecture Overview:**

1. **Room Creation**: A LiveKit room is created (representing a game session or chat room). All users join this room as participants, including the moderation server which acts as a special participant.

2. **Selective Subscription**: LiveKit's selective subscription feature allows each participant to choose which audio tracks they want to receive. This is key to implementing the moderation logic.

3. **Subscription Policy**: The following rules are enforced to route audio through the moderation server:
   - **User-to-User**: Regular users cannot directly subscribe to each other's tracks (no direct peer communication)
   - **User-to-Server**: Each user can only subscribe to the moderation server's tracks (to receive moderated audio)
   - **Server-to-Users**: The moderation server subscribes to all user tracks (to monitor all participant audio)
   - **Individual Tracks**: The server publishes one separate track for each user, ensuring that when forwarding moderated audio, it doesn't send a user's voice back to themselves (preventing echo)

4. **Moderation Pipeline**: 
   - When the server receives audio packets from a user, it places them in a processing queue
   - A machine learning model analyzes the audio for inappropriate content (profanity, hate speech, etc.)
   - If censored words are detected, the server blocks that segment of audio
   - Clean audio segments are forwarded to the appropriate output track for other participants to hear

**Advantages of This Design:**

- **No Manual P2P Management**: LiveKit handles all connection establishment, eliminating the complexity of WebRTC signaling
- **Server as Participant**: The moderation server is just another participant in the room, making it easier to manage
- **High Availability**: If the moderation server fails, a new instance can simply join the room and use LiveKit's admin API to re-establish the subscription policies
- **Better Scalability**: Compared to the MCU approach, this leverages LiveKit's distributed infrastructure while still enabling content moderation

## Integration Challenges and Alternative Approaches

### Challenges with Existing Gaming Platforms

Integrating this moderation system into existing games presents several technical challenges:

1. **Proprietary Voice Systems**: Most gaming platforms have their own established voice communication infrastructure:
   - **Unity**: Uses Vivox SDK for voice chat
   - **Unreal Engine**: Offers built-in voice chat or integrates with third-party solutions
   - **Console Platforms**: PlayStation Network and Xbox Live have native party chat systems
   
   These closed ecosystems make it difficult to inject server-side moderation between the speaker and listeners.

2. **Communication Platform Integration**: Popular platforms like Discord, TeamSpeak, and Zoom use proprietary protocols and encryption, making it nearly impossible to implement real-time server-side audio filtering without their cooperation.

3. **Latency Requirements**: Real-time voice moderation adds processing latency. Gaming applications typically require <50ms latency for voice chat, which limits the complexity of ML models that can be used for content detection.

### Alternative Approach: Client-Side Filtering

Given the integration challenges, a **client-side filtering approach** offers more flexibility:

**How It Works:**
- Users install a lightweight desktop application (Windows/macOS/Linux)
- The app runs in the background and intercepts audio at the system level (using virtual audio devices or audio driver hooks)
- Audio is processed locally through an optimized ML model before being transmitted to the game/platform
- Detected inappropriate content is either muted or replaced with silence/beep

**Advantages:**
- **Platform Agnostic**: Works with any voice application (Discord, games, Zoom, etc.)
- **Lower Latency**: eliminates the transmission to the moderator server
- **Easier Adoption**: Users can opt-in without requiring game developers to integrate the system

**Technical Considerations:**
- Requires optimized ML models for real-time inference on consumer hardware
- Need to implement virtual audio device drivers (e.g., using Core Audio on macOS, WASAPI on Windows)
- Users must grant microphone permissions and trust the application
- CPU usage on client devices needs to be minimal to avoid impacting game performance

**Post-Detection Actions:**
Rather than real-time filtering, a hybrid approach could:
- Log and report violations to game moderators
- Implement progressive penalty systems (warnings → temporary mutes → bans)
- Provide sentiment analysis and toxicity scores for community management

## Project References

### server-py: Python Backend Agent
📁 [View Documentation](server-py/README.md)

A real-time audio moderation system built with **LiveKit** and **DeepGram STT** that automatically monitors voice conversations and moderates participants based on banned word detection.

**Key Features:**
- **Real-time Speech Transcription**: Uses DeepGram's low-latency STT API for instant speech-to-text conversion
- **Automated Moderation**: Detects banned words and automatically mutes violating participants for a configurable duration (default: 7 seconds)
- **Room Notifications**: Broadcasts moderation actions to all participants in the room
- **RTT Measurement**: Includes echo functionality for measuring round-trip time
- **LiveKit Agent Framework**: Implements the moderation logic as a LiveKit agent that joins rooms as a special participant

**Technologies Used:**
- Python 3.x
- LiveKit Python SDK
- DeepGram Speech-to-Text API
- Asyncio for concurrent audio stream processing

**Main Component:** `2_way_comm.py` - The core moderator bot that subscribes to all participant audio tracks, transcribes speech in real-time, and enforces moderation policies.

---

### voiceFBI: Frontend Client Application
📁 [View Documentation](voiceFBI/README.md)

A modern web-based voice detection and monitoring client built with **React**, **TypeScript**, and **LiveKit**. This application provides the user interface for connecting to LiveKit rooms, transmitting audio, and viewing real-time transcriptions and moderation actions.

**Key Features:**
- **🎤 Real-time Audio Streaming**: Publish and subscribe to audio tracks with configurable quality settings
- **📝 Live Transcription Display**: View speech-to-text results from the DeepGram agent in real-time
- **💬 Agent Message Monitoring**: Display moderation notifications and system messages
- **🔄 RTT Measurement**: Monitor network latency with detailed round-trip time statistics
- **👥 Multi-User Support**: Switch between different user identities (User 1, 2, 3) for testing
- **🔌 Auto-Reconnection**: Automatic reconnection with retry logic for resilient connections
- **🎨 Modern UI**: Clean, responsive interface built with Tailwind CSS and Vite

**Technologies Used:**
- React 18
- TypeScript
- LiveKit Client SDK
- Vite (build tool)
- Tailwind CSS

**Use Case:** This client application demonstrates how end-users can join a moderated voice room, participate in conversations, and see real-time feedback when moderation actions occur.
