from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Dict, Any, List
import logging
from app.config import load_settings, save_settings, Settings, ModelSettings
from app.agents import CompetitionManager
from app.ollama_client import OllamaClient
from fastapi.responses import StreamingResponse
import json

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="AI Voice Debate Arena API")

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # For local development
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class ContestantInput(BaseModel):
    name: str
    raw_text: str

class StartCompetitionRequest(BaseModel):
    topic: str
    competition_type: str
    contestants: List[ContestantInput]
    rubric: List[str]

class UpdateSettingsRequest(BaseModel):
    refiner: str
    judge_reasoning: str
    judge_analytical: str
    ollama_url: str

@app.post("/competition/start")
async def start_competition(req: StartCompetitionRequest):
    settings = load_settings()
    manager = CompetitionManager(settings.models.model_dump(), settings.ollama_url)
    try:
        results = await manager.run_competition_with_transcripts(
            req.topic, 
            req.competition_type, 
            req.contestants,
            req.rubric
        )
        return results
    except Exception as e:
        logger.error(f"Competition run failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        await manager.close()

@app.get("/settings")
async def get_settings():
    try:
        settings = load_settings()
        client = OllamaClient(settings.ollama_url)
        local_models = []
        try:
            local_models = await client.list_local_models()
        except Exception as err:
            logger.warning(f"Could not connect to Ollama: {err}")
        finally:
            await client.close()

        return {
            "settings": settings.model_dump(),
            "local_models": local_models
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/settings")
async def update_settings(req: UpdateSettingsRequest):
    try:
        new_settings = Settings(
            models=ModelSettings(
                refiner=req.refiner,
                judge_reasoning=req.judge_reasoning,
                judge_analytical=req.judge_analytical
            ),
            ollama_url=req.ollama_url
        )
        save_settings(new_settings)
        return {"status": "success", "settings": new_settings.model_dump()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/models/pull")
async def pull_model(model_name: str):
    settings = load_settings()
    client = OllamaClient(settings.ollama_url)
    
    async def generator():
        try:
            async for chunk in client.pull_model(model_name):
                yield json.dumps(chunk) + "\n"
        finally:
            await client.close()

    return StreamingResponse(generator(), media_type="application/x-ndjson")

@app.get("/health")
async def health_check():
    settings = load_settings()
    client = OllamaClient(settings.ollama_url)
    ollama_ok = False
    try:
        models = await client.list_local_models()
        ollama_ok = True
    except Exception:
        models = []
    finally:
        await client.close()

    return {
        "status": "ok",
        "ollama_connected": ollama_ok,
        "models": models
    }
