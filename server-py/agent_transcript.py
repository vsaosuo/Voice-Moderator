from dotenv import load_dotenv
import os
from pathlib import Path

from livekit import agents
from livekit.agents import AgentSession, Agent, RoomInputOptions, RoomOutputOptions
from livekit.plugins import deepgram, cartesia, google, noise_cancellation, silero
from livekit.plugins.turn_detector.multilingual import MultilingualModel

# Load .env file
env_path = Path(__file__).parent / ".env"
print(f"Loading .env from: {env_path}")
print(f".env file exists: {env_path.exists()}")
load_dotenv(env_path)

class Assistant(Agent):
    def __init__(self) -> None:
        super().__init__(
            instructions="not-needed",
            stt=deepgram.STT(),
            vad=silero.VAD.load(),
        )

        def on_user_turn_completed(self, chat_ctx: agents.llm.ChatContext, new_message: agents.llm.ChatMessage):
            user_transcript = new_message.text_content
            print(f"User said: {user_transcript}")
            # Additional logic can be added here
            


async def entrypoint(ctx: agents.JobContext):
    # Initialize STT, TTS, and LLM
    await ctx.connect()
    
    session = AgentSession()

    await session.start(
        room=ctx.room,
        agent=Assistant(),
        room_output_options=RoomOutputOptions(
            transcription_enabled=True,
            audio_enabled=False,
        ),
    )


if __name__ == "__main__":
    agents.cli.run_app(agents.WorkerOptions(entrypoint_fnc=entrypoint))