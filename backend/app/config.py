import json
import os
from pydantic import BaseModel

class ModelSettings(BaseModel):
    refiner: str
    judge_reasoning: str
    judge_analytical: str

class Settings(BaseModel):
    models: ModelSettings
    ollama_url: str

CONFIG_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "config.json")

def load_settings() -> Settings:
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, "r") as f:
            data = json.load(f)
            return Settings(**data)
    # Default settings
    return Settings(
        models=ModelSettings(
            refiner="qwen2.5:3b",
            judge_reasoning="deepseek-r1:8b",
            judge_analytical="qwen2.5:7b"
        ),
        ollama_url="http://localhost:11434"
    )



def save_settings(settings: Settings):
    with open(CONFIG_PATH, "w") as f:
        json.dump(settings.model_dump(), f, indent=2)
