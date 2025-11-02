import logging
import os
import asyncio

from dotenv import load_dotenv

from livekit.agents import (
    Agent,
    AgentSession,
    AutoSubscribe,
    JobContext,
    MetricsCollectedEvent,
    RoomOutputOptions,
    StopResponse,
    WorkerOptions,
    cli,
    llm,
)
from livekit.plugins import assemblyai

load_dotenv()

logger = logging.getLogger("transcriber")

class Transcriber(Agent):
    def __init__(self, room=None):
        # keep a handle to the room so we can publish data messages back to clients
        self.room = room
        super().__init__(
            instructions="not-needed",
            stt=assemblyai.STT(),
        )
    async def on_user_turn_completed(self, chat_ctx: llm.ChatContext, new_message: llm.ChatMessage):
        user_transcript = new_message.text_content
        logger.info(f" -> {user_transcript}")
        
        # Send a text message to the room so the client can receive it
        if self.room is not None:
            try:
                await self.room.local_participant.publish_data(
                    f"{user_transcript}",
                    reliable=True,
                )
            except Exception as e:
                logger.exception("failed to publish data to room: %s", e)

        if "shit" in user_transcript.lower():
            # Mute participant
            logger.info(f"-> Profanity detected!")
            # You can perform actions here like muting

        raise StopResponse()

async def entrypoint(ctx: JobContext):
    # basic env sanity checks (won't block start, but will help diagnose)
    missing_env = [k for k in ("LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET") if not os.getenv(k)]
    if missing_env:
        logger.warning("Missing env vars: %s — connection may fail", ", ".join(missing_env))

    room_name = getattr(getattr(ctx, "room", None), "name", "<unknown>")
    logger.info(f"starting transcriber (speech to text) example, room: {room_name}")

    async def connect_with_retry(max_attempts: int = 5, base_delay: float = 0.5, max_delay: float = 5.0):
        attempt = 1
        while True:
            try:
                logger.info("connecting to room (attempt %d/%d)…", attempt, max_attempts)
                await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)
                logger.info("connected to room")
                return
            except Exception as e:
                if attempt >= max_attempts:
                    logger.exception("failed to connect after %d attempts: %s", attempt, e)
                    raise
                delay = min(max_delay, base_delay * (2 ** (attempt - 1)))
                logger.warning("connect attempt %d failed: %s — retrying in %.1fs", attempt, e, delay)
                await asyncio.sleep(delay)
                attempt += 1

    await connect_with_retry()

    # Publish a small health signal so clients can detect agent presence quickly
    try:
        if ctx.room and ctx.room.local_participant:
            ident = getattr(ctx.room.local_participant, "identity", "agent")
            await ctx.room.local_participant.publish_data(
                f"agent-online:{ident}", reliable=True,
            )
            logger.info("published health message to room as %s", ident)
    except Exception as e:
        logger.warning("failed to publish health message: %s", e)

    session = AgentSession()

    await session.start(
        agent=Transcriber(room=ctx.room),
        room=ctx.room,
        room_output_options=RoomOutputOptions(
            transcription_enabled=True,
            audio_enabled=False,
        ),
    )

if __name__ == "__main__":
    # Ensure logs are visible when running as a script
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint))