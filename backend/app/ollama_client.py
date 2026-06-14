import httpx
import json
import logging
from typing import Dict, Any, Generator

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

class OllamaClient:
    def __init__(self, base_url: str = "http://localhost:11434"):
        self.base_url = base_url.rstrip("/")
        self.client = httpx.AsyncClient(timeout=300.0)

    async def close(self):
        await self.client.aclose()

    async def list_local_models(self) -> list[str]:
        try:
            response = await self.client.get(f"{self.base_url}/api/tags")
            if response.status_code == 200:
                data = response.json()
                return [m["name"] for m in data.get("models", [])]
            return []
        except Exception as e:
            logger.error(f"Failed to list local models: {e}")
            return []

    async def is_model_available(self, model_name: str) -> bool:
        local_models = await self.list_local_models()
        # Direct check or check without tag (e.g. "mistral:latest" vs "mistral:7b")
        if model_name in local_models:
            return True
        # Try checking normalized name
        normalized_name = model_name if ":" in model_name else f"{model_name}:latest"
        for m in local_models:
            if m == normalized_name or m.split(":")[0] == model_name:
                return True
        return False

    async def pull_model(self, model_name: str) -> Generator[Dict[str, Any], None, None]:
        logger.info(f"Attempting to pull model: {model_name}")
        # We can run an async stream reader to pull the model and yield progress
        # endpoint: /api/pull
        try:
            async with self.client.stream("POST", f"{self.base_url}/api/pull", json={"name": model_name}) as response:
                if response.status_code != 200:
                    raise Exception(f"Failed to pull model {model_name}: Status code {response.status_code}")
                async for line in response.aiter_lines():
                    if line:
                        yield json.loads(line)
        except Exception as e:
            logger.error(f"Error pulling model {model_name}: {e}")
            yield {"status": "error", "error": str(e)}

    async def generate(self, model: str, prompt: str, system_prompt: str = None, json_mode: bool = False) -> str:
        url = f"{self.base_url}/api/generate"
        payload = {
            "model": model,
            "prompt": prompt,
            "stream": False,
        }
        if system_prompt:
            payload["system"] = system_prompt
        if json_mode:
            payload["format"] = "json"

        try:
            # First ensure model is pulled
            if not await self.is_model_available(model):
                logger.info(f"Model {model} not found locally. Initiating automatic pull...")
                # We will pull it synchronously for this request
                async with self.client.stream("POST", f"{self.base_url}/api/pull", json={"name": model}) as response:
                    async for line in response.aiter_lines():
                        pass  # Wait until it finishes pulling

            response = await self.client.post(url, json=payload)
            if response.status_code == 200:
                data = response.json()
                return data.get("response", "").strip()
            else:
                raise Exception(f"Ollama returned status {response.status_code}: {response.text}")
        except Exception as e:
            logger.error(f"Ollama generation error: {e}")
            raise e
