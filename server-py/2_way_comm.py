from dotenv import load_dotenv
import os
from pathlib import Path
import asyncio
from livekit import api, rtc
from livekit.plugins import deepgram
import logging
import time
import aiohttp

# Load .env file
env_path = Path(__file__).parent / ".env"
print(f"Loading .env from: {env_path}")
print(f".env file exists: {env_path.exists()}")
load_dotenv(env_path)

async def main():
    logging.basicConfig(level=logging.INFO)
    logger = logging.getLogger(__name__)
    room = rtc.Room()
    
    # Create an aiohttp session for DeepGram
    http_session = aiohttp.ClientSession()
    
    # Create LiveKit Room Service API client for admin control with authentication
    livekit_url = os.getenv("LIVEKIT_URL", "ws://localhost:7880")
    # Convert ws:// to http:// or wss:// to https:// for API calls
    api_url = livekit_url.replace("ws://", "http://").replace("wss://", "https://")
    
    lkapi = api.LiveKitAPI(
        url=api_url,
        api_key=os.getenv("LIVEKIT_API_KEY"),
        api_secret=os.getenv("LIVEKIT_API_SECRET"),
    )
    room_service = lkapi.room
    
    logger.info(f"LiveKit API configured with URL: {api_url}")
    
    # Track muted participants
    muted_participants = {}  # {participant_identity: {'reason': word, 'unmute_task': task}}
    
    # Banned words that trigger muting
    BANNED_WORDS = {'dumb', 'damn', 'shit', 'crazy', 'stupid'}  # Add more words as needed
    
    # Mute duration in seconds
    MUTE_DURATION = 7
    
    # Initialize DeepGram STT with the http_session
    stt = deepgram.STT(
        model="nova-2",  # or "nova-3" for latest
        language="en-US",
        interim_results=True,  # Get real-time interim results
        punctuate=True,
        smart_format=True,  # Better formatting
        sample_rate=48000,  # Match LiveKit's default sample rate
        endpointing_ms=200,  # Lower for faster response (200ms of silence)
        no_delay=True,  # Minimize latency
        filler_words=True,
        http_session=http_session,  # Pass the http session
    )

    @room.on("participant_connected")
    def on_participant_connected(participant: rtc.RemoteParticipant):
        logger.info("participant connected: %s %s", participant.sid, participant.identity)
    
    @room.on("data_received")
    def on_data_received(data_packet: rtc.DataPacket):
        """Echo back data packets for RTT measurement"""
        async def echo_data():
            try:
                # Decode the data to check if it's an RTT probe
                message = data_packet.data.decode('utf-8')
                
                # Check if it's an RTT probe (for logging)
                if '"type":"rtt-probe"' in message or '"type": "rtt-probe"' in message:
                    logger.debug(f"Echoing RTT probe: {message[:50]}...")
                
                # Echo back the data immediately
                await room.local_participant.publish_data(
                    data_packet.data,
                    reliable=False  # Use unreliable for lower latency
                )
            except Exception as e:
                logger.error(f"Error echoing data packet: {e}")
        
        # Create task for async operation
        asyncio.create_task(echo_data())
    
    async def receive_audio(stream: rtc.AudioStream, localPart: rtc.LocalParticipant, sender_participant: rtc.RemoteParticipant, track_publication: rtc.RemoteTrackPublication):
        logger.info(f"Bot monitoring audio from {sender_participant.identity} (SID: {sender_participant.sid}), Track SID: {track_publication.sid}")
        
        # Create DeepGram transcription stream
        logger.info("Creating DeepGram STT stream...")
        stt_stream = stt.stream()
        logger.info("DeepGram STT stream created successfully")
        
        async def unmute_participant(participant: rtc.RemoteParticipant, track_sid: str):
            """Unmute a participant after the timeout"""
            try:
                logger.info(f"MODERATOR ACTION: Unmuting {participant.identity} (track: {track_sid}) after {MUTE_DURATION}s timeout")
                
                # Create the unmute request
                unmute_request = api.MuteRoomTrackRequest(
                    room=room.name,
                    identity=participant.identity,
                    track_sid=track_sid,
                    muted=False
                )
                
                # Use LiveKit server API to unmute the participant's audio track
                response = await room_service.mute_published_track(unmute_request)
                
                # Remove from muted participants
                if participant.identity in muted_participants:
                    del muted_participants[participant.identity]
                
                logger.info(f"✓ Successfully unmuted {participant.identity}'s track {track_sid}")
                
                # Optionally send a message to the room
                await localPart.publish_data(
                    f"MODERATOR: {participant.identity} has been unmuted.".encode(),
                    reliable=True
                )
                
            except Exception as e:
                logger.error(f"Failed to unmute {participant.identity}: {e}", exc_info=True)
        
        async def mute_participant(participant: rtc.RemoteParticipant, word: str, track_sid: str):
            """Mute a participant using LiveKit server API for a limited time"""
            try:
                # Check if already muted
                if participant.identity in muted_participants:
                    logger.info(f"Participant {participant.identity} is already muted, skipping")
                    return
                
                logger.warning(f"MODERATOR ACTION: Muting {participant.identity} (track: {track_sid}) for {MUTE_DURATION}s for saying '{word}' in room {room.name}")
                
                # Create the mute request with the ACTUAL track SID
                mute_request = api.MuteRoomTrackRequest(
                    room=room.name,
                    identity=participant.identity,
                    track_sid=track_sid,  # Use the actual track SID
                    muted=True
                )
                
                # Use LiveKit server API to mute the participant's audio track
                response = await room_service.mute_published_track(mute_request)
                
                logger.info(f"✓ Successfully muted {participant.identity}'s track {track_sid}")
                logger.info(f"Mute response: {response}")
                
                # Optionally send a message to the room
                await localPart.publish_data(
                    f"MODERATOR: {participant.identity} has been muted for {MUTE_DURATION} seconds for violating community guidelines.".encode(),
                    reliable=True
                )
                
                # Schedule automatic unmute after MUTE_DURATION seconds
                async def scheduled_unmute():
                    await asyncio.sleep(MUTE_DURATION)
                    await unmute_participant(participant, track_sid)
                
                unmute_task = asyncio.create_task(scheduled_unmute())
                muted_participants[participant.identity] = {
                    'reason': word,
                    'unmute_task': unmute_task
                }
                
            except Exception as e:
                logger.error(f"Failed to mute {participant.identity}: {e}", exc_info=True)
        
        async def process_transcriptions():
            """Process transcription results and detect banned words"""
            try:
                logger.info("Starting to listen for transcription events...")
                async for event in stt_stream:  
                    if len(event.alternatives) > 0:
                        alternative = event.alternatives[0]
                        text = alternative.text
                                                    
                        words_in_text = text.lower().split()
                        logger.info(f"Transcription from {sender_participant.identity}: {text}")
                        for word in words_in_text:
                            # Clean punctuation
                            clean_word = word.strip('.,!?;:')
                            if clean_word in BANNED_WORDS:
                                logger.warning(f"⚠️  BANNED WORD DETECTED: '{clean_word}' from {sender_participant.identity}")
                                # Mute the participant with their track SID
                                await mute_participant(sender_participant, clean_word, track_publication.sid)
                                break  # Only mute once
                            
            except Exception as e:
                logger.error(f"Error processing transcriptions: {e}", exc_info=True)
        
        # Start processing transcriptions in background
        # transcription_task = asyncio.create_task(process_transcriptions())  # Active this when needed to perform moderator actions
        audio_source = rtc.AudioSource(sample_rate=48000, num_channels=1)
        audio_track = rtc.LocalAudioTrack.create_audio_track("filtered_audio", audio_source)
        # Bot monitors only - doesn't relay
        logger.info(f"Bot monitoring mode: transcribing but NOT relaying audio")
        
        # Publish the audio track
        await localPart.publish_track(audio_track)
        frame_count = 0
        try:
            async for event in stream:
                # event.frame contains the audio data
                frame: rtc.AudioFrame = event.frame
                
                frame_count += 1
                if frame_count % 100 == 0:  # Log every 100 frames
                    logger.info(f"Monitored {frame_count} audio frames from {sender_participant.identity}")
                
                # Stream the audio data to Deepgram for transcription ONLY
                stt_stream.push_frame(frame)

                # DO NOT RELAY - participants hear each other's original audio directly
                await audio_source.capture_frame(frame)
                
        except Exception as e:
            logger.error(f"Error in receive_audio: {e}", exc_info=True)
        finally:
            logger.info(f"Closing STT stream after processing {frame_count} frames")
            # Close the STT stream when done
            await stt_stream.aclose()
            transcription_task.cancel()
            try:
                await transcription_task
            except asyncio.CancelledError:
                pass

    @room.on("track_subscribed")
    def on_track_subscribed(
        track: rtc.Track,
        publication: rtc.RemoteTrackPublication,
        participant: rtc.RemoteParticipant,
    ):
        logger.info("Bot subscribed to track %s from %s (%s)", track.sid, participant.identity, publication.track.kind)
        if track.kind == rtc.TrackKind.KIND_AUDIO:
            audio_stream = rtc.AudioStream(track)
            localPart = room.local_participant
            # Pass sender info AND track publication so we can mute the specific track
            asyncio.ensure_future(receive_audio(audio_stream, localPart, participant, publication))
    
    # Create token for authentication
    # automatically use the LIVEKIT_API_KEY and LIVEKIT_API_SECRET env vars
    token = api.AccessToken() \
        .with_identity("bot") \
        .with_name("bot") \
        .with_grants(api.VideoGrants(
            room_join=True,
            room="Room-1",
        )).to_jwt()
    
    # Connect to the room
    logger.info("Connecting to room...")
    await room.connect(
        url=os.getenv("LIVEKIT_URL", "ws://localhost:7880"),
        token=token,
    )
    logger.info("Connected to room: %s", room.name)
    
    # Keep the connection alive
    try:
        # Wait indefinitely or until interrupted
        await asyncio.Event().wait()
    except KeyboardInterrupt:
        logger.info("Shutting down...")
    finally:
        await room.disconnect()
        await http_session.close()  # Close the aiohttp session
        logger.info("Disconnected from room")

if __name__ == "__main__":
    asyncio.run(main())
